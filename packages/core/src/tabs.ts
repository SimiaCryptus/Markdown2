import { escapeHtml } from './html.js';
import type { RenderedBlock } from './markdown.js';
import type { DecodeState } from './types.js';

/**
 * Tabbed elements for the M2SS styling tree:
 * `md2-tabs`, `md2-tablist`, `md2-tabpanel`, and WAI-ARIA `button[role="tab"]`.
 *
 * Two authoring modes, both using the `md2-tabs` extension attribute:
 * 1. Sibling resource tabs: consecutive resources sharing the same `md2-tabs="<group>"`.
 * 2. Section tabs: a single `text/markdown` resource with `md2-tabs` whose top-level
 *    headings define the tabs.
 */

export interface TabItem {
  /** Unique id suffix for tab/panel ARIA linkage. */
  id: string;
  /** Visible label on the tab button. */
  label: string;
  /** Inner HTML for the tabpanel. */
  html: string;
  /** Whether this tab requested `md2-default="on"`. */
  defaultOn?: boolean;
  /** Resource decode state, if backed by a resource. */
  state?: DecodeState;
}

const NON_GROUP_VALUES: ReadonlySet<string> = new Set(['', 'true', 'sections', 'headings']);

/** Normalise the `md2-tabs` attribute. Returns null when tabs are not requested. */
export function tabsAttr(attrs: ReadonlyMap<string, string>): string | null {
  const raw = attrs.get('md2-tabs');
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === 'false' || trimmed.toLowerCase() === 'off') return null;
  return trimmed;
}

/** True when `md2-tabs` names a sibling group (rather than a container-only flag). */
export function isSiblingTabGroup(value: string): boolean {
  return !NON_GROUP_VALUES.has(value.toLowerCase());
}

