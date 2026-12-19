import { escapeHtml } from './html.js';

/**
 * Safe prose renderer: a DOM-free subset of CommonMark (spec-issues #17).
 *
 * Blocks: ATX/setext headings, thematic breaks, fenced and indented code,
 * block quotes (with lazy continuation), bullet and ordered lists, GFM tables.
 * Inlines: emphasis/strong (CommonMark delimiter algorithm), GFM
 * strikethrough (`~~`), code spans, backslash escapes, entities, inline
 * links, autolinks, images, hard breaks.
 *
 * Security properties:
 * - Raw HTML is never passed through; everything is escaped.
 * - Links are limited to http:, https:, mailto: and relative references.
 * - Prose images are rendered as links and are never fetched: rendering a
 *   document never grants network access (§5.5, §11).
 * - Nesting, delimiter counts and link-tail scans are bounded, so hostile
 *   input cannot trigger deep recursion or quadratic work.
 *
 * Not supported (rendered as text): reference links, HTML blocks.
 *
 * Rendering itself is synchronous. The async entry points only await the
 * fenced-code presentation hook, before rendering, in document order.
 */

/**
 * Optional resolver for prose images `![alt](dest)`.
 * Returning a safe URL renders `<img class="m2-image" ...>`; returning `null`
 * keeps the fail-closed link fallback (`<a class="m2-prose-image">`).
 */
export type ImageResolver = (dest: string) => string | null;

export interface MarkdownOptions {
  /** Render a fenced code block. Defaults to escaped `<pre><code>`. */
  fence?: (info: string, body: string) => Promise<string>;
  /** Render a TeX math expression (`$...$` inline or `$$...$$` display). Defaults to escaped `<code>`. */
  math?: (tex: string, display: boolean) => Promise<string>;
  /** Optional resolver for prose images. Omitted = fail-closed links (never fetched). */
  resolveImage?: ImageResolver;
}

export interface MarkdownSyncOptions {
  /** Render a fenced code block synchronously. Defaults to escaped `<pre><code>`. */
  fence?: (info: string, body: string) => string;
  /** Render a TeX math expression synchronously. Defaults to escaped `<code>`. */
  math?: (tex: string, display: boolean) => string;
  /** Optional resolver for prose images. Omitted = fail-closed links (never fetched). */
  resolveImage?: ImageResolver;
}

const MAX_NESTING = 32;
const MAX_DELIMITERS = 2000;
const MAX_LINK_PARENS = 32;
const MAX_COLUMNS = 128;
const SCAN_LIMIT = 4096;
const REL = 'noopener noreferrer nofollow';

type Block = (
  | { t: 'p'; text: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'hr' }
  | { t: 'code'; info: string; body: string; fenced: boolean }
  | { t: 'math'; body: string }
  | { t: 'quote'; children: Block[] }
  | { t: 'list'; ordered: boolean; start: number; tight: boolean; items: Block[][] }
  | { t: 'table'; align: Align[]; head: string[]; rows: string[][] }
) & {
  /** 0-based index of the block's first line in the lines given to the parser. */
  line?: number;
};

type Align = '' | 'left' | 'center' | 'right';

const BLANK = /^[ \t]*$/;
const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const MATH_BLOCK_OPEN = /^ {0,3}\$\$[ \t]*$/;
const MATH_BLOCK_SINGLE = /^ {0,3}\$\$(.+)\$\$[ \t]*$/;
const ATX = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-+*]|\d{1,9}[.)])(?:( +)(.*))?$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** Expand tabs in leading whitespace to 4-column tab stops. */
function expandTabs(line: string): string {
  const lead = /^[ \t]*/.exec(line)?.[0] ?? '';
  if (!lead.includes('\t')) return line;
  let out = '';
  for (const ch of lead) out += ch === '\t' ? ' '.repeat(4 - (out.length % 4)) : ' ';
  return out + line.slice(lead.length);
}

function leadingSpaces(line: string): number {
  return /^ */.exec(line)?.[0].length ?? 0;
}

function stripSpaces(line: string, n: number): string {
  return line.slice(Math.min(n, leadingSpaces(line)));
}

interface FenceStart {
  indent: number;
  run: string;
  info: string;
}

function fenceStart(line: string): FenceStart | null {
  const m = FENCE_OPEN.exec(line);
  if (!m) return null;
  const run = m[2] ?? '';
  const info = (m[3] ?? '').trim();
  if (run.startsWith('`') && info.includes('`')) return null;
  return { indent: (m[1] ?? '').length, run, info };
}

