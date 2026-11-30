import { LimitExceeded, type ByteQuota } from './decoders.js';
import { effectiveRel } from './rel.js';
import { typeEssence, type ResolvedNode, type ResolvedResource } from './runtime.js';
import type { DecodeState, Diagnostic, DiagnosticCode } from './types.js';

/**
 * Markdown2 Style Sheets (style.md).
 *
 * - Document stylesheets are `rel="stylesheet"` resources of type `text/css`.
 * - Each applied sheet is sanitised (§8.1), scoped to its own `md2-document` (§5.3)
 *   and placed in the author layer.
 * - The three CSS origins are mapped onto cascade layers
 *   `m2-ua < m2-user < m2-author` (§6.1). For normal declarations later layers
 *   win; for `!important` earlier layers win, exactly as for CSS origins.
 */

/** Appendix A baseline, plus containment of the top-level document (§8.2). */
export const UA_STYLESHEET = `md2-document,
md2-section,
md2-resource,
md2-view,
md2-fallback,
md2-tabs,
md2-tabpanel { display: block; }

md2-tablist { display: flex; flex-wrap: wrap; }
md2-tabpanel[hidden] { display: none; }

@media print {
  md2-tabpanel[hidden] { display: block !important; }
}

md2-resource[rel="metadata"],
md2-resource[rel="stylesheet"] { display: none; }

md2-fallback {
  display: block !important;
  visibility: visible !important;
  opacity: 1 !important;
  border: 1px solid;
  padding: 0.5em 0.75em;
}

md2-label  { display: inline; font-weight: bold; }
md2-detail { display: block; font-size: 0.875em; }

md2-document[data-m2-root] {
  display: block !important;
  position: relative !important;
  contain: layout paint !important;
  overflow: clip !important;
}`;

export interface DocStylesheet {
  /** Node id of the stylesheet resource. */
  id: string;
  /** Node id of the nested resource whose document this sheet belongs to; `''` for the top level. */
  scope: string;
  /** Title of the nested resource, for grouping in reader controls (§5.3). */
  scopeLabel?: string;
  title?: string;
  group?: string;
  defaultOn?: boolean;
  media?: string;
  state: DecodeState;
  /** Decoded CSS, or null when the sheet cannot be applied (not decoded, wrong type, bad media). */
  css: string | null;
}

export interface StyleGroup {
  key: string;
  scope: string;
  scopeLabel?: string;
  name: string;
  /** A group of one is a toggle, a group of many is a choice (§5.2). */
  kind: 'toggle' | 'alternatives';
  members: DocStylesheet[];
}

export interface StyleModel {
  sheets: DocStylesheet[];
  groups: StyleGroup[];
  diagnostics: Diagnostic[];
}

/** Group key → selected member id (alternatives) or on/off (toggle). */
export type StyleSelection = Map<string, string | boolean>;

/** Remembered reader preferences, matched by exact group name and title (§6.2). */
export interface StylePreferences {
  choices: ReadonlyMap<string, string>;
  toggles: ReadonlyMap<string, boolean>;
}

const MEDIA = /^[A-Za-z0-9\s(),:./<>=-]+$/;

function nodeLabel(e: ResolvedResource): string {
  const a = e.node.resource.attributes;
  return a.get('title') ?? a.get('filename') ?? e.node.id;
}

