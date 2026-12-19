import { defaultHandlers, fenceAliasType, type HandlerRegistry } from './handlers.js';
import { escapeHtml, sandboxFrame } from './html.js';
import { defaultMathHtml, renderMarkdownBlocks, type ImageResolver, type RenderedBlock } from './markdown.js';
import { analyseRels, effectiveRel, relToken, type KnownRel } from './rel.js';
import { fallbackFor, typeEssence, type Fallback, type ResolvedNode, type ResolvedResource } from './runtime.js';
import { safeSaveName } from './save.js';
import {
  findSiblingTabRuns,
  renderTabsHtml,
  resourceTabLabel,
  sectionize,
  sectionizeTabs,
  tabsAttr,
  type TabCandidate,
  type TabItem,
} from './tabs.js';
import type { ResourceNode } from './types.js';

/**
 * Renders the M2SS styling tree (style.md §4): `md2-document`, `md2-section`,
 * `md2-resource`, `md2-view` and `md2-fallback` over CommonMark HTML.
 */
/** Presentation hook for fenced code that no compatibility alias handles (§7.2). */
export type CodeFenceRenderer = (lang: string, body: string, info: string) => Promise<string | null>;

export interface HandlerErrorInfo {
  node?: ResourceNode;
  type: string;
  error: unknown;
  fence?: boolean;
}

export interface RenderOptions {
  handlers?: HandlerRegistry;
  /**
   * Optional presentation for fenced code, for example syntax highlighting.
   * Called only when no alias handler takes the fence. Return null to keep the
   * default `pre > code`. Output should keep that shape (style.md §4.1).
   */
  codeFence?: CodeFenceRenderer;
  /**
   * Mark top-level blocks and resources with `data-m2-line`, the 0-based line
   * in the source where they start (nested documents included). Editors use
   * it to keep source and page in step. Off by default.
   */
  sourceLines?: boolean;
  /** Optional resolver for prose images (`![alt](dest)`). Omitted = fail-closed links. */
  resolveImage?: ImageResolver;
  /** Called whenever a handler throws during rendering (instead of swallowing the error silently). */
  onHandlerError?: (info: HandlerErrorInfo) => void;
}
interface Ctx {
  handlers: HandlerRegistry;
  codeFence?: CodeFenceRenderer;
  sourceLines: boolean;
  resolveImage?: ImageResolver;
  onHandlerError?: (info: HandlerErrorInfo) => void;
}

const encoder = new TextEncoder();
/** Add `data-m2-line` to the first element of an HTML fragment. */
function withLine(html: string, line: number): string {
  return html.replace(/^<([A-Za-z][A-Za-z0-9-]*)/, `<$1 data-m2-line="${line}"`);
}

/**
 * Fallback stub (§6.2, style.md §4.2). Shows label, type, encoding, state,
 * error, size and any "did you mean?" hint. Never contains payload bytes.
 */
export function fallbackHtml(f: Fallback): string {
  const icon = f.state === 'locked' ? '🔒' : f.state === 'decoded' ? '📄' : '⚠️';
  const state = f.error === undefined ? f.state : `${f.state}: ${f.error}`;
  const detail = [f.type ?? '(no type)', f.encoding, state, `${f.size} bytes`].filter((p) => p !== '').join(' · ');
  const summary = [f.label, detail].filter((p): p is string => p !== undefined && p !== '').join(' · ');
  const hint =
    f.suggestion === undefined
      ? ''
      : ` <span class="m2-hint">Did you mean <code>${escapeHtml(f.suggestion)}</code>?</span>`;
  return `<md2-fallback role="group" aria-label="${escapeHtml(summary)}"><md2-label>${escapeHtml(f.label ?? '')}</md2-label><md2-detail><span aria-hidden="true">${icon}</span> ${escapeHtml(detail)}${hint}</md2-detail></md2-fallback>`;
}

function renderable(e: ResolvedResource, handlers: HandlerRegistry): boolean {
  return e.result.state === 'decoded' && handlers.can('view', e.node.resource.type);
}

interface Child {
  html: string;
  error?: string;
}

function fallbackChild(entry: ResolvedResource, error?: string): Child {
  const f = fallbackFor(entry.node, entry.result);
  const e = error ?? f.error;
  return { html: fallbackHtml(e === undefined ? f : { ...f, error: e }), ...(e === undefined ? {} : { error: e }) };
}