function isFenceClose(line: string, run: string): boolean {
  const close = CLOSING_FENCE.exec(line)?.[1];
  return close !== undefined && close.startsWith(run.charAt(0)) && close.length >= run.length;
}

function singleLineMathBlock(line: string): string | null {
  const m = MATH_BLOCK_SINGLE.exec(line);
  if (!m) return null;
  const body = (m[1] ?? '').trim();
  if (body === '' || body.includes('$$')) return null;
  return body;
}

interface ItemStart {
  ordered: boolean;
  /** Bullet character, or the delimiter (`.` / `)`) of an ordered item. */
  bullet: string;
  start: number;
  col: number;
  content: string;
}

function itemStart(line: string): ItemStart | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  const indent = (m[1] ?? '').length;
  const marker = m[2] ?? '';
  let pad = (m[3] ?? '').length;
  let content = m[4] ?? '';
  if (content === '') pad = 1;
  else if (pad > 4) {
    // Content starts with indented code: only one space belongs to the marker.
    content = ' '.repeat(pad - 1) + content;
    pad = 1;
  }
  const ordered = /\d/.test(marker.charAt(0));
  return {
    ordered,
    bullet: ordered ? marker.slice(-1) : marker,
    start: ordered ? Number.parseInt(marker, 10) : 1,
    col: indent + marker.length + pad,
    content,
  };
}