function toSheet(
  e: ResolvedResource,
  scope: string,
  scopeLabel: string | undefined,
  diagnostics: Diagnostic[],
): DocStylesheet {
  const { node, result } = e;
  const a = node.resource.attributes;
  const report = (code: DiagnosticCode, message: string): void => {
    diagnostics.push({ code, message, line: node.startLine, nodeId: node.id });
  };

  let css: string | null = null;
  if (typeEssence(node.resource.type) !== 'text/css') {
    report('stylesheet-not-css', `Stylesheet has type ${node.resource.type ?? '(none)'}, not text/css; not applied`);
  } else if (result.state === 'decoded' && result.bytes !== undefined) {
    try {
      css = new TextDecoder('utf-8', { fatal: true }).decode(result.bytes);
    } catch {
      report('invalid-utf-8', 'Stylesheet is not valid UTF-8; not applied');
    }
  }

  let defaultOn: boolean | undefined;
  const def = a.get('md2-default');
  if (def === 'on') defaultOn = true;
  else if (def === 'off') defaultOn = false;
  else if (def !== undefined) report('stylesheet-bad-default', `md2-default="${def}" ignored; use "on" or "off"`);

  const media = a.get('md2-media');
  if (media !== undefined && !MEDIA.test(media)) {
    report('stylesheet-bad-media', 'md2-media is not a plain media query list; stylesheet not applied');
    css = null;
  }

  const group = a.get('md2-group');
  const title = a.get('title');
  if (group !== undefined && title === undefined) {
    report('stylesheet-missing-title', `Member of group "${group}" has no title`);
  }

  return {
    id: node.id,
    scope,
    state: result.state,
    css,
    ...(scopeLabel !== undefined ? { scopeLabel } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(group !== undefined ? { group } : {}),
    ...(defaultOn !== undefined ? { defaultOn } : {}),
    ...(media !== undefined ? { media } : {}),
  };
}

/** Collect every document stylesheet in pre-order (§5.4) and derive groups (§5.2). */
export function collectStyles(nodes: readonly ResolvedNode[]): StyleModel {
  const sheets: DocStylesheet[] = [];
  const diagnostics: Diagnostic[] = [];
  const walk = (level: readonly ResolvedNode[], scope: string, scopeLabel: string | undefined): void => {
    for (const n of level) {
      if (n.kind !== 'resource') continue;
      if (effectiveRel(n.node.rel) === 'stylesheet') sheets.push(toSheet(n, scope, scopeLabel, diagnostics));
      if (n.children) walk(n.children, n.node.id, nodeLabel(n));
    }
  };
  walk(nodes, '', undefined);

  const byKey = new Map<string, StyleGroup>();
  for (const s of sheets) {
    if (s.group === undefined) continue;
    const key = JSON.stringify([s.scope, s.group]);
    let g = byKey.get(key);
    if (!g) {
      g = {
        key,
        scope: s.scope,
        name: s.group,
        kind: 'toggle',
        members: [],
        ...(s.scopeLabel !== undefined ? { scopeLabel: s.scopeLabel } : {}),
      };
      byKey.set(key, g);
    }
    g.members.push(s);
  }
  const groups = [...byKey.values()];
  for (const g of groups) g.kind = g.members.length === 1 ? 'toggle' : 'alternatives';
  return { sheets, groups, diagnostics };
}

/** The document's initial choice for a group (§5.2). */
export function groupDefault(g: StyleGroup): string | boolean {
  if (g.kind === 'toggle') return g.members[0]?.defaultOn !== false;
  return (g.members.find((m) => m.defaultOn === true) ?? g.members[0])?.id ?? '';
}

/**
 * Selection for a model: document defaults, overridden by remembered
 * preferences that match by exact group name and title (§6.2).
 */
export function selectionFor(model: StyleModel, prefs?: StylePreferences): StyleSelection {
  const sel: StyleSelection = new Map();
  for (const g of model.groups) {
    sel.set(g.key, groupDefault(g));
    if (!prefs) continue;
    if (g.kind === 'toggle') {
      const on = prefs.toggles.get(g.name);
      if (on !== undefined) sel.set(g.key, on);
    } else {
      const title = prefs.choices.get(g.name);
      const m = title === undefined ? undefined : g.members.find((x) => x.title === title);
      if (m) sel.set(g.key, m.id);
    }
  }
  return sel;
}

/** Sheets to apply, in document order. Selection never reorders sheets (§5.4). */
export function appliedSheets(model: StyleModel, selection: ReadonlyMap<string, string | boolean>): DocStylesheet[] {
  const groupOf = new Map<string, StyleGroup>();
  for (const g of model.groups) for (const m of g.members) groupOf.set(m.id, g);
  return model.sheets.filter((s) => {
    if (s.css === null) return false;
    const g = groupOf.get(s.id);
    if (g === undefined) return true;
    const sel = selection.get(g.key) ?? groupDefault(g);
    return g.kind === 'toggle' ? sel === true : sel === s.id;
  });
}

/** Scope root of a document: the top-level `md2-document`, or the one inside a nested resource. */
export function scopeSelector(scope: string): string {
  if (scope === '') return 'md2-document[data-m2-root]';
  return `md2-resource[data-m2-id="${scope.replace(/["\\]/g, '\\$&')}"] > md2-document`;
}

// ------------------------------------------------------------------ sanitiser

export interface SanitizeOptions {
  /** Keep non-`data:` URLs (user origin only; §8 permits relaxing for users). */
  allowRemoteUrls?: boolean;
  /** Rewrite `:root` to `:scope` (top-level document stylesheets). */
  rootToScope?: boolean;
  /** `data:` URL bytes are charged here (§8.1). */
  quota?: ByteQuota;
}

export interface SanitizedCss {
  css: string;
  /** What was removed, for diagnostics. */
  removed: string[];
}

/** At-rules that fetch, or that could break out of the scope wrapper. */
const DROPPED_AT_RULES: ReadonlySet<string> = new Set(['import', 'namespace', 'charset', 'scope']);
/** Functions that fetch from strings, reference other elements or run script. */
const BLOCKED_FUNCTIONS: ReadonlySet<string> = new Set([
  'image-set',
  '-webkit-image-set',
  'image',
  'cross-fade',
  '-webkit-cross-fade',
  'src',
  'element',
  '-moz-element',
  'expression',
  'paint',
]);
/** Script-bearing legacy properties (§8.2). */
const BLOCKED_PROPERTIES: ReadonlySet<string> = new Set(['behavior', '-moz-binding']);

const isHex = (c: string): boolean => /^[0-9a-fA-F]$/.test(c);
const isWs = (c: string): boolean => c === ' ' || c === '\t' || c === '\n';
const isNameStart = (c: string): boolean => c !== '' && (/[A-Za-z_]/.test(c) || c.charCodeAt(0) >= 0x80);
const isNameChar = (c: string): boolean => isNameStart(c) || /[0-9-]/.test(c);
const validEscape = (s: string, i: number): boolean =>
  s.charAt(i) === '\\' && i + 1 < s.length && s.charAt(i + 1) !== '\n';
const openFor = (c: string): string => (c === ')' ? '(' : c === ']' ? '[' : '{');
const closeFor = (c: string): string => (c === '(' ? ')' : c === '[' ? ']' : '}');

function startsIdent(s: string, i: number): boolean {
  const c = s.charAt(i);
  if (c === '-') {
    const d = s.charAt(i + 1);
    return isNameStart(d) || d === '-' || validEscape(s, i + 1);
  }
  return isNameStart(c) || validEscape(s, i);
}

/** Decode the escape at `s[i] === '\\'`. Returns the character and the end index. */
function readEscape(s: string, i: number): [string, number] {
  let j = i + 1;
  if (isHex(s.charAt(j))) {
    let hex = '';
    while (hex.length < 6 && isHex(s.charAt(j))) {
      hex += s.charAt(j);
      j++;
    }
    if (isWs(s.charAt(j))) j++;
    const cp = Number.parseInt(hex, 16);
    const bad = cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff);
    return [bad ? '\ufffd' : String.fromCodePoint(cp), j];
  }
  return [s.charAt(j), j + 1];
}

function readName(s: string, i: number): { value: string; end: number } {
  let value = '';
  let j = i;
  for (;;) {
    const c = s.charAt(j);
    if (isNameChar(c)) {
      value += c;
      j++;
    } else if (validEscape(s, j)) {
      const [ch, e] = readEscape(s, j);
      value += ch;
      j = e;
    } else {
      return { value, end: j };
    }
  }
}