function attachmentChild(entry: ResolvedResource): Child {
  const f = fallbackFor(entry.node, entry.result);
  if (f.state !== 'decoded') return fallbackChild(entry);
  const save = safeSaveName(entry.node, 'decoded').name;
  return {
    html: `<md2-view><div class="m2-attachment" data-m2-save-name="${escapeHtml(save)}">📎 ${escapeHtml(f.label ?? save)} · ${escapeHtml(f.type ?? '(no type)')} · ${f.size} bytes</div></md2-view>`,
  };
}

async function renderChild(
  entry: ResolvedResource,
  ctx: Ctx,
  rel: KnownRel,
  base: number,
  inSiblingTabs: boolean,
): Promise<Child> {
  const { node, result } = entry;
  // Metadata, stylesheets, codecs, and reviews are consumed out-of-band; none are rendered inline.
  if (rel === 'metadata' || rel === 'stylesheet' || rel === 'codec' || rel === 'review') {
    return result.state === 'decoded' ? { html: '<md2-view></md2-view>' } : fallbackChild(entry);
  }
  if (rel === 'attachment') return attachmentChild(entry);

  const type = typeEssence(node.resource.type);
  const handler = result.state === 'decoded' ? ctx.handlers.get('view', node.resource.type) : undefined;
  if (handler === undefined || result.bytes === undefined || type === undefined) return fallbackChild(entry);

  const attrs = node.resource.attributes;
  const tabVal = inSiblingTabs ? null : tabsAttr(attrs);
  const tabLabel = attrs.get('title');
  const tabDefault = attrs.get('md2-default');
  const tabOpts =
    tabVal !== null
      ? {
          idPrefix: node.id,
          ...(tabVal !== '' &&
          tabVal.toLowerCase() !== 'true' &&
          tabVal.toLowerCase() !== 'sections' &&
          tabVal.toLowerCase() !== 'headings'
            ? { group: tabVal }
            : {}),
          ...(tabLabel !== undefined ? { label: tabLabel } : {}),
          ...(tabDefault !== undefined ? { defaultTab: tabDefault } : {}),
        }
      : undefined;

  // A nested payload starts on the line after its opener (unless it came from an external URI).
  const childOrigin = entry.originUri;
  const children = (): Promise<string> =>
    renderDocument(
      entry.children ?? [],
      ctx,
      childOrigin !== undefined ? ` data-m2-source-uri="${escapeHtml(childOrigin)}"` : '',
      childOrigin !== undefined ? 0 : base + node.startLine + 1,
      tabOpts,
      childOrigin,
    );
  // A decoded text/markdown resource has an md2-document as its only child.
  if (type === 'text/markdown' && entry.children !== undefined) return { html: await children() };
  try {
    const html = await handler.render(result.bytes, { type, node, children });
    const inner = handler.sandbox === true ? sandboxFrame(html, node.resource.attributes.get('title') ?? type) : html;
    return { html: `<md2-view>${inner}</md2-view>` };
  } catch (error) {
    ctx.onHandlerError?.({ node, type, error });
    return fallbackChild(entry, 'handler-error');
  }
}

/** Fenced code in prose: compatibility aliases (§7.2) select a handler, else plain code. */
async function renderFence(info: string, body: string, ctx: Ctx): Promise<string> {
  const lang = info.split(/\s+/)[0] ?? '';
  const type = fenceAliasType(lang);
  const handler = type === undefined ? undefined : ctx.handlers.get('view', type);
  if (handler !== undefined && type !== undefined) {
    try {
      const html = await handler.render(encoder.encode(body), { type, children: () => Promise.resolve('') });
      return handler.sandbox === true ? sandboxFrame(html, lang) : html;
    } catch (error) {
      ctx.onHandlerError?.({ type, error, fence: true });
      // Not usable by the aliased handler: show it as ordinary code.
    }
  }
  if (ctx.codeFence !== undefined && lang !== '') {
    try {
      const html = await ctx.codeFence(lang, body, info);
      if (html !== null) return html;
    } catch {
      // The presentation hook failed: show ordinary code.
    }
  }
  const cls = lang === '' ? '' : ` class="language-${escapeHtml(lang)}"`;
  return `<pre><code${cls}>${escapeHtml(body)}</code></pre>`;
}

