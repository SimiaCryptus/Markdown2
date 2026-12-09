import {
  isLiveDomScript,
  parseScriptMetadata,
  scriptMatchesDocument,
  STARTER_SCRIPTS,
  type DocumentMatchContext,
  type LocalDisplayScript,
} from './scripts-meta.js';
import { idbDelete, idbGet, idbGetAll, idbSet } from './storage.js';

export interface ScriptRunOutcome {
  styles: string[];
  errors: Array<{ id: string; name: string; message: string }>;
  timings: Array<{ id: string; name: string; ms: number }>;
}

const DISALLOWED_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'form']);

/**
 * Allowlist sanitizer for Tier 1 sandboxed userscript HTML output.
 * Strips active elements, inline `on*` handlers, and `javascript:` URLs.
 */
export function sanitizeUserscriptHtml(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (DISALLOWED_TAGS.has(el.tagName.toLowerCase())) {
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && val.startsWith('javascript:')) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return doc.body.innerHTML;
}

/** Collection CRUD backed by IndexedDB `m2-store/scripts`. */
export async function listLocalScripts(): Promise<LocalDisplayScript[]> {
  const rows = await idbGetAll<LocalDisplayScript>('scripts');
  return rows.map((r) => r.value).sort((a, b) => a.order - b.order);
}

export async function saveLocalScript(script: LocalDisplayScript): Promise<void> {
  script.meta = parseScriptMetadata(script.source);
  script.updatedAt = new Date().toISOString();
  await idbSet('scripts', script.id, script);
}

export async function deleteLocalScript(id: string): Promise<void> {
  await idbDelete('scripts', id);
}

export async function installStarterScript(starterId: string): Promise<LocalDisplayScript | null> {
  const tpl = STARTER_SCRIPTS.find((s) => s.id === starterId);
  if (!tpl) return null;
  const existing = await listLocalScripts();
  const script: LocalDisplayScript = {
    id: tpl.id,
    source: tpl.source,
    meta: parseScriptMetadata(tpl.source),
    enabled: true,
    order: existing.length,
    trustedLiveDom: false,
    updatedAt: new Date().toISOString(),
  };
  await saveLocalScript(script);
  return script;
}

/** Import `.m2script.js` / `.user.js` or a JSON collection bundle. Imported scripts start DISABLED. */
export async function importScriptSource(source: string): Promise<LocalDisplayScript[]> {
  const existing = await listLocalScripts();
  let order = existing.length;
  const imported: LocalDisplayScript[] = [];
  const trimmed = source.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as { scripts?: Array<{ source?: string }> } | Array<{ source?: string }>;
    const list = Array.isArray(parsed) ? parsed : (parsed.scripts ?? []);
    for (const item of list) {
      if (typeof item.source !== 'string') continue;
      const s: LocalDisplayScript = {
        id: `us-${Math.random().toString(36).slice(2, 10)}`,
        source: item.source,
        meta: parseScriptMetadata(item.source),
        enabled: false,
        order: order++,
        trustedLiveDom: false,
        updatedAt: new Date().toISOString(),
      };
      await saveLocalScript(s);
      imported.push(s);
    }
    return imported;
  }
  const s: LocalDisplayScript = {
    id: `us-${Math.random().toString(36).slice(2, 10)}`,
    source,
    meta: parseScriptMetadata(source),
    enabled: false,
    order: order++,
    trustedLiveDom: false,
    updatedAt: new Date().toISOString(),
  };
  await saveLocalScript(s);
  return [s];
}

export async function exportScriptsBundleJson(): Promise<string> {
  const scripts = await listLocalScripts();
  return JSON.stringify(
    {
      schema: 'markdown2.scripts-bundle/1',
      exportedAt: new Date().toISOString(),
      scripts: scripts.map((s) => ({ id: s.id, source: s.source, order: s.order })),
    },
    null,
    2,
  );
}

/**
 * Manages Tier 1 sandboxed iframe execution + Tier 2 opt-in live DOM execution.
 */
export class UserscriptRunner {
  private iframe: HTMLIFrameElement | null = null;
  private readyPromise: Promise<void> | null = null;
  private nextReq = 1;
  private cleanupFns: Array<() => void> = [];

  runCleanups(): void {
    for (const fn of this.cleanupFns) {
      try {
        fn();
      } catch {
        // ignore cleanup failure
      }
    }
    this.cleanupFns = [];
  }

  private resetSandbox(): void {
    if (this.iframe) {
      this.iframe.remove();
      this.iframe = null;
    }
    this.readyPromise = null;
  }