/** Read a string; an unescaped newline ends it (and is left in the stream). Output is always closed. */
function readString(s: string, i: number): { raw: string; value: string; end: number } {
  const q = s.charAt(i);
  let j = i + 1;
  let raw = q;
  let value = '';
  while (j < s.length) {
    const c = s.charAt(j);
    if (c === q) {
      j++;
      break;
    }
    if (c === '\n') break;
    if (c === '\\') {
      if (j + 1 >= s.length) {
        j++;
        break;
      }
      if (s.charAt(j + 1) === '\n') {
        j += 2; // line continuation
        continue;
      }
      const [ch, e] = readEscape(s, j);
      raw += s.slice(j, e);
      value += ch;
      j = e;
      continue;
    }
    raw += c;
    value += c;
    j++;
  }
  return { raw: raw + q, value, end: j };
}

function skipComment(s: string, i: number): number {
  const e = s.indexOf('*/', i + 2);
  return e < 0 ? s.length : e + 2;
}

/** Index just past the `)` matching the `(` at `i`. */
function skipParens(s: string, i: number): number {
  let depth = 0;
  let j = i;
  while (j < s.length) {
    const c = s.charAt(j);
    if (c === '/' && s.charAt(j + 1) === '*') {
      j = skipComment(s, j);
      continue;
    }
    if (c === '"' || c === "'") {
      j = readString(s, j).end;
      continue;
    }
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return j + 1;
    }
    j++;
  }
  return s.length;
}

/** Skip an at-rule statement: up to `;`, through its block, or up to the enclosing `}`. */
function skipStatement(s: string, i: number): number {
  const stack: string[] = [];
  let j = i;
  while (j < s.length) {
    const c = s.charAt(j);
    if (c === '/' && s.charAt(j + 1) === '*') {
      j = skipComment(s, j);
      continue;
    }
    if (c === '"' || c === "'") {
      j = readString(s, j).end;
      continue;
    }
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '{' || c === '(' || c === '[') stack.push(c);
    else if (c === '}' || c === ')' || c === ']') {
      if (stack.length === 0) {
        if (c === '}') return j;
      } else if (stack.at(-1) === openFor(c)) {
        stack.pop();
        if (c === '}' && stack.length === 0) return j + 1;
      }
    } else if (c === ';' && stack.length === 0) return j + 1;
    j++;
  }
  return s.length;
}

/** Read the argument of `url(` starting just after the `(`. `value` is null for a bad URL. */
function readUrl(s: string, i: number): { value: string | null; end: number } {
  let j = i;
  while (isWs(s.charAt(j))) j++;
  const first = s.charAt(j);
  if (first === '"' || first === "'") {
    const str = readString(s, j);
    let k = str.end;
    while (isWs(s.charAt(k))) k++;
    if (s.charAt(k) === ')') return { value: str.value, end: k + 1 };
    return { value: null, end: skipParens(s, i - 1) };
  }
  let value = '';
  while (j < s.length) {
    const ch = s.charAt(j);
    if (ch === ')') return { value, end: j + 1 };
    if (isWs(ch)) {
      let k = j;
      while (isWs(s.charAt(k))) k++;
      if (s.charAt(k) === ')') return { value, end: k + 1 };
      break;
    }
    const code = ch.charCodeAt(0);
    const control = code <= 8 || code === 11 || (code >= 14 && code <= 31) || code === 127;
    if (ch === '"' || ch === "'" || ch === '(' || control) break;
    if (ch === '\\') {
      if (!validEscape(s, j)) break;
      const [d, e] = readEscape(s, j);
      value += d;
      j = e;
      continue;
    }
    value += ch;
    j++;
  }
  // Bad URL: consume the remnants up to ")".
  while (j < s.length) {
    if (s.charAt(j) === ')') return { value: null, end: j + 1 };
    j = validEscape(s, j) ? readEscape(s, j)[1] : j + 1;
  }
  return { value: null, end: s.length };
}

function cssString(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ')}"`;
}

/**
 * Sanitise untrusted CSS (§8.1, §8.2).
 *
 * The output is re-serialised from our own tokenisation and is always
 * balanced: stray closers are dropped and open blocks are closed at the end.
 * Wrapping it in `@scope { … }` can therefore never be escaped.
 */