function interruptsParagraph(line: string): boolean {
  if (fenceStart(line) !== null || MATH_BLOCK_OPEN.test(line) || ATX.test(line) || HR.test(line) || QUOTE.test(line)) {
    return true;
  }
  const it = itemStart(line);
  return it !== null && it.content.trim() !== '' && (!it.ordered || it.start === 1);
}
/** Split a GFM table row into cells. `\|` is a literal pipe, even inside code spans. */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let k = 0; k < s.length; k++) {
    const c = s.charAt(k);
    if (c === '\\' && s.charAt(k + 1) === '|') {
      cur += '|';
      k++;
      continue;
    }
    if (c === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}
function alignOf(cell: string): Align {
  const l = cell.startsWith(':');
  const r = cell.endsWith(':');
  return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
}
/** A table starts with a header row followed by a delimiter row with the same number of cells. */
function tableStart(header: string, delim: string): { head: string[]; align: Align[] } | null {
  if (!header.includes('|') || !delim.includes('|') || leadingSpaces(header) >= 4) return null;
  if (!TABLE_DELIM.test(delim)) return null;
  const head = splitRow(header);
  const align = splitRow(delim).map(alignOf);
  if (head.length !== align.length || head.length > MAX_COLUMNS) return null;
  return { head, align };
}
function fitRow(cells: readonly string[], n: number): string[] {
  const out = cells.slice(0, n);
  while (out.length < n) out.push('');
  return out;
}

function nested(lines: readonly string[], depth: number): Block[] {
  if (depth >= MAX_NESTING) return [{ t: 'p', text: lines.join('\n').trim() }];
  return parseBlocks(lines, depth + 1);
}

/** Does an item contain a blank line between two of its direct child blocks? */
function hasLooseGap(item: readonly string[]): boolean {
  let fence: string | null = null;
  let sawBlank = false;
  let sawContent = false;
  for (const l of item) {
    if (fence !== null) {
      if (isFenceClose(l, fence)) fence = null;
      continue;
    }
    if (BLANK.test(l)) {
      if (sawContent) sawBlank = true;
      continue;
    }
    if (sawBlank && leadingSpaces(l) === 0) return true;
    sawBlank = false;
    sawContent = true;
    const f = fenceStart(l);
    if (f) fence = f.run;
  }
  return false;
}

function parseList(
  lines: readonly string[],
  start: number,
  first: ItemStart,
  depth: number,
): { block: Block; next: number } {
  const items: string[][] = [];
  let cur: string[] = [first.content];
  let col = first.col;
  let blank = false;
  let loose = false;
  let i = start + 1;
  while (i < lines.length) {
    const l = lines[i] ?? '';
    if (BLANK.test(l)) {
      cur.push('');
      blank = true;
      i++;
      continue;
    }
    if (leadingSpaces(l) >= col) {
      cur.push(l.slice(col));
      blank = false;
      i++;
      continue;
    }
    const it = HR.test(l) ? null : itemStart(l);
    if (it?.ordered === first.ordered && it.bullet === first.bullet) {
      if (blank) loose = true;
      items.push(cur);
      cur = [it.content];
      col = it.col;
      blank = false;
      i++;
      continue;
    }
    const prev = cur.at(-1);
    if (!blank && prev !== undefined && !BLANK.test(prev) && !interruptsParagraph(l)) {
      cur.push(l); // lazy paragraph continuation
      i++;
      continue;
    }
    break;
  }
  items.push(cur);
  const trimmed = items.map((it) => {
    const c = [...it];
    while (c.length > 0 && BLANK.test(c.at(-1) ?? '')) c.pop();
    return c;
  });
  const tight = !loose && !trimmed.some(hasLooseGap);
  return {
    block: {
      t: 'list',
      ordered: first.ordered,
      start: first.start,
      tight,
      items: trimmed.map((it) => nested(it, depth)),
    },
    next: i,
  };
}

function parseBlocks(lines: readonly string[], depth: number): Block[] {
  const out: Block[] = [];
  const line = (k: number): string => lines[k] ?? '';
  let i = 0;
  while (i < lines.length) {
    const l = line(i);
    if (BLANK.test(l)) {
      i++;
      continue;
    }
    const start = i;

    const fence = fenceStart(l);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !isFenceClose(line(i), fence.run)) {
        body.push(stripSpaces(line(i), fence.indent));
        i++;
      }
      i++; // closing fence, or past the end
      out.push({ t: 'code', info: fence.info, body: body.join('\n'), fenced: true, line: start });
      continue;
    }

    if (MATH_BLOCK_OPEN.test(l)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !MATH_BLOCK_OPEN.test(line(i))) {
        body.push(line(i));
        i++;
      }
      i++; // closing `$$`, or past the end
      out.push({ t: 'math', body: body.join('\n'), line: start });
      continue;
    }

    const singleMath = singleLineMathBlock(l);
    if (singleMath !== null) {
      out.push({ t: 'math', body: singleMath, line: start });
      i++;
      continue;
    }

    if (leadingSpaces(l) >= 4) {
      const body: string[] = [];
      while (i < lines.length && (leadingSpaces(line(i)) >= 4 || BLANK.test(line(i)))) {
        body.push(stripSpaces(line(i), 4));
        i++;
      }
      while (body.length > 0 && BLANK.test(body.at(-1) ?? '')) body.pop();
      out.push({ t: 'code', info: '', body: body.join('\n'), fenced: false, line: start });
      continue;
    }

    const atx = ATX.exec(l);
    if (atx) {
      const text = (atx[2] ?? '').replace(/(?:^|[ \t]+)#+[ \t]*$/, '').trim();
      out.push({ t: 'h', level: (atx[1] ?? '#').length, text, line: start });
      i++;
      continue;
    }

    if (HR.test(l)) {
      out.push({ t: 'hr', line: start });
      i++;
      continue;
    }

    if (QUOTE.test(l)) {
      const inner: string[] = [];
      while (i < lines.length) {
        const q = line(i);
        if (QUOTE.test(q)) {
          inner.push(q.replace(QUOTE, ''));
          i++;
          continue;
        }
        const prev = inner.at(-1);
        if (prev !== undefined && !BLANK.test(prev) && !BLANK.test(q) && !interruptsParagraph(q)) {
          inner.push(q); // lazy continuation
          i++;
          continue;
        }
        break;
      }
      out.push({ t: 'quote', children: nested(inner, depth), line: start });
      continue;
    }

    const first = itemStart(l);
    if (first) {
      const r = parseList(lines, i, first, depth);
      out.push({ ...r.block, line: start });
      i = r.next;
      continue;
    }
    const table = tableStart(l, line(i + 1));
    if (table) {
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const r = line(i);
        if (BLANK.test(r) || interruptsParagraph(r)) break;
        rows.push(fitRow(splitRow(r), table.head.length));
        i++;
      }
      out.push({ t: 'table', align: table.align, head: table.head, rows, line: start });
      continue;
    }

    const para: string[] = [l.replace(/^[ \t]+/, '')];
    let heading: number | null = null;
    i++;
    while (i < lines.length) {
      const n = line(i);
      if (BLANK.test(n)) break;
      const st = SETEXT.exec(n);
      if (st) {
        heading = (st[1] ?? '=').startsWith('=') ? 1 : 2;
        i++;
        break;
      }
      if (tableStart(n, line(i + 1)) !== null) break;
      if (interruptsParagraph(n)) break;
      para.push(n.replace(/^[ \t]+/, ''));
      i++;
    }
    const text = para.join('\n').replace(/[ \t]+$/, '');
    out.push(heading === null ? { t: 'p', text, line: start } : { t: 'h', level: heading, text, line: start });
  }
  return out;
}

// ------------------------------------------------------------------ inlines