  private ensureSandbox(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.src = '/sandbox/userscript.html';
    frame.style.display = 'none';
    frame.setAttribute('aria-hidden', 'true');
    this.iframe = frame;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.resetSandbox();
        reject(new Error('Userscript sandbox timed out initializing'));
      }, 4000);
      const onMsg = (ev: MessageEvent<{ type?: string }>) => {
        if (ev.source !== frame.contentWindow) return;
        if (ev.data?.type === 'm2-userscript-ready') {
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve();
        }
      };
      window.addEventListener('message', onMsg);
      document.body.append(frame);
    });
    return this.readyPromise;
  }

  async runOnPreview(
    preview: HTMLElement,
    scripts: readonly LocalDisplayScript[],
    ctx: DocumentMatchContext,
    docMeta: { title: string; url: string | null },
  ): Promise<ScriptRunOutcome> {
    this.runCleanups();
    const matched = scripts.filter((s) => s.enabled && scriptMatchesDocument(s.meta, ctx));
    const outcome: ScriptRunOutcome = { styles: [], errors: [], timings: [] };
    if (matched.length === 0) return outcome;

    const tier1 = matched.filter((s) => !isLiveDomScript(s.meta));
    const tier2 = matched.filter((s) => isLiveDomScript(s.meta) && s.trustedLiveDom);

    if (tier1.length > 0) {
      await this.runTier1(preview, tier1, docMeta, outcome);
    }
    for (const s of tier2) {
      await this.runTier2(preview, s, docMeta, outcome);
    }
    return outcome;
  }

  private async runTier1(
    preview: HTMLElement,
    scripts: readonly LocalDisplayScript[],
    docMeta: { title: string; url: string | null },
    outcome: ScriptRunOutcome,
  ): Promise<void> {
    // Preserve sandboxed frames and locked/failed placeholders as opaque slots so scripts cannot remove/tamper with them.
    const preserved = new Map<string, HTMLElement>();
    const clone = preview.cloneNode(true) as HTMLElement;
    const origTargets = [
      ...preview.querySelectorAll<HTMLElement>(
        'iframe.m2-frame, md2-resource[state="locked"], md2-resource[state="failed"]',
      ),
    ];
    const cloneTargets = [
      ...clone.querySelectorAll<HTMLElement>(
        'iframe.m2-frame, md2-resource[state="locked"], md2-resource[state="failed"]',
      ),
    ];
    for (let i = 0; i < Math.min(origTargets.length, cloneTargets.length); i++) {
      const slotId = `slot-${i}`;
      preserved.set(slotId, origTargets[i]!);
      const ph = document.createElement('m2-slot');
      ph.setAttribute('data-slot-id', slotId);
      cloneTargets[i]!.replaceWith(ph);
    }

    try {
      await this.ensureSandbox();
      const frame = this.iframe;
      if (!frame?.contentWindow) return;
      const reqId = this.nextReq++;
      const res = await new Promise<{
        html: string;
        styles: string[];
        errors: Array<{ id: string; message: string }>;
        timings: Array<{ id: string; ms: number }>;
      }>((resolve, reject) => {
        const timer = setTimeout(() => {
          window.removeEventListener('message', onMsg);
          this.resetSandbox();
          reject(new Error('Userscript execution timed out (500ms)'));
        }, 500);
        const onMsg = (ev: MessageEvent<{ type?: string; reqId?: number; html?: string; styles?: string[]; errors?: Array<{ id: string; message: string }>; timings?: Array<{ id: string; ms: number }> }>) => {
          if (ev.source !== frame.contentWindow) return;
          if (ev.data?.type !== 'm2-userscript-result' || ev.data.reqId !== reqId) return;
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve({
            html: ev.data.html ?? '',
            styles: ev.data.styles ?? [],
            errors: ev.data.errors ?? [],
            timings: ev.data.timings ?? [],
          });
        };
        window.addEventListener('message', onMsg);
        frame.contentWindow!.postMessage(
          {
            type: 'm2-userscript-run',
            reqId,
            html: clone.innerHTML,
            docMeta,
            scripts: scripts.map((s) => ({ id: s.id, source: s.source, grants: s.meta.grants })),
          },
          '*',
        );
      });

      const sanitized = sanitizeUserscriptHtml(res.html);
      preview.innerHTML = sanitized;
      // Restore every preserved iframe / locked / failed node.
      for (const [slotId, origEl] of preserved) {
        const slot = preview.querySelector(`m2-slot[data-slot-id="${slotId}"]`);
        if (slot) slot.replaceWith(origEl);
        else preview.append(origEl); // never allow a script to drop locked/failed placeholders
      }
      outcome.styles.push(...res.styles);
      const byId = new Map(scripts.map((s) => [s.id, s.meta.name]));
      for (const e of res.errors) outcome.errors.push({ id: e.id, name: byId.get(e.id) ?? e.id, message: e.message });
      for (const t of res.timings) outcome.timings.push({ id: t.id, name: byId.get(t.id) ?? t.id, ms: t.ms });
    } catch (err) {
      outcome.errors.push({
        id: 'sandbox',
        name: 'Userscript Sandbox',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async runTier2(
    preview: HTMLElement,
    script: LocalDisplayScript,
    docMeta: { title: string; url: string | null },
    outcome: ScriptRunOutcome,
  ): Promise<void> {
    const t0 = performance.now();
    const allowStyle = script.meta.grants.includes('M2.addStyle');
    const allowStorage = script.meta.grants.includes('M2.storage');
    const storagePrefix = `${script.meta.namespace}:${script.meta.name}:`;
    const M2 = Object.freeze({
      root: preview,
      doc: Object.freeze(docMeta),
      addStyle: (css: string) => {
        if (!allowStyle) throw new Error('Script requires @grant M2.addStyle');
        if (typeof css === 'string' && css.length <= 200_000) outcome.styles.push(css);
      },
      onCleanup: (fn: () => void) => {
        if (typeof fn === 'function') this.cleanupFns.push(fn);
      },
      storage: Object.freeze({
        get: async <T>(k: string): Promise<T | undefined> => {
          if (!allowStorage) throw new Error('Script requires @grant M2.storage');
          return idbGet<T>('script_kv', storagePrefix + k);
        },
        set: async <T>(k: string, v: T): Promise<void> => {
          if (!allowStorage) throw new Error('Script requires @grant M2.storage');
          await idbSet('script_kv', storagePrefix + k, v);
        },
      }),
    });
    const blob = new Blob([script.source], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    try {
      const mod = (await import(/* @vite-ignore */ url)) as { default?: (root: HTMLElement, m2: typeof M2) => unknown };
      if (typeof mod.default === 'function') await mod.default(preview, M2);
      outcome.timings.push({
        id: script.id,
        name: script.meta.name,
        ms: Math.round((performance.now() - t0) * 10) / 10,
      });
    } catch (err) {
      outcome.errors.push({
        id: script.id,
        name: script.meta.name,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