export function sanitizeCss(input: string, opts: SanitizeOptions = {}): SanitizedCss {
  const s = input
    .replace(/\r\n?|\f/g, '\n')
    .split('\0')
    .join('\ufffd');
  const removed: string[] = [];
  const stack: string[] = [];
  const charge = (n: number): boolean => {
    if (!opts.quota) return true;
    try {
      opts.quota.charge(n);
      return true;
    } catch (e) {
      if (e instanceof LimitExceeded) return false;
      throw e;
    }
  };
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s.charAt(i);
    if (c === '/' && s.charAt(i + 1) === '*') {
      i = skipComment(s, i);
      out += ' ';
      continue;
    }
    if (c === '"' || c === "'") {
      const str = readString(s, i);
      out += str.raw;
      i = str.end;
      continue;
    }
    if (c === '{' || c === '(' || c === '[') {
      stack.push(c);
      out += c;
      i++;
      continue;
    }
    if (c === '}' || c === ')' || c === ']') {
      if (stack.at(-1) === openFor(c)) {
        stack.pop();
        out += c;
      } else {
        removed.push(`unbalanced ${c}`);
      }
      i++;
      continue;
    }
    if (c === '@' && startsIdent(s, i + 1)) {
      const name = readName(s, i + 1);
      const lower = name.value.toLowerCase();
      if (DROPPED_AT_RULES.has(lower)) {
        removed.push(`@${lower}`);
        i = skipStatement(s, name.end);
        continue;
      }
      out += s.slice(i, name.end);
      i = name.end;
      continue;
    }
    if (c === '\\' && !validEscape(s, i)) {
      i++; // stray backslash before a newline or the end
      continue;
    }
    if (startsIdent(s, i)) {
      const name = readName(s, i);
      const lower = name.value.toLowerCase();
      const raw = s.slice(i, name.end);
      if (s.charAt(name.end) === '(') {
        if (lower === 'url') {
          const u = readUrl(s, name.end + 1);
          i = u.end;
          const v = u.value?.trim();
          if (v !== undefined && /^data:/i.test(v) && charge(v.length)) out += `url(${cssString(v)})`;
          else if (v !== undefined && !/^data:/i.test(v) && opts.allowRemoteUrls === true)
            out += `url(${cssString(v)})`;
          else {
            removed.push('url()');
            out += 'none';
          }
          continue;
        }
        if (BLOCKED_FUNCTIONS.has(lower)) {
          removed.push(`${lower}()`);
          out += 'none';
          i = skipParens(s, name.end);
          continue;
        }
        out += raw;
        i = name.end;
        continue;
      }
      if (lower === 'root' && opts.rootToScope === true && out.endsWith(':') && !out.endsWith('::')) {
        out += 'scope';
        i = name.end;
        continue;
      }
      if (BLOCKED_PROPERTIES.has(lower) && /^[ \t\n]*:/.test(s.slice(name.end, name.end + 64))) {
        removed.push(lower);
        out += `--m2-blocked-${lower.replace(/^-+/, '')}`; // custom property: inert
        i = name.end;
        continue;
      }
      out += raw;
      i = name.end;
      continue;
    }
    out += c;
    i++;
  }
  for (let k = stack.length - 1; k >= 0; k--) out += closeFor(stack[k] ?? '{');
  return { css: out, removed };
}

/** Sanitise, scope (§5.3) and media-wrap one sheet. */
export function scopedCss(css: string, scope: string, media?: string, quota?: ByteQuota): string {
  const body = sanitizeCss(css, { rootToScope: scope === '', ...(quota ? { quota } : {}) }).css;
  const scoped = `@scope (${scopeSelector(scope)}) {\n${body}\n}`;
  return media === undefined || !MEDIA.test(media) ? scoped : `@media ${media} {\n${scoped}\n}`;
}

// ------------------------------------------------------------------ typography & formatting styles

export type HeadingLevel = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

export interface HeadingStyle {
  fontFamily?: string;
  fontSize?: string;
  fontWeight?: string | number;
  lineHeight?: string | number;
  letterSpacing?: string;
  color?: string;
  marginTop?: string;
  marginBottom?: string;
  textTransform?: string;
  fontVariant?: string;
  borderBottom?: string;
  paddingBottom?: string;
}

export interface TypographyOptions {
  fontFamily?: string;
  headingFontFamily?: string;
  uiFontFamily?: string;
  monoFontFamily?: string;
  fontSize?: string;
  lineHeight?: string | number;
  measure?: string;
  hyphens?: 'none' | 'manual' | 'auto';
  /** Per-level heading styles (`h1` through `h6`). */
  headings?: Partial<Record<HeadingLevel, HeadingStyle>>;
  paragraph?: {
    marginBottom?: string;
    indent?: string;
    textAlign?: string;
  };
  link?: {
    color?: string;
    underlineOffset?: string;
    underlineThickness?: string;
  };
  strong?: {
    fontWeight?: string | number;
    color?: string;
  };
  em?: {
    fontStyle?: string;
    color?: string;
  };
  del?: {
    color?: string;
    decorationColor?: string;
  };
  code?: {
    fontSize?: string;
    background?: string;
    color?: string;
    borderRadius?: string;
  };
  pre?: {
    fontSize?: string;
    lineHeight?: string | number;
    background?: string;
    borderLeft?: string;
    borderRadius?: string;
    padding?: string;
    tabSize?: number;
  };
  blockquote?: {
    borderLeft?: string;
    background?: string;
    color?: string;
    fontStyle?: string;
    padding?: string;
  };
  list?: {
    paddingLeft?: string;
    itemGap?: string;
    markerColor?: string;
  };
  hr?: {
    color?: string;
    margin?: string;
  };
  table?: {
    fontSize?: string;
    borderColor?: string;
    headerBackground?: string;
    stripeBackground?: string;
    cellPadding?: string;
  };
  tabs?: {
    borderColor?: string;
    tabBackground?: string;
    activeColor?: string;
    activeBackground?: string;
    radius?: string;
  };
}

export type TypographyPresetName = 'editorial' | 'technical' | 'compact' | 'academic';

/**
 * Curated typography presets covering all standard Markdown formatting and
 * distinct per-level heading hierarchies.
 */