interface DelimTok {
  k: 'delim';
  ch: '*' | '_' | '~';
  n: number;
  orig: number;
  open: boolean;
  close: boolean;
}
type Tok = { k: 'text'; s: string } | { k: 'html'; s: string } | DelimTok;

const ESCAPABLE = /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/;
const UNESCAPE = /\\([\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e])/g;
const SPECIAL = /[\\`<&!\x5b*_~$\n]/g;
const AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/y;
const EMAIL =
  /<([A-Za-z0-9.!#$%&'*+\x2f=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/y;
const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));/y;
const WS = /\s/;
const PUNCT = /[\p{P}\p{S}]/u;

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00a0'],
  ['copy', '©'],
  ['reg', '®'],
  ['hellip', '…'],
  ['mdash', '—'],
  ['ndash', '–'],
]);

const SAFE_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto']);

/**
 * Link target filter. Returns null for anything that could run script or
 * reach a non-web scheme. Relative references and fragments are allowed.
 */
export function safeHref(url: string): string | null {
  const u = url.trim();
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(u)) return null;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(u)?.[1];
  if (scheme !== undefined && !SAFE_SCHEMES.has(scheme.toLowerCase())) return null;
  return u.replace(/ /g, '%20');
}

function unescapeMd(s: string): string {
  return s.replace(UNESCAPE, '$1');
}

function runLength(src: string, i: number, ch: string): number {
  let k = i;
  while (src.charAt(k) === ch) k++;
  return k - i;
}

function classify(c: string): 'ws' | 'punct' | 'other' {
  if (c === '' || WS.test(c)) return 'ws';
  return PUNCT.test(c) ? 'punct' : 'other';
}

function decodeEntity(m: RegExpExecArray): string | null {
  const [, dec, hex, name] = m;
  if (name !== undefined) return NAMED_ENTITIES.get(name) ?? null;
  const cp = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex ?? '', 16);
  if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '\ufffd';
  return String.fromCodePoint(cp);
}

/** Index of maximal backtick runs; lookups must use increasing `from`. */
function backtickIndex(src: string): (len: number, from: number) => number {
  const groups = new Map<number, number[]>();
  for (let k = 0; k < src.length;) {
    if (src.charAt(k) !== '`') {
      k++;
      continue;
    }
    const n = runLength(src, k, '`');
    const g = groups.get(n);
    if (g) g.push(k);
    else groups.set(n, [k]);
    k += n;
  }
  const ptr = new Map<number, number>();
  return (len, from) => {
    const g = groups.get(len);
    if (!g) return -1;
    let p = ptr.get(len) ?? 0;
    while (p < g.length && (g[p] ?? Infinity) < from) p++;
    ptr.set(len, p);
    return g[p] ?? -1;
  };
}

function matchBrackets(src: string): Map<number, number> {
  const out = new Map<number, number>();
  const stack: number[] = [];
  for (let k = 0; k < src.length; k++) {
    const c = src.charAt(k);
    if (c === '\\') {
      k++;
      continue;
    }
    if (c === '[') stack.push(k);
    else if (c === ']') {
      const o = stack.pop();
      if (o !== undefined) out.set(o, k);
    }
  }
  return out;
}

function skipWs(src: string, from: number): number {
  let q = from;
  while (q < src.length && ' \t\n'.includes(src.charAt(q))) q++;
  return q;
}

interface LinkTail {
  dest: string;
  title: string | undefined;
  end: number;
}

/** Parse `(dest "title")` starting at the `(` at position `p`. */
function parseLinkTail(src: string, p: number): LinkTail | null {
  let q = skipWs(src, p + 1);
  let dest: string;
  if (src.charAt(q) === '<') {
    const limit = Math.min(src.length, q + 1 + SCAN_LIMIT);
    let e = q + 1;
    while (e < limit && src.charAt(e) !== '>') {
      const ch = src.charAt(e);
      if (ch === '\n' || ch === '<') return null;
      e += ch === '\\' ? 2 : 1;
    }
    if (e >= limit) return null;
    dest = src.slice(q + 1, e);
    q = e + 1;
  } else {
    const st = q;
    let depth = 0;
    while (q < src.length) {
      const c = src.charAt(q);
      if (c === '\\' && q + 1 < src.length) {
        q += 2;
        continue;
      }
      if (WS.test(c)) break;
      if (c === '(') {
        depth++;
        if (depth > MAX_LINK_PARENS) return null;
      } else if (c === ')') {
        if (depth === 0) break;
        depth--;
      }
      q++;
    }
    if (depth !== 0) return null;
    dest = src.slice(st, q);
  }
  const afterDest = q;
  q = skipWs(src, q);
  let title: string | undefined;
  const t = src.charAt(q);
  if (q > afterDest && (t === '"' || t === "'" || t === '(')) {
    const closeCh = t === '(' ? ')' : t;
    const limit = Math.min(src.length, q + 1 + SCAN_LIMIT);
    let e = q + 1;
    while (e < limit && src.charAt(e) !== closeCh) e += src.charAt(e) === '\\' ? 2 : 1;
    if (e >= limit) return null;
    title = unescapeMd(src.slice(q + 1, e));
    q = skipWs(src, e + 1);
  }
  if (src.charAt(q) !== ')') return null;
  return { dest: unescapeMd(dest), title, end: q + 1 };
}