/** Inline (`$...$`) and display (`$$...$$`) TeX math in prose: selects the `application/x-tex` handler when present. */
async function renderMath(tex: string, display: boolean, ctx: Ctx): Promise<string> {
  const type = 'application/x-tex';
  const handler = ctx.handlers.get('view', type);
  if (handler !== undefined) {
    try {
      const html = await handler.render(encoder.encode(tex), {
        type,
        inline: !display,
        children: () => Promise.resolve(''),
      });
      return handler.sandbox === true ? sandboxFrame(html, 'math') : html;
    } catch (error) {
      ctx.onHandlerError?.({ type, error, fence: true });
    }
  }
  return defaultMathHtml(tex, display);
}

function attrString(attrs: readonly (readonly [string, string])[]): string {
  return attrs.map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
}

function resourceAttrs(
  n: ResolvedResource,
  shown: ResolvedResource,
  rel: KnownRel,
  error: string | undefined,
): [string, string][] {
  const r = shown.node.resource;
  const a = r.attributes;
  const out: [string, string][] = [
    ['id', `m2-${n.node.id}`],
    ['data-m2-id', n.node.id],
  ];
  if (r.type !== undefined) out.push(['type', r.type]);
  const essence = typeEssence(r.type);
  if (essence !== undefined && essence !== '') out.push(['essence', essence]);
  const enc = a.get('encoding');
  if (enc !== undefined) out.push(['encoding', enc]);
  out.push(['rel', relToken(n.node.rel)]);
  out.push(['state', shown.result.state]);
  if (error !== undefined) out.push(['error', error]);
  for (const k of ['title', 'filename'] as const) {
    const v = a.get(k);
    if (v !== undefined) out.push([k, v]);
  }
  const cls = a.get('md2-class');
  if (cls !== undefined) out.push(['class', cls]);
  out.push(['data-m2-rel', rel]);
  return out;
}