export const TYPOGRAPHY_PRESETS: Readonly<Record<TypographyPresetName, TypographyOptions>> = {
  editorial: {
    fontFamily: "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif",
    headingFontFamily: "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif",
    fontSize: '1.05rem',
    lineHeight: 1.72,
    measure: '68ch',
    hyphens: 'auto',
    headings: {
      h1: { fontSize: '2.15em', fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.15 },
      h2: {
        fontSize: '1.55em',
        fontWeight: 650,
        letterSpacing: '-0.012em',
        borderBottom: '1px solid var(--md2-rule)',
        paddingBottom: '0.25em',
      },
      h3: { fontSize: '1.25em', fontWeight: 620 },
      h4: { fontSize: '1.06em', fontWeight: 600 },
      h5: { fontSize: '0.94em', fontWeight: 600, fontVariant: 'small-caps', letterSpacing: '0.05em' },
      h6: {
        fontSize: '0.85em',
        fontWeight: 600,
        textTransform: 'uppercase',
        letterSpacing: '0.08em',
        color: 'var(--md2-muted)',
      },
    },
  },
  technical: {
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif",
    headingFontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif",
    fontSize: '0.98rem',
    lineHeight: 1.62,
    measure: '76ch',
    hyphens: 'none',
    headings: {
      h1: {
        fontSize: '2em',
        fontWeight: 700,
        letterSpacing: '-0.025em',
        borderBottom: '2px solid var(--md2-rule)',
        paddingBottom: '0.3em',
      },
      h2: {
        fontSize: '1.45em',
        fontWeight: 650,
        letterSpacing: '-0.015em',
        borderBottom: '1px solid var(--md2-rule)',
        paddingBottom: '0.2em',
      },
      h3: { fontSize: '1.2em', fontWeight: 600 },
      h4: { fontSize: '1.05em', fontWeight: 600 },
      h5: { fontSize: '0.92em', fontWeight: 600, color: 'var(--md2-muted)' },
      h6: {
        fontSize: '0.84em',
        fontWeight: 600,
        textTransform: 'uppercase',
        letterSpacing: '0.06em',
        color: 'var(--md2-muted)',
      },
    },
    blockquote: { fontStyle: 'normal' },
  },
  compact: {
    fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    headingFontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    fontSize: '0.92rem',
    lineHeight: 1.5,
    measure: '82ch',
    hyphens: 'none',
    headings: {
      h1: { fontSize: '1.65em', fontWeight: 700, marginTop: '0.4em', marginBottom: '0.4em' },
      h2: { fontSize: '1.35em', fontWeight: 650, marginTop: '1.2em', marginBottom: '0.35em' },
      h3: { fontSize: '1.15em', fontWeight: 600, marginTop: '1em', marginBottom: '0.3em' },
      h4: { fontSize: '1em', fontWeight: 600, marginTop: '0.9em', marginBottom: '0.25em' },
      h5: { fontSize: '0.9em', fontWeight: 600, marginTop: '0.8em', marginBottom: '0.2em' },
      h6: {
        fontSize: '0.82em',
        fontWeight: 600,
        textTransform: 'uppercase',
        letterSpacing: '0.06em',
        color: 'var(--md2-muted)',
      },
    },
    paragraph: { marginBottom: '0.7em' },
    list: { itemGap: '0.15em' },
    table: { cellPadding: '0.28em 0.55em' },
  },
  academic: {
    fontFamily: "'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', Georgia, serif",
    headingFontFamily: "'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', Georgia, serif",
    fontSize: '1.06rem',
    lineHeight: 1.75,
    measure: '65ch',
    hyphens: 'auto',
    headings: {
      h1: { fontSize: '1.95em', fontWeight: 700, letterSpacing: '-0.01em' },
      h2: { fontSize: '1.45em', fontWeight: 650 },
      h3: { fontSize: '1.2em', fontWeight: 600, fontVariant: 'small-caps', letterSpacing: '0.03em' },
      h4: { fontSize: '1.05em', fontWeight: 600 },
      h5: { fontSize: '0.95em', fontWeight: 600, color: 'var(--md2-muted)' },
      h6: {
        fontSize: '0.88em',
        fontWeight: 600,
        textTransform: 'uppercase',
        letterSpacing: '0.07em',
        color: 'var(--md2-muted)',
      },
    },
    paragraph: { marginBottom: '0.9em', textAlign: 'justify' },
  },
};

/**
 * Enhanced typography & standard Markdown formatting stylesheet.
 * Driven by `--md2-*` custom properties so themes, user stylesheets and
 * document stylesheets can override any heading level (`h1`–`h6`) or
 * formatting element cleanly.
 */