function titleAttr(title: string | undefined): string {
  return title === undefined ? '' : ` title="${escapeHtml(title)}"`;
}

interface MathSpan {
  tex: string;
  display: boolean;
  end: number;
}

/**
 * Parse inline `$...$` or `$$...$$` math starting at `$` index `i`.
 * Single-dollar spans follow Pandoc/GFM rules to avoid matching currency
 * (`$5 and $10`): no whitespace immediately inside the delimiters, no digit
 * immediately after the closing `$`, and no unescaped `$` inside.
 */
function parseInlineMath(src: string, i: number): MathSpan | null {
  if (src.charAt(i + 1) === '$') {
    const start = i + 2;
    const limit = Math.min(src.length, start + SCAN_LIMIT);
    let j = start;
    while (j < limit) {
      const ch = src.charAt(j);
      if (ch === '\\' && j + 1 < limit) {
        j += 2;
        continue;
      }
      if (ch === '$' && src.charAt(j + 1) === '$') {
        const tex = src.slice(start, j).trim();
        if (tex === '') return null;
        return { tex, display: true, end: j + 2 };
      }
      j++;
    }
    return null;
  }

  const first = src.charAt(i + 1);
  if (first === '' || WS.test(first)) return null;
  const start = i + 1;
  const limit = Math.min(src.length, start + SCAN_LIMIT);
  let j = start;
  while (j < limit) {
    const ch = src.charAt(j);
    if (ch === '\\' && j + 1 < limit) {
      j += 2;
      continue;
    }
    if (ch === '$') {
      const prev = src.charAt(j - 1);
      const next = src.charAt(j + 1);
      if (prev !== '' && !WS.test(prev) && next !== '$' && !/[0-9]/.test(next)) {
        return { tex: src.slice(start, j), display: false, end: j + 1 };
      }
      return null;
    }
    j++;
  }
  return null;
}

function linkHtml(
  inner: string,
  tail: LinkTail,
  depth: number,
  math: MathLookup,
  resolveImage?: ImageResolver,
): string {
  const text = renderInline(inner, depth + 1, false, math, resolveImage);
  const href = safeHref(tail.dest);
  if (href === null) return text;
  return `<a href="${escapeHtml(href)}"${titleAttr(tail.title)} rel="${REL}">${text}</a>`;
}

/**
 * Prose images are fail-closed by default (rendered as links, never fetched).
 * When `resolveImage` is supplied and returns a safe URL, renders an `<img>`.
 */
function imageHtml(
  inner: string,
  tail: LinkTail,
  depth: number,
  math: MathLookup,
  resolveImage?: ImageResolver,
): string {
  const alt = renderInline(inner, depth + 1, false, math).replace(/<[^>]*>/g, '');
  const label = alt === '' ? escapeHtml(tail.dest) : alt;
  const href = safeHref(tail.dest);
  if (href === null) return `<span class="m2-prose-image">${label}</span>`;
  if (resolveImage !== undefined) {
    const resolved = resolveImage(href);
    if (resolved !== null && safeHref(resolved) !== null) {
      return `<img class="m2-image" src="${escapeHtml(resolved)}" alt="${alt}"${titleAttr(tail.title)} loading="lazy">`;
    }
  }
  return `<a class="m2-prose-image" href="${escapeHtml(href)}"${titleAttr(tail.title)} rel="${REL}">${label}</a>`;
}

