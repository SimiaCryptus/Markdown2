import type { ByteQuota } from './decoders.js';
import { escapeHtml } from './html.js';
import { effectiveRel } from './rel.js';
import { renderHtml, type RenderOptions } from './render.js';
import { typeEssence, type ResolvedNode } from './runtime.js';
import {
  appliedSheets,
  collectStyles,
  composeCascade,
  selectionFor,
  type StylePreferences,
  type TypographyOptions,
  type TypographyPresetName,
} from './style.js';

export type DocumentTheme = 'auto' | 'light' | 'dark';

export interface HtmlDocumentOptions extends RenderOptions {
  /** Explicit HTML `<title>`. When omitted, derived from metadata, first `<h1>`, or `fallbackTitle`. */
  title?: string;
  /** Fallback `<title>` when neither `title`, metadata, nor an `<h1>` heading is present. */
  fallbackTitle?: string;
  /** Document language for `<html lang="...">`. Default `'en'`. */
  lang?: string;
  /** Color theme (`'auto'` follows `prefers-color-scheme`). Default `'auto'`. */
  theme?: DocumentTheme;
  /** Enhanced typography preset or options (`false` to omit). Default `true`. */
  typography?: boolean | TypographyPresetName | TypographyOptions;
  /** Apply embedded `rel="stylesheet"` `text/css` resources from the document. Default `true`. */
  includeDocumentStyles?: boolean;
  /** Additional user CSS strings placed in the `m2-user` cascade layer. */
  userCss?: readonly string[];
  /** Optional style group preferences for embedded document stylesheets. */
  stylePreferences?: StylePreferences;
  /** Remaining decoded-size quota for `data:` URLs in author stylesheets. */
  styleQuota?: ByteQuota;
  /** Include the inline WAI-ARIA tab controller script when `<md2-tabs>` is present. Default `true`. */
  includeScripts?: boolean;
}

/**
 * Readable standalone page layout and component theme, placed in `@layer m2-ua`
 * so user and document author stylesheets can override any rule cleanly.
 */