export const TYPOGRAPHY_STYLESHEET = `md2-document {
  font-family: var(--md2-font, Georgia, 'Iowan Old Style', 'Palatino Linotype', serif);
  font-size: var(--md2-font-size, 1rem);
  line-height: var(--md2-line-height, 1.68);
  font-kerning: normal;
  font-variant-ligatures: common-ligatures;
  text-rendering: optimizeLegibility;
  overflow-wrap: break-word;
}

/* Specific header levels h1–h6 */
md2-document :is(h1, h2, h3, h4, h5, h6) {
  font-family: var(--md2-heading-font, var(--md2-font, inherit));
  color: var(--md2-heading-color, inherit);
  line-height: 1.24;
  text-wrap: balance;
  scroll-margin-top: 1.5rem;
}
md2-document h1 {
  font-size: var(--md2-h1-size, 2.1em);
  font-weight: var(--md2-h1-weight, 700);
  line-height: var(--md2-h1-line-height, 1.15);
  letter-spacing: var(--md2-h1-letter-spacing, -0.02em);
  color: var(--md2-h1-color, var(--md2-heading-color, inherit));
  margin: var(--md2-h1-margin-top, 0.35em) 0 var(--md2-h1-margin-bottom, 0.55em);
  padding-bottom: var(--md2-h1-padding-bottom, 0);
  border-bottom: var(--md2-h1-border-bottom, none);
}
md2-document h2 {
  font-size: var(--md2-h2-size, 1.55em);
  font-weight: var(--md2-h2-weight, 650);
  line-height: var(--md2-h2-line-height, 1.22);
  letter-spacing: var(--md2-h2-letter-spacing, -0.012em);
  color: var(--md2-h2-color, var(--md2-heading-color, inherit));
  margin: var(--md2-h2-margin-top, 1.65em) 0 var(--md2-h2-margin-bottom, 0.5em);
  padding-bottom: var(--md2-h2-padding-bottom, 0.22em);
  border-bottom: var(--md2-h2-border-bottom, 1px solid var(--md2-rule, currentColor));
}
md2-document h3 {
  font-size: var(--md2-h3-size, 1.25em);
  font-weight: var(--md2-h3-weight, 620);
  line-height: var(--md2-h3-line-height, 1.28);
  letter-spacing: var(--md2-h3-letter-spacing, -0.005em);
  color: var(--md2-h3-color, var(--md2-heading-color, inherit));
  margin: var(--md2-h3-margin-top, 1.45em) 0 var(--md2-h3-margin-bottom, 0.42em);
}
md2-document h4 {
  font-size: var(--md2-h4-size, 1.06em);
  font-weight: var(--md2-h4-weight, 600);
  line-height: var(--md2-h4-line-height, 1.32);
  letter-spacing: var(--md2-h4-letter-spacing, 0.005em);
  color: var(--md2-h4-color, var(--md2-heading-color, inherit));
  margin: var(--md2-h4-margin-top, 1.25em) 0 var(--md2-h4-margin-bottom, 0.35em);
}
md2-document h5 {
  font-size: var(--md2-h5-size, 0.94em);
  font-weight: var(--md2-h5-weight, 600);
  line-height: var(--md2-h5-line-height, 1.35);
  font-variant: var(--md2-h5-variant, small-caps);
  letter-spacing: var(--md2-h5-letter-spacing, 0.05em);
  color: var(--md2-h5-color, var(--md2-heading-color, inherit));
  margin: var(--md2-h5-margin-top, 1.15em) 0 var(--md2-h5-margin-bottom, 0.3em);
}
md2-document h6 {
  font-size: var(--md2-h6-size, 0.84em);
  font-weight: var(--md2-h6-weight, 600);
  line-height: var(--md2-h6-line-height, 1.38);
  text-transform: var(--md2-h6-transform, uppercase);
  letter-spacing: var(--md2-h6-letter-spacing, 0.08em);
  color: var(--md2-h6-color, var(--md2-muted, inherit));
  margin: var(--md2-h6-margin-top, 1.1em) 0 var(--md2-h6-margin-bottom, 0.28em);
}
md2-document :is(h1, h2, h3, h4, h5) + :is(h2, h3, h4, h5, h6) { margin-top: 0.65em; }
md2-section[level='1'] + md2-section[level='1'] { margin-top: 2.2em; }
md2-section[level='2'] + md2-section[level='2'] { margin-top: 1.6em; }

/* Paragraphs and inline formatting */
md2-document p {
  margin: 0 0 var(--md2-p-margin-bottom, 1em);
  text-wrap: pretty;
}
md2-document strong {
  font-weight: var(--md2-strong-weight, 650);
  color: var(--md2-strong-color, inherit);
}
md2-document em {
  font-style: var(--md2-em-style, italic);
  color: var(--md2-em-color, inherit);
}
md2-document del {
  color: var(--md2-del-color, var(--md2-muted, inherit));
  text-decoration-thickness: 1px;
  text-decoration-color: var(--md2-del-decoration, currentColor);
}
md2-document a {
  color: var(--md2-link, #0f6b5f);
  text-decoration-thickness: var(--md2-link-thickness, 1px);
  text-underline-offset: var(--md2-link-offset, 0.18em);
  text-decoration-color: color-mix(in srgb, currentColor 45%, transparent);
}
md2-document a:hover { text-decoration-color: currentColor; }

/* Inline code and code blocks */
md2-document code {
  font-family: var(--md2-mono, ui-monospace, 'SF Mono', Menlo, Consolas, monospace);
  font-size: var(--md2-code-size, 0.87em);
}
md2-document :not(pre) > code {
  background: var(--md2-code, #f3eee4);
  color: var(--md2-code-color, inherit);
  padding: 0.12em 0.38em;
  border-radius: var(--md2-code-radius, 4px);
  border: 1px solid color-mix(in srgb, var(--md2-rule, currentColor) 55%, transparent);
}
md2-document pre {
  font-family: var(--md2-mono, ui-monospace, 'SF Mono', Menlo, Consolas, monospace);
  font-size: var(--md2-pre-size, 0.85rem);
  line-height: var(--md2-pre-line-height, 1.58);
  background: var(--md2-pre-bg, var(--md2-code, #f3eee4));
  padding: var(--md2-pre-padding, 0.85em 1.05em);
  margin: 0 0 1.15em;
  border-radius: var(--md2-pre-radius, 8px);
  border-left: var(--md2-pre-border-left, 3px solid var(--md2-accent, #b0802a));
  overflow-x: auto;
  tab-size: var(--md2-pre-tab-size, 2);
  hyphens: none;
}
md2-document pre > code {
  background: none;
  border: 0;
  padding: 0;
  font-size: inherit;
}

/* Block quotes */
md2-document blockquote {
  margin: 1.15em 0;
  padding: var(--md2-quote-padding, 0.45em 1.1em);
  border-left: var(--md2-quote-border, 3px solid var(--md2-accent, #b0802a));
  background: var(--md2-quote-bg, color-mix(in srgb, var(--md2-card, transparent) 55%, transparent));
  border-radius: 0 6px 6px 0;
  color: var(--md2-quote-color, var(--md2-muted, inherit));
  font-style: var(--md2-quote-style, italic);
}
md2-document blockquote > :last-child { margin-bottom: 0; }
md2-document blockquote blockquote { margin-top: 0.7em; margin-bottom: 0.4em; }

/* Lists (unordered, ordered, nested, tight & loose) */
md2-document :is(ul, ol) {
  padding-left: var(--md2-list-indent, 1.5em);
  margin: 0 0 1em;
}
md2-document ul { list-style-type: disc; }
md2-document ul ul { list-style-type: circle; margin-top: 0.25em; margin-bottom: 0.25em; }
md2-document ul ul ul { list-style-type: square; }
md2-document ol { list-style-type: decimal; }
md2-document ol ol { list-style-type: lower-alpha; margin-top: 0.25em; margin-bottom: 0.25em; }
md2-document ol ol ol { list-style-type: lower-roman; }
md2-document li + li { margin-top: var(--md2-list-gap, 0.25em); }
md2-document li > p { margin-bottom: 0.5em; }
md2-document li > p:last-child { margin-bottom: 0; }
md2-document li::marker { color: var(--md2-list-marker, var(--md2-accent, currentColor)); }

/* Thematic breaks */
md2-document hr {
  border: 0;
  border-top: 1px solid var(--md2-hr-color, var(--md2-rule, currentColor));
  margin: var(--md2-hr-margin, 2em 0);
}

/* Tables (GFM) */
md2-document table {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  border-collapse: collapse;
  margin: 0 0 1.15em;
  font: var(--md2-table-size, 0.92em)/1.48 var(--md2-ui, system-ui, sans-serif);
  font-variant-numeric: tabular-nums;
  hyphens: none;
}
md2-document :is(th, td) {
  border: 1px solid var(--md2-table-border, var(--md2-rule, currentColor));
  padding: var(--md2-table-padding, 0.4em 0.75em);
  vertical-align: top;
}
md2-document th {
  background: var(--md2-table-head-bg, var(--md2-card, transparent));
  font-weight: 600;
}
md2-document th:not([align]) { text-align: left; }
md2-document :is(th, td)[align='left'] { text-align: left; }
md2-document :is(th, td)[align='center'] { text-align: center; }
md2-document :is(th, td)[align='right'] { text-align: right; }
md2-document tbody tr:nth-child(even) {
  background: var(--md2-table-stripe, color-mix(in srgb, var(--md2-card, transparent) 55%, transparent));
}

/* Tabbed elements */
md2-tabs {
  margin: 1.25em 0;
  border: 1px solid var(--md2-tabs-border, var(--md2-rule, #e0d7c7));
  border-radius: var(--md2-tabs-radius, 10px);
  background: var(--md2-bg, transparent);
  overflow: hidden;
}
md2-tablist {
  display: flex;
  flex-wrap: wrap;
  gap: 0.15rem;
  padding: 0.35rem 0.45rem 0;
  background: var(--md2-tabs-bar-bg, var(--md2-card, #faf6ee));
  border-bottom: 1px solid var(--md2-tabs-border, var(--md2-rule, #e0d7c7));
}
md2-tablist .m2-tab {
  appearance: none;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--md2-muted, #6c6575);
  font: 600 0.82rem/1.3 var(--md2-ui, system-ui, sans-serif);
  padding: 0.5rem 0.85rem 0.48rem;
  margin-bottom: -1px;
  border-radius: 6px 6px 0 0;
  cursor: pointer;
  transition: color 0.15s ease, background 0.15s ease, border-color 0.15s ease;
}
md2-tablist .m2-tab:hover {
  color: var(--md2-ink, inherit);
  background: color-mix(in srgb, var(--md2-bg, #fff) 55%, transparent);
}
md2-tablist .m2-tab[aria-selected='true'] {
  color: var(--md2-tabs-active-color, var(--md2-ink, inherit));
  background: var(--md2-tabs-active-bg, var(--md2-bg, transparent));
  border-bottom-color: var(--md2-accent, #b0802a);
}
md2-tablist .m2-tab:focus-visible {
  outline: 2px solid var(--md2-accent, #b0802a);
  outline-offset: -2px;
}
md2-tablist .m2-tab[data-state='locked']::before { content: '🔒 '; }
md2-tablist .m2-tab[data-state='failed']::before { content: '⚠️ '; }
md2-tabpanel {
  padding: 1rem 1.15rem;
}
md2-tabpanel:focus-visible {
  outline: 2px solid var(--md2-accent, #b0802a);
  outline-offset: -2px;
}
md2-tabpanel > md2-resource {
  margin: 0;
  border: 0;
  padding: 0;
  background: transparent;
}
md2-tabpanel > md2-resource::before { content: none; }
md2-tabpanel > md2-section[data-m2-tab-heading] > :is(h1, h2, h3, h4, h5, h6):first-child {
  display: none;
}
md2-tabpanel > :first-child,
md2-tabpanel > md2-section[data-m2-tab-heading] > :nth-child(2) {
  margin-top: 0;
}
md2-tabpanel > :last-child,
md2-tabpanel > md2-section > :last-child {
  margin-bottom: 0;
}
@media print {
  md2-tablist { display: none; }
  md2-tabpanel { padding: 0.5rem 0; border-top: 1px solid var(--md2-rule, #ccc); }
  md2-tabpanel > md2-section[data-m2-tab-heading] > :is(h1, h2, h3, h4, h5, h6):first-child {
    display: block;
  }
}`;