/** CommonMark "process emphasis" over the token list. */
function processEmphasis(toks: Tok[]): void {
  let c = 0;
  while (c < toks.length) {
    const closer = toks[c];
    if (closer?.k !== 'delim' || !closer.close || closer.n === 0) {
      c++;
      continue;
    }
    let o = c - 1;
    let opener: DelimTok | undefined;
    for (; o >= 0; o--) {
      const t = toks[o];
      if (t?.k !== 'delim' || t.ch !== closer.ch || !t.open || t.n === 0) continue;
      if (
        closer.ch !== '~' &&
        (t.close || closer.open) &&
        (t.orig + closer.orig) % 3 === 0 &&
        !(t.orig % 3 === 0 && closer.orig % 3 === 0)
      ) {
        continue;
      }
      opener = t;
      break;
    }
    if (!opener) {
      c++;
      continue;
    }
    const tilde = closer.ch === '~';
    const use = tilde ? 2 : opener.n >= 2 && closer.n >= 2 ? 2 : 1;
    opener.n -= use;
    closer.n -= use;
    const tag = tilde ? 'del' : use === 2 ? 'strong' : 'em';
    for (let k = o + 1; k < c; k++) {
      const t = toks[k];
      if (t?.k === 'delim') toks[k] = { k: 'text', s: t.ch.repeat(t.n) };
    }
    toks.splice(c, 0, { k: 'html', s: `</${tag}>` });
    toks.splice(o + 1, 0, { k: 'html', s: `<${tag}>` });
    c += 2;
    if (opener.n === 0) {
      toks.splice(o, 1);
      c--;
    }
    if (closer.n === 0) toks.splice(c, 1);
  }
}

function renderInline(
  src: string,
  depth: number,
  allowLinks: boolean,
  math: MathLookup,
  resolveImage?: ImageResolver,
): string {
  const toks: Tok[] = [];
  let buf = '';
  const flush = (): void => {
    if (buf !== '') {
      toks.push({ k: 'text', s: buf });
      buf = '';
    }
  };
  const emit = (s: string): void => {
    flush();
    toks.push({ k: 'html', s });
  };
  const closingTicks = backtickIndex(src);
  const brackets = depth < MAX_NESTING ? matchBrackets(src) : new Map<number, number>();
  let delims = 0;
  let i = 0;

  while (i < src.length) {
    const c = src.charAt(i);

    if (c === '\\') {
      const n = src.charAt(i + 1);
      if (n === '\n') {
        buf = buf.replace(/ +$/, '');
        emit('<br>\n');
        i += 2;
        continue;
      }
      if (n !== '' && ESCAPABLE.test(n)) {
        buf += n;
        i += 2;
        continue;
      }
      buf += c;
      i++;
      continue;
    }

    if (c === '`') {
      const run = runLength(src, i, '`');
      const close = closingTicks(run, i + run);
      if (close !== -1) {
        let code = src.slice(i + run, close).replace(/\n/g, ' ');
        if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') {
          code = code.slice(1, -1);
        }
        emit(`<code>${escapeHtml(code)}</code>`);
        i = close + run;
        continue;
      }
      buf += '`'.repeat(run);
      i += run;
      continue;
    }

    if (c === '$') {
      const span = parseInlineMath(src, i);
      if (span) {
        emit(math(span.tex, span.display));
        i = span.end;
        continue;
      }
      const run = runLength(src, i, '$');
      buf += '$'.repeat(run);
      i += run;
      continue;
    }

    if (c === '<') {
      AUTOLINK.lastIndex = i;
      const m = AUTOLINK.exec(src);
      if (m) {
        const url = m[1] ?? '';
        const href = safeHref(url);
        if (href === null) buf += m[0];
        else emit(`<a href="${escapeHtml(href)}" rel="${REL}">${escapeHtml(url)}</a>`);
        i += m[0].length;
        continue;
      }
      EMAIL.lastIndex = i;
      const e = EMAIL.exec(src);
      if (e) {
        const addr = e[1] ?? '';
        emit(`<a href="mailto:${escapeHtml(addr)}" rel="${REL}">${escapeHtml(addr)}</a>`);
        i += e[0].length;
        continue;
      }
      buf += c;
      i++;
      continue;
    }

    if (c === '&') {
      ENTITY.lastIndex = i;
      const m = ENTITY.exec(src);
      const ch = m ? decodeEntity(m) : null;
      if (m && ch !== null) {
        buf += ch;
        i += m[0].length;
        continue;
      }
      buf += c;
      i++;
      continue;
    }

    if (c === '[' || (c === '!' && src.charAt(i + 1) === '[')) {
      const image = c === '!';
      const open = image ? i + 1 : i;
      const close = brackets.get(open);
      if ((image || allowLinks) && close !== undefined && src.charAt(close + 1) === '(') {
        const tail = parseLinkTail(src, close + 1);
        if (tail) {
          const inner = src.slice(open + 1, close);
          emit(
            image
              ? imageHtml(inner, tail, depth, math, resolveImage)
              : linkHtml(inner, tail, depth, math, resolveImage),
          );
          i = tail.end;
          continue;
        }
      }
      buf += c;
      i++;
      continue;
    }

    if (c === '*' || c === '_' || c === '~') {
      const n = runLength(src, i, c);
      if (c === '~' && n !== 2) {
        // Only `~~` strikes through.
        buf += c.repeat(n);
        i += n;
        continue;
      }
      const before = classify(i === 0 ? '' : src.charAt(i - 1));
      const after = classify(src.charAt(i + n));
      const left = after !== 'ws' && (after !== 'punct' || before !== 'other');
      const right = before !== 'ws' && (before !== 'punct' || after !== 'other');
      const ch: DelimTok['ch'] = c === '*' ? '*' : c === '_' ? '_' : '~';
      const open = ch === '_' ? left && (!right || before === 'punct') : left;
      const close = ch === '_' ? right && (!left || after === 'punct') : right;
      flush();
      toks.push({ k: 'delim', ch, n, orig: n, open, close });
      delims++;
      i += n;
      continue;
    }

    if (c === '\n') {
      const hard = / {2,}$/.test(buf);
      buf = buf.replace(/ +$/, '');
      if (hard) emit('<br>\n');
      else buf += '\n';
      i++;
      continue;
    }

    SPECIAL.lastIndex = i + 1;
    const m = SPECIAL.exec(src);
    const end = m ? m.index : src.length;
    buf += src.slice(i, end);
    i = end;
  }
  flush();
  if (delims <= MAX_DELIMITERS) processEmphasis(toks);
  return toks
    .map((t) => (t.k === 'html' ? t.s : t.k === 'text' ? escapeHtml(t.s) : escapeHtml(t.ch.repeat(t.n))))
    .join('');
}