async function renderItems(
  nodes: readonly ResolvedNode[],
  ctx: Ctx,
  base: number,
  originUri?: string,
): Promise<RenderedBlock[]> {
  const { associations, orphans } = analyseRels(nodes.map((n) => (n.kind === 'prose' ? n : n.node)));
  const orphanSet = new Set(orphans);
  const byId = new Map<string, ResolvedResource>();
  for (const n of nodes) if (n.kind === 'resource') byId.set(n.node.id, n);

  const alternates = new Map<string, ResolvedResource[]>();
  const descriptions = new Map<string, string[]>();
  const describes = new Map<string, string>();
  const suppressed = new Set<string>();
  for (const a of associations) {
    if (a.kind === 'alternate') {
      const alt = byId.get(a.nodeId);
      if (alt) {
        alternates.set(a.targetId, [...(alternates.get(a.targetId) ?? []), alt]);
        suppressed.add(a.nodeId);
      }
    } else {
      descriptions.set(a.targetId, [...(descriptions.get(a.targetId) ?? []), a.nodeId]);
      describes.set(a.nodeId, a.targetId);
    }
  }

  const candidates: TabCandidate[] = nodes.map((n) => {
    if (n.kind === 'prose') return { kind: 'prose', nonBlank: /\S/.test(n.text) };
    const id = n.node.id;
    const rel = orphanSet.has(id) ? 'inline' : effectiveRel(n.node.rel);
    return {
      kind: 'resource',
      id,
      rel,
      suppressed: suppressed.has(id),
      tabs: tabsAttr(n.node.resource.attributes),
    };
  });
  const { runsByFirstId, memberIds } = findSiblingTabRuns(candidates);

  const renderResource = async (
    n: ResolvedResource,
    inSiblingTabs: boolean,
  ): Promise<{ html: string; shown: ResolvedResource }> => {
    const id = n.node.id;
    const rel = orphanSet.has(id) ? 'inline' : effectiveRel(n.node.rel);
    // "Render at most one of the two" (A.1, spec-issues #18).
    const cands =
      rel === 'metadata' || rel === 'stylesheet' || rel === 'codec' || rel === 'review'
        ? [n]
        : [n, ...(alternates.get(id) ?? [])];
    const shown = cands.find((c) => renderable(c, ctx.handlers)) ?? n;
    const child = await renderChild(shown, ctx, rel, base, inSiblingTabs);

    const attrs = resourceAttrs(n, shown, rel, child.error);
    if (ctx.sourceLines) {
      if (originUri !== undefined) {
        attrs.push(['data-m2-source-uri', originUri]);
        attrs.push(['data-m2-source-line', String(n.node.startLine)]);
      } else {
        attrs.push(['data-m2-line', String(base + n.node.startLine)]);
      }
    }
    if (shown !== n) attrs.push(['data-m2-shown', shown.node.id]);
    const target = describes.get(id);
    if (target !== undefined) {
      attrs.push(['role', 'note']);
      attrs.push(['data-m2-describes', target]);
    }
    const desc = descriptions.get(id);
    if (desc) attrs.push(['aria-describedby', desc.map((d) => `m2-${d}`).join(' ')]);
    return { html: `<md2-resource${attrString(attrs)}>${child.html}</md2-resource>`, shown };
  };

  const fence = (info: string, body: string): Promise<string> => renderFence(info, body, ctx);
  const math = (tex: string, display: boolean): Promise<string> => renderMath(tex, display, ctx);
  const items: RenderedBlock[] = [];
  for (const n of nodes) {
    if (n.kind === 'prose') {
      if (!/\S/.test(n.text)) continue;
      for (const b of await renderMarkdownBlocks(n.text, {
        fence,
        math,
        ...(ctx.resolveImage ? { resolveImage: ctx.resolveImage } : {}),
      })) {
        if (ctx.sourceLines && b.line !== undefined) {
          if (originUri !== undefined) {
            const lineAttr = ` data-m2-source-uri="${escapeHtml(originUri)}" data-m2-source-line="${n.startLine + b.line}"`;
            items.push({ ...b, html: b.html.replace(/^<([A-Za-z][A-Za-z0-9-]*)/, `<$1${lineAttr}`) });
          } else {
            items.push({ ...b, html: withLine(b.html, base + n.startLine + b.line) });
          }
        } else {
          items.push(b);
        }
      }
      continue;
    }
    const id = n.node.id;
    if (suppressed.has(id)) continue;

    const run = runsByFirstId.get(id);
    if (run) {
      const tabs: TabItem[] = [];
      for (let idx = 0; idx < run.ids.length; idx++) {
        const memberId = run.ids[idx];
        const member = memberId === undefined ? undefined : byId.get(memberId);
        if (!member) continue;
        const { html, shown } = await renderResource(member, true);
        const a = member.node.resource.attributes;
        tabs.push({
          id: member.node.id,
          label: resourceTabLabel(a, typeEssence(shown.node.resource.type), idx),
          html,
          defaultOn: a.get('md2-default')?.toLowerCase() === 'on',
          state: shown.result.state,
        });
      }
      items.push({ html: renderTabsHtml(tabs, { group: run.group }) });
      continue;
    }
    if (memberIds.has(id)) continue;

    const { html } = await renderResource(n, false);
    items.push({ html });
  }
  return items;
}

async function renderDocument(
  nodes: readonly ResolvedNode[],
  ctx: Ctx,
  attrs: string,
  base: number,
  tabOpts?: { idPrefix: string; group?: string; label?: string; defaultTab?: string },
  originUri?: string,
): Promise<string> {
  const rendered = await renderItems(nodes, ctx, base, originUri);
  const body = tabOpts ? sectionizeTabs(rendered, tabOpts) : sectionize(rendered);
  return `<md2-document${attrs}>${body}</md2-document>`;
}

/** Render a resolved tree to the M2SS styling tree, as an HTML fragment. DOM-free. */
export function renderHtml(nodes: readonly ResolvedNode[], opts: RenderOptions = {}): Promise<string> {
  const ctx: Ctx = {
    handlers: opts.handlers ?? defaultHandlers(),
    sourceLines: opts.sourceLines === true,
    ...(opts.codeFence ? { codeFence: opts.codeFence } : {}),
    ...(opts.resolveImage ? { resolveImage: opts.resolveImage } : {}),
    ...(opts.onHandlerError ? { onHandlerError: opts.onHandlerError } : {}),
  };
  return renderDocument(nodes, ctx, ' data-m2-root', 0);
}