function safeCssValue(v: string | number): string {
  return String(v)
    .replace(/[{};<>\\\r\n]/g, '')
    .trim();
}

function decl(prop: string, value: string | number | undefined): string {
  if (value === undefined) return '';
  const clean = safeCssValue(value);
  return clean === '' ? '' : `  ${prop}: ${clean};\n`;
}

function rule(selector: string, body: string): string {
  return body === '' ? '' : `${selector} {\n${body}}\n`;
}

const HEADING_LEVELS: readonly HeadingLevel[] = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

/**
 * Generate a CSS stylesheet from a `TypographyOptions` object or preset name.
 * Manages base typography, specific header levels (`h1`–`h6`), and all
 * standard Markdown formatting elements plus tabbed elements.
 */
export function typographyCss(options?: TypographyOptions | TypographyPresetName): string {
  if (options === undefined) return TYPOGRAPHY_STYLESHEET;
  const o: TypographyOptions = typeof options === 'string' ? TYPOGRAPHY_PRESETS[options] : options;
  const out: string[] = [];

  const rootBody =
    decl('--md2-font', o.fontFamily) +
    decl('--md2-heading-font', o.headingFontFamily) +
    decl('--md2-ui', o.uiFontFamily) +
    decl('--md2-mono', o.monoFontFamily) +
    decl('--md2-font-size', o.fontSize) +
    decl('--md2-line-height', o.lineHeight) +
    decl('max-width', o.measure) +
    decl('hyphens', o.hyphens);
  out.push(rule('md2-document', rootBody));

  if (o.headings) {
    for (const level of HEADING_LEVELS) {
      const h = o.headings[level];
      if (!h) continue;
      const body =
        decl('font-family', h.fontFamily) +
        decl('font-size', h.fontSize) +
        decl('font-weight', h.fontWeight) +
        decl('line-height', h.lineHeight) +
        decl('letter-spacing', h.letterSpacing) +
        decl('color', h.color) +
        decl('margin-top', h.marginTop) +
        decl('margin-bottom', h.marginBottom) +
        decl('text-transform', h.textTransform) +
        decl('font-variant', h.fontVariant) +
        decl('border-bottom', h.borderBottom) +
        decl('padding-bottom', h.paddingBottom);
      out.push(rule(`md2-document ${level}`, body));
    }
  }

  if (o.paragraph) {
    out.push(
      rule(
        'md2-document p',
        decl('margin-bottom', o.paragraph.marginBottom) +
          decl('text-indent', o.paragraph.indent) +
          decl('text-align', o.paragraph.textAlign),
      ),
    );
  }
  if (o.link) {
    out.push(
      rule(
        'md2-document a',
        decl('color', o.link.color) +
          decl('text-underline-offset', o.link.underlineOffset) +
          decl('text-decoration-thickness', o.link.underlineThickness),
      ),
    );
  }
  if (o.strong) {
    out.push(rule('md2-document strong', decl('font-weight', o.strong.fontWeight) + decl('color', o.strong.color)));
  }
  if (o.em) {
    out.push(rule('md2-document em', decl('font-style', o.em.fontStyle) + decl('color', o.em.color)));
  }
  if (o.del) {
    out.push(
      rule('md2-document del', decl('color', o.del.color) + decl('text-decoration-color', o.del.decorationColor)),
    );
  }
  if (o.code) {
    out.push(
      rule(
        'md2-document :not(pre) > code',
        decl('font-size', o.code.fontSize) +
          decl('background', o.code.background) +
          decl('color', o.code.color) +
          decl('border-radius', o.code.borderRadius),
      ),
    );
  }
  if (o.pre) {
    out.push(
      rule(
        'md2-document pre',
        decl('font-size', o.pre.fontSize) +
          decl('line-height', o.pre.lineHeight) +
          decl('background', o.pre.background) +
          decl('border-left', o.pre.borderLeft) +
          decl('border-radius', o.pre.borderRadius) +
          decl('padding', o.pre.padding) +
          decl('tab-size', o.pre.tabSize),
      ),
    );
  }
  if (o.blockquote) {
    out.push(
      rule(
        'md2-document blockquote',
        decl('border-left', o.blockquote.borderLeft) +
          decl('background', o.blockquote.background) +
          decl('color', o.blockquote.color) +
          decl('font-style', o.blockquote.fontStyle) +
          decl('padding', o.blockquote.padding),
      ),
    );
  }
  if (o.list) {
    out.push(rule('md2-document :is(ul, ol)', decl('padding-left', o.list.paddingLeft)));
    out.push(rule('md2-document li + li', decl('margin-top', o.list.itemGap)));
    out.push(rule('md2-document li::marker', decl('color', o.list.markerColor)));
  }
  if (o.hr) {
    out.push(rule('md2-document hr', decl('border-top-color', o.hr.color) + decl('margin', o.hr.margin)));
  }
  if (o.table) {
    out.push(rule('md2-document table', decl('font-size', o.table.fontSize)));
    out.push(
      rule(
        'md2-document :is(th, td)',
        decl('border-color', o.table.borderColor) + decl('padding', o.table.cellPadding),
      ),
    );
    out.push(rule('md2-document th', decl('background', o.table.headerBackground)));
    out.push(rule('md2-document tbody tr:nth-child(even)', decl('background', o.table.stripeBackground)));
  }
  if (o.tabs) {
    out.push(
      rule(
        'md2-tabs',
        decl('--md2-tabs-border', o.tabs.borderColor) +
          decl('--md2-tabs-bar-bg', o.tabs.tabBackground) +
          decl('--md2-tabs-active-color', o.tabs.activeColor) +
          decl('--md2-tabs-active-bg', o.tabs.activeBackground) +
          decl('--md2-tabs-radius', o.tabs.radius),
      ),
    );
  }

  return out.filter((r) => r !== '').join('\n');
}