// ------------------------------------------------------------------ render

type CodeBlock = Extract<Block, { t: 'code' }>;
/** Presentation of one fenced code block, already decided. */
type FenceLookup = (b: CodeBlock) => string;
/** Presentation of one math expression, already decided. */
type MathLookup = (tex: string, display: boolean) => string;

/** Default presentation of fenced code: escaped `pre > code.language-x` (style.md §4.1). */
export function defaultFenceHtml(info: string, body: string): string {
  const lang = info.split(/\s+/)[0] ?? '';
  const cls = lang === '' ? '' : ` class="language-${escapeHtml(lang)}"`;
  return `<pre><code${cls}>${escapeHtml(body)}</code></pre>`;
}

/** Default presentation of TeX math when no math handler is registered. */
export function defaultMathHtml(tex: string, display: boolean): string {
  return display
    ? `<pre><code class="language-math">${escapeHtml(tex)}</code></pre>`
    : `<code class="language-math m2-math-inline">${escapeHtml(tex)}</code>`;
}

const defaultFence = (info: string, body: string): Promise<string> => Promise.resolve(defaultFenceHtml(info, body));

function renderBlock(
  b: Block,
  fence: FenceLookup,
  math: MathLookup,
  tight: boolean,
  resolveImage?: ImageResolver,
): string {
  switch (b.t) {
    case 'p': {
      const html = renderInline(b.text, 0, true, math, resolveImage);
      return tight ? html : `<p>${html}</p>`;
    }
    case 'h':
      return `<h${b.level}>${renderInline(b.text, 0, true, math, resolveImage)}</h${b.level}>`;
    case 'hr':
      return '<hr>';
    case 'code':
      return b.fenced ? fence(b) : `<pre><code>${escapeHtml(b.body)}</code></pre>`;
    case 'math':
      return math(b.body, true);
    case 'quote':
      return `<blockquote>\n${renderBlocks(b.children, fence, math, false, resolveImage)}\n</blockquote>`;
    case 'list': {
      const tag = b.ordered ? 'ol' : 'ul';
      const startAttr = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
      const items = b.items.map((it) => `<li>${renderBlocks(it, fence, math, b.tight, resolveImage)}</li>`);
      return `<${tag}${startAttr}>\n${items.join('\n')}\n</${tag}>`;
    }
    case 'table': {
      const cell = (tag: 'th' | 'td', text: string, a: Align | undefined): string =>
        `<${tag}${a ? ` align="${a}"` : ''}>${renderInline(text, 0, true, math, resolveImage)}</${tag}>`;
      const row = (cells: readonly string[], tag: 'th' | 'td'): string =>
        `<tr>\n${cells.map((c, k) => cell(tag, c, b.align[k])).join('\n')}\n</tr>`;
      const head = `<thead>\n${row(b.head, 'th')}\n</thead>`;
      const body = b.rows.length === 0 ? '' : `\n<tbody>\n${b.rows.map((r) => row(r, 'td')).join('\n')}\n</tbody>`;
      return `<table>\n${head}${body}\n</table>`;
    }
  }
}