export const DEFAULT_DOCUMENT_THEME_CSS = `
html {
  box-sizing: border-box;
  -webkit-text-size-adjust: 100%;
}
*, *::before, *::after { box-sizing: inherit; }
body {
  margin: 0;
  padding: clamp(1rem, 3vw, 2.5rem) clamp(1rem, 4vw, 2rem);
  background: var(--md2-page-bg, #f7f3ea);
  color: var(--md2-ink, #25222c);
  font-family: var(--md2-font, Georgia, 'Iowan Old Style', 'Palatino Linotype', serif);
}
main.md2-surface {
  max-width: 54rem;
  margin: 0 auto;
}
md2-document[data-m2-root] {
  --md2-bg: #fffdf8; --md2-page-bg: #f7f3ea; --md2-ink: #25222c; --md2-muted: #6c6575; --md2-rule: #e0d7c7;
  --md2-card: #faf6ee; --md2-code: #f3eee4; --md2-accent: #b0802a; --md2-link: #0f6b5f;
  --md2-bad: #b4441c; --md2-warn: #946500;
  --md2-font: Georgia, 'Iowan Old Style', 'Palatino Linotype', serif;
  --md2-heading-font: var(--md2-font);
  --md2-ui: system-ui, -apple-system, 'Segoe UI', sans-serif;
  --md2-mono: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  color: var(--md2-ink);
  background: var(--md2-bg);
  padding: clamp(1.25rem, 3vw, 2.5rem);
  border-radius: 12px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
}
:where([data-md2-theme='dark']) body {
  --md2-page-bg: #16141c;
  --md2-ink: #e6e0d3;
}
:where([data-md2-theme='dark']) md2-document[data-m2-root] {
  --md2-bg: #1f1d26; --md2-page-bg: #16141c; --md2-ink: #e6e0d3; --md2-muted: #9c94a5; --md2-rule: #3a3644;
  --md2-card: #26232d; --md2-code: #2c2934; --md2-accent: #d9a84e; --md2-link: #57c0ac;
  --md2-bad: #ef7c55; --md2-warn: #e2b24c;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
}
@media (prefers-color-scheme: dark) {
  :where(html:not([data-md2-theme])) body {
    --md2-page-bg: #16141c;
    --md2-ink: #e6e0d3;
  }
  :where(html:not([data-md2-theme])) md2-document[data-m2-root] {
    --md2-bg: #1f1d26; --md2-page-bg: #16141c; --md2-ink: #e6e0d3; --md2-muted: #9c94a5; --md2-rule: #3a3644;
    --md2-card: #26232d; --md2-code: #2c2934; --md2-accent: #d9a84e; --md2-link: #57c0ac;
    --md2-bad: #ef7c55; --md2-warn: #e2b24c;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  }
}
md2-resource { margin: 1.2em 0; padding: 0.8em 1em; border: 1px solid var(--md2-rule); border-radius: 10px; background: var(--md2-card); }
md2-resource[title]::before, md2-resource[essence]::before {
  display: block; margin-bottom: 0.6rem; font: 600 0.66rem/1.2 var(--md2-ui); letter-spacing: 0.1em;
  text-transform: uppercase; color: var(--md2-muted);
}
md2-resource[essence]::before { content: attr(essence); }
md2-resource[title]::before { content: attr(title) '  ·  ' attr(essence); }
md2-resource:is(:not([state='decoded']), [error])::before { content: none; }
md2-resource[state='locked'] { border-style: dashed; border-color: var(--md2-accent); }
md2-resource[state='failed'] { border-color: var(--md2-bad); }
md2-resource > md2-document { background: transparent; padding: 0; box-shadow: none; }
md2-fallback { border-radius: 8px; background: var(--md2-bg); color: var(--md2-muted); font: 0.85rem/1.5 var(--md2-ui); }
md2-label { font-style: italic; color: var(--md2-ink); }
md2-detail { margin-top: 0.2rem; font: 0.75rem/1.5 var(--md2-mono); }
.m2-hint { color: var(--md2-warn); }
.m2-text, .m2-json, .m2-yaml { margin: 0; }
.m2-image, .m2-wavedrom { display: block; max-width: 100%; height: auto; margin: 0 auto; }
.m2-math-block { text-align: center; overflow-x: auto; margin: 0 0 1.2em; }
.m2-math { max-width: 100%; }
img.m2-math-inline { display: inline; vertical-align: -0.15em; margin: 0; }
:where([data-md2-theme='dark']) .m2-math { filter: invert(0.9); }
@media (prefers-color-scheme: dark) { :where(html:not([data-md2-theme])) .m2-math { filter: invert(0.9); } }
.m2-wave-block { overflow-x: auto; background: #fff; border-radius: 6px; padding: 0.25rem; }
.m2-attachment { display: inline-flex; gap: 0.5em; padding: 0.45em 0.9em; border-radius: 99px; background: var(--md2-code); font: 0.85rem var(--md2-ui); }
@media print {
  body { background: #fff; padding: 0; }
  md2-document[data-m2-root] { box-shadow: none; padding: 0; }
}
`.trim();

/** Lightweight WAI-ARIA tab controller for standalone HTML output containing `<md2-tabs>`. */
export const TABS_RUNTIME_SCRIPT = `(() => {
  const directTabs = (c) => {
    const list = c.querySelector(':scope > md2-tablist');
    return list ? [...list.querySelectorAll(':scope > button[role="tab"]')] : [];
  };
  const directPanels = (c) => [...c.querySelectorAll(':scope > md2-tabpanel')];
  const activate = (tab, focus, sync) => {
    const c = tab.closest('md2-tabs');
    if (!c) return;
    const tabs = directTabs(c);
    const idx = tabs.indexOf(tab);
    if (idx < 0) return;
    const panels = directPanels(c);
    tabs.forEach((t, i) => {
      const on = i === idx;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      const p = panels[i];
      if (p) {
        p.hidden = !on;
        if (on) p.setAttribute('data-m2-active', 'true');
        else p.removeAttribute('data-m2-active');
      }
    });
    if (focus) tab.focus();
    const group = c.getAttribute('group');
    if (sync && group) {
      const label = (tab.textContent || '').trim();
      if (label) {
        document.querySelectorAll('md2-tabs[group]').forEach((other) => {
          if (other === c || other.getAttribute('group') !== group) return;
          const match = directTabs(other).find((t) => (t.textContent || '').trim() === label);
          if (match && match.getAttribute('aria-selected') !== 'true') activate(match, false, false);
        });
      }
    }
  };
  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target.closest('md2-tablist > button[role="tab"]') : null;
    if (t) activate(t, false, true);
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target instanceof Element ? e.target.closest('md2-tablist > button[role="tab"]') : null;
    if (!t) return;
    const c = t.closest('md2-tabs');
    if (!c) return;
    const tabs = directTabs(c);
    const idx = tabs.indexOf(t);
    if (idx < 0 || tabs.length < 2) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    if (tabs[next]) activate(tabs[next], true, true);
  });
})();`;