export interface CascadeOptions {
  /** Applied document stylesheets, in document order. Empty when document styles are disabled. */
  author?: readonly DocStylesheet[];
  /** Global user stylesheets, in user-chosen order (§6.2). */
  user?: readonly string[];
  /** Optional enhanced typography stylesheet (`true`, a preset name, or custom `TypographyOptions`). */
  typography?: boolean | TypographyPresetName | TypographyOptions;
  /** Remaining decoded-size quota for `data:` URLs in author sheets. */
  quota?: ByteQuota;
}

/** Full cascade: UA, user and author origins as ordered layers (§6.1). */
export function composeCascade(o: CascadeOptions = {}): string {
  const author = (o.author ?? []).map((s) => scopedCss(s.css ?? '', s.scope, s.media, o.quota));
  const userCssList: string[] = [];
  if (o.typography !== undefined && o.typography !== false && o.typography !== true) {
    const custom = typographyCss(o.typography);
    if (custom !== '') userCssList.push(custom);
  }
  if (o.user) userCssList.push(...o.user);
  const user = userCssList.map((css) => scopedCss(css, ''));
  const uaExtra = o.typography !== undefined && o.typography !== false ? `\n${TYPOGRAPHY_STYLESHEET}` : '';
  return [
    '@layer m2-ua, m2-user, m2-author;',
    `@layer m2-ua {\n${UA_STYLESHEET}${uaExtra}\n}`,
    `@layer m2-user {\n${user.join('\n')}\n}`,
    `@layer m2-author {\n${author.join('\n')}\n}`,
  ].join('\n');
}