function renderBlocks(
  blocks: readonly Block[],
  fence: FenceLookup,
  math: MathLookup,
  tight: boolean,
  resolveImage?: ImageResolver,
): string {
  return blocks.map((b) => renderBlock(b, fence, math, tight, resolveImage)).join('\n');
}

/** Every fenced code block, in document (render) order. */
function fencedBlocks(blocks: readonly Block[], out: CodeBlock[] = []): CodeBlock[] {
  for (const b of blocks) {
    if (b.t === 'code') {
      if (b.fenced) out.push(b);
    } else if (b.t === 'quote') {
      fencedBlocks(b.children, out);
    } else if (b.t === 'list') {
      for (const it of b.items) fencedBlocks(it, out);
    }
  }
  return out;
}

function proseLines(text: string): string[] {
  return text.split(/\r?\n/).map(expandTabs);
}

/** One top-level block. `heading` is set for headings, so sections can be derived (style.md §4.2). */
export interface RenderedBlock {
  html: string;
  heading?: number;
  /** 0-based line of the block within the prose text. */
  line?: number;
}

function toRendered(
  blocks: readonly Block[],
  fence: FenceLookup,
  math: MathLookup,
  resolveImage?: ImageResolver,
): RenderedBlock[] {
  return blocks.map((b) => {
    const html = renderBlock(b, fence, math, false, resolveImage);
    const at = b.line === undefined ? {} : { line: b.line };
    return b.t === 'h' ? { html, heading: b.level, ...at } : { html, ...at };
  });
}

function mathKey(tex: string, display: boolean): string {
  return `${display ? 'D' : 'I'}:${tex}`;
}

/** Render Markdown prose into its top-level blocks. Everything is escaped. */
export async function renderMarkdownBlocks(text: string, opts: MarkdownOptions = {}): Promise<RenderedBlock[]> {
  const blocks = parseBlocks(proseLines(text), 0);
  const fence = opts.fence ?? defaultFence;
  const done = new Map<CodeBlock, string>();
  for (const b of fencedBlocks(blocks)) done.set(b, await fence(b.info, b.body));
  const fenceLookup: FenceLookup = (b) => done.get(b) ?? defaultFenceHtml(b.info, b.body);

  if (opts.math !== undefined && text.includes('$')) {
    const needed = new Map<string, { tex: string; display: boolean }>();
    const first = toRendered(
      blocks,
      fenceLookup,
      (tex, display) => {
        const k = mathKey(tex, display);
        if (!needed.has(k)) needed.set(k, { tex, display });
        return defaultMathHtml(tex, display);
      },
      opts.resolveImage,
    );
    if (needed.size === 0) return first;
    const doneMath = new Map<string, string>();
    for (const [k, { tex, display }] of needed) {
      doneMath.set(k, await opts.math(tex, display));
    }
    return toRendered(
      blocks,
      fenceLookup,
      (tex, display) => {
        return doneMath.get(mathKey(tex, display)) ?? defaultMathHtml(tex, display);
      },
      opts.resolveImage,
    );
  }

  return toRendered(blocks, fenceLookup, defaultMathHtml, opts.resolveImage);
}

/** Synchronous {@link renderMarkdownBlocks}, for callers that cannot await. */
export function renderMarkdownBlocksSync(text: string, opts: MarkdownSyncOptions = {}): RenderedBlock[] {
  const fence = opts.fence ?? defaultFenceHtml;
  const math = opts.math ?? defaultMathHtml;
  return toRendered(parseBlocks(proseLines(text), 0), (b) => fence(b.info, b.body), math, opts.resolveImage);
}

/** Render Markdown prose to an HTML fragment. Everything is escaped. */
export async function renderMarkdown(text: string, opts: MarkdownOptions = {}): Promise<string> {
  return (await renderMarkdownBlocks(text, opts)).map((b) => b.html).join('\n');
}

/** Synchronous {@link renderMarkdown}. */
export function renderMarkdownSync(text: string, opts: MarkdownSyncOptions = {}): string {
  return renderMarkdownBlocksSync(text, opts)
    .map((b) => b.html)
    .join('\n');
}

/** Render inline Markdown only (no blocks, no paragraph wrapper). Everything is escaped. */
export function renderMarkdownInline(src: string, opts: MarkdownSyncOptions = {}): string {
  return renderInline(src, 0, true, opts.math ?? defaultMathHtml, opts.resolveImage);
}