/** Decode basic HTML entities produced by `escapeHtml` for plain-text tab labels. */
function unescapeBasic(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Extract plain text from a rendered heading HTML fragment. */
export function headingLabel(html: string, fallback: string): string {
  const text = unescapeBasic(html.replace(/<[^>]*>/g, '')).trim();
  return text === '' ? fallback : text;
}

export interface TabCandidate {
  kind: 'prose' | 'resource';
  /** For prose: whether it contains non-whitespace text. */
  nonBlank?: boolean;
  /** For resource: node id. */
  id?: string;
  /** For resource: effective rel. */
  rel?: string;
  /** For resource: suppressed by `alternate`. */
  suppressed?: boolean;
  /** For resource: raw `md2-tabs` attribute value, if any. */
  tabs?: string | null;
}

/**
 * Identify sibling resource tab runs of length >= 2.
 * Returns a map from the first resource id of each run to `{ group, ids }`,
 * plus a set of all resource ids that belong to any sibling tab run.
 */
export function findSiblingTabRuns(candidates: readonly TabCandidate[]): {
  runsByFirstId: Map<string, { group: string; ids: string[] }>;
  memberIds: Set<string>;
} {
  const runsByFirstId = new Map<string, { group: string; ids: string[] }>();
  const memberIds = new Set<string>();
  let curGroup: string | null = null;
  let curIds: string[] = [];

  const flush = (): void => {
    if (curGroup !== null && curIds.length >= 2) {
      const first = curIds[0];
      if (first !== undefined) {
        runsByFirstId.set(first, { group: curGroup, ids: curIds });
        for (const id of curIds) memberIds.add(id);
      }
    }
    curGroup = null;
    curIds = [];
  };

  for (const c of candidates) {
    if (c.kind === 'prose') {
      if (c.nonBlank === true) flush();
      continue;
    }
    if (c.suppressed === true || c.rel === 'stylesheet' || c.rel === 'metadata') continue;
    const t = c.tabs ?? null;
    if (t !== null && isSiblingTabGroup(t) && c.id !== undefined) {
      if (curGroup === t) {
        curIds.push(c.id);
      } else {
        flush();
        curGroup = t;
        curIds = [c.id];
      }
    } else {
      flush();
    }
  }
  flush();
  return { runsByFirstId, memberIds };
}

/** Derive a human-readable tab label for a resource. */
export function resourceTabLabel(
  attrs: ReadonlyMap<string, string>,
  essence: string | undefined,
  index: number,
): string {
  return attrs.get('title') ?? attrs.get('filename') ?? essence ?? `Tab ${index + 1}`;
}

/** Render a `<md2-tabs>` element with WAI-ARIA tablist and tabpanels. */
export function renderTabsHtml(
  tabs: readonly TabItem[],
  opts: { group?: string; label?: string; activeIndex?: number } = {},
): string {
  if (tabs.length === 0) return '';
  let active = opts.activeIndex;
  if (active === undefined || active < 0 || active >= tabs.length) {
    const defIdx = tabs.findIndex((t) => t.defaultOn === true);
    active = defIdx >= 0 ? defIdx : 0;
  }

  const groupAttr =
    opts.group !== undefined && opts.group !== ''
      ? ` group="${escapeHtml(opts.group)}" data-m2-tabs="${escapeHtml(opts.group)}"`
      : ' data-m2-tabs=""';
  const ariaLabel = opts.label ?? (opts.group !== undefined && opts.group !== '' ? opts.group : 'Tabs');

  const buttons = tabs
    .map((t, i) => {
      const selected = i === active;
      const tabId = `m2-tab-${t.id}`;
      const panelId = `m2-panel-${t.id}`;
      const stateAttr = t.state !== undefined ? ` data-state="${escapeHtml(t.state)}"` : '';
      return `<button type="button" class="m2-tab" role="tab" id="${escapeHtml(tabId)}" aria-selected="${selected ? 'true' : 'false'}" aria-controls="${escapeHtml(panelId)}" tabindex="${selected ? '0' : '-1'}" data-m2-tab-index="${i}"${stateAttr}>${escapeHtml(t.label)}</button>`;
    })
    .join('');

  const panels = tabs
    .map((t, i) => {
      const selected = i === active;
      const tabId = `m2-tab-${t.id}`;
      const panelId = `m2-panel-${t.id}`;
      const vis = selected ? ' data-m2-active="true"' : ' hidden';
      return `<md2-tabpanel role="tabpanel" id="${escapeHtml(panelId)}" aria-labelledby="${escapeHtml(tabId)}" tabindex="0"${vis}>${t.html}</md2-tabpanel>`;
    })
    .join('\n');

  return `<md2-tabs${groupAttr}>\n<md2-tablist role="tablist" aria-label="${escapeHtml(ariaLabel)}">${buttons}</md2-tablist>\n${panels}\n</md2-tabs>`;
}

/**
 * Derive sections (style.md §4.2): each top-level heading opens an
 * `md2-section` that runs to the next heading of the same or smaller level.
 */
export function sectionize(items: readonly RenderedBlock[]): string {
  const out: string[] = [];
  const stack: number[] = [];
  for (const it of items) {
    if (it.heading !== undefined) {
      while ((stack.at(-1) ?? 0) >= it.heading) {
        out.push('</md2-section>');
        stack.pop();
      }
      out.push(`<md2-section level="${it.heading}">`);
      stack.push(it.heading);
    }
    out.push(it.html);
  }
  out.push(...stack.map(() => '</md2-section>'));
  return out.join('\n');
}

/**
 * Render a list of rendered blocks as section-based tabs when there are at
 * least 2 top-level headings. Falls back to `sectionize` otherwise.
 */
export function sectionizeTabs(
  items: readonly RenderedBlock[],
  opts: { idPrefix: string; group?: string; label?: string; defaultTab?: string },
): string {
  let minLevel = Infinity;
  for (const it of items) {
    if (it.heading !== undefined && it.heading < minLevel) minLevel = it.heading;
  }
  if (!Number.isFinite(minLevel)) return sectionize(items);

  const preamble: RenderedBlock[] = [];
  const slices: RenderedBlock[][] = [];
  for (const it of items) {
    if (it.heading === minLevel) {
      slices.push([it]);
    } else if (slices.length === 0) {
      preamble.push(it);
    } else {
      slices.at(-1)?.push(it);
    }
  }
  if (slices.length < 2) return sectionize(items);

  const tabs: TabItem[] = slices.map((slice, i) => {
    const first = slice[0];
    const label = first ? headingLabel(first.html, `Tab ${i + 1}`) : `Tab ${i + 1}`;
    // Mark the outer section so stylesheets can optionally hide the redundant heading.
    const body = sectionize(slice).replace(/^<md2-section /, '<md2-section data-m2-tab-heading ');
    return { id: `${opts.idPrefix}-s${i}`, label, html: body };
  });

  let activeIndex: number | undefined;
  if (opts.defaultTab !== undefined && opts.defaultTab !== '') {
    const def = opts.defaultTab.trim();
    const asNum = /^\d+$/.test(def) ? Number.parseInt(def, 10) - 1 : -1;
    if (asNum >= 0 && asNum < tabs.length) {
      activeIndex = asNum;
    } else {
      const lower = def.toLowerCase();
      const byName = tabs.findIndex((t) => t.label.toLowerCase() === lower);
      if (byName >= 0) activeIndex = byName;
    }
  }

  const tabsHtml = renderTabsHtml(tabs, {
    ...(opts.group !== undefined ? { group: opts.group } : {}),
    ...(opts.label !== undefined ? { label: opts.label } : {}),
    ...(activeIndex !== undefined ? { activeIndex } : {}),
  });
  return preamble.length === 0 ? tabsHtml : `${sectionize(preamble)}\n${tabsHtml}`;
}