const decoder = new TextDecoder('utf-8');

function extractMetadataTitle(nodes: readonly ResolvedNode[]): string | undefined {
  for (const n of nodes) {
    if (n.kind !== 'resource') continue;
    if (effectiveRel(n.node.rel) !== 'metadata') continue;
    if (n.result.state !== 'decoded' || n.result.bytes === undefined) continue;
    const type = typeEssence(n.node.resource.type);
    const text = decoder.decode(n.result.bytes);
    if (type === 'application/json') {
      try {
        const parsed: unknown = JSON.parse(text);
        if (typeof parsed === 'object' && parsed !== null && 'title' in parsed) {
          const title = (parsed as { title?: unknown }).title;
          if (typeof title === 'string' && title.trim() !== '') return title.trim();
        }
      } catch {
        // Ignore malformed metadata JSON.
      }
    } else if (type === 'application/yaml' || type === 'text/yaml' || type === undefined) {
      const m = /^\s*title\s*:\s*(.+?)\s*$/m.exec(text);
      if (m?.[1] !== undefined) {
        const raw = m[1].trim();
        const unquoted =
          (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
            ? raw.slice(1, -1).trim()
            : raw;
        if (unquoted !== '') return unquoted;
      }
    }
  }
  return undefined;
}

function extractFirstHeading(html: string): string | undefined {
  const m = /<h1(?:\s[^>]*)?>([\s\S]*?)<\/h1>/i.exec(html);
  if (m?.[1] === undefined) return undefined;
  const text = m[1]
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
  return text === '' ? undefined : text;
}

/** Escape closing `<style>` tag sequences so embedded CSS cannot break out of `<style>`. */
function safeStyleContent(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

/**
 * Determine the document `<title>` from explicit option, decoded metadata
 * resource, first rendered `<h1>`, or fallback.
 */
export function extractDocumentTitle(
  nodes: readonly ResolvedNode[],
  renderedHtml: string,
  opts: { title?: string; fallbackTitle?: string } = {},
): string {
  if (opts.title !== undefined && opts.title.trim() !== '') return opts.title.trim();
  const meta = extractMetadataTitle(nodes);
  if (meta !== undefined) return meta;
  const heading = extractFirstHeading(renderedHtml);
  if (heading !== undefined) return heading;
  if (opts.fallbackTitle !== undefined && opts.fallbackTitle.trim() !== '') return opts.fallbackTitle.trim();
  return 'Markdown2 Document';
}

/**
 * Render a resolved Markdown2 tree to a complete, self-contained HTML5 document
 * including the M2SS CSS cascade, optional embedded document stylesheets, and
 * lightweight interactive tab support. DOM-free.
 */
export async function renderHtmlDocument(
  nodes: readonly ResolvedNode[],
  opts: HtmlDocumentOptions = {},
): Promise<string> {
  const bodyHtml = await renderHtml(nodes, opts);
  const title = extractDocumentTitle(nodes, bodyHtml, {
    ...(opts.title !== undefined ? { title: opts.title } : {}),
    ...(opts.fallbackTitle !== undefined ? { fallbackTitle: opts.fallbackTitle } : {}),
  });

  const includeDocStyles = opts.includeDocumentStyles !== false;
  const authorSheets = includeDocStyles
    ? (() => {
        const model = collectStyles(nodes);
        return appliedSheets(model, selectionFor(model, opts.stylePreferences));
      })()
    : [];

  const cascade = composeCascade({
    author: authorSheets,
    typography: opts.typography ?? true,
    ...(opts.userCss !== undefined ? { user: opts.userCss } : {}),
    ...(opts.styleQuota !== undefined ? { quota: opts.styleQuota } : {}),
  });

  const css = safeStyleContent(`${cascade}\n@layer m2-ua {\n${DEFAULT_DOCUMENT_THEME_CSS}\n}`);
  const lang = opts.lang ?? 'en';
  const theme = opts.theme ?? 'auto';
  const themeAttr = theme === 'light' || theme === 'dark' ? ` data-md2-theme="${theme}"` : '';
  const needsTabsScript = opts.includeScripts !== false && bodyHtml.includes('<md2-tabs');
  const scriptBlock = needsTabsScript ? `\n<script>\n${TABS_RUNTIME_SCRIPT}\n</script>` : '';

  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}"${themeAttr}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${css}
</style>
</head>
<body>
<main class="md2-surface">
${bodyHtml}
</main>${scriptBlock}
</body>
</html>
`;
}
