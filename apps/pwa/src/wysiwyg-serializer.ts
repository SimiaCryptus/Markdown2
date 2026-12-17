import { parse, type ResourceNode } from '@markdown2/core';
import { formatResourceBlock, type ResourceBlockSpec } from './transforms.js';

/**
 * Pure Markdown2 WYSIWYG source-block scanner, splicer, and DOM-to-Markdown serializer.
 * Kept DOM-independent (operating on standard Node/Element interfaces) so all
 * block-mapping, splicing, and serialization logic is unit-testable in Node.
 */

export type ProseBlockKind =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'blockquote'
  | 'table'
  | 'fence'
  | 'code'
  | 'hr';

export interface ProseBlockSpan {
  kind: ProseBlockKind;
  /** 0-based inclusive start line in the full document (matches `data-m2-line`). */
  startLine: number;
  /** 0-based inclusive end line in the full document. */
  endLine: number;
  /** For fenced code blocks: declared language / info string. */
  fenceInfo?: string;
  /** For fenced code blocks: raw body without fences. */
  fenceBody?: string;
}

export interface ResourceBlockSpan {
  kind: 'resource';
  /** 0-based line of `<<<TOKEN` or frontmatter opener (matches `data-m2-line`). */
  startLine: number;
  /** 0-based line of closing token. */
  endLine: number;
  /** 0-based first line including `<!--` wrapper if present. */
  outerStartLine: number;
  /** 0-based last line including `-->` wrapper if present. */
  outerEndLine: number;
  wrapped: boolean;
  node: ResourceNode;
}

export type SourceBlockSpan = ProseBlockSpan | ResourceBlockSpan;

// ---------------------------------------------------------------- block scanner
// Mirrors packages/core/src/markdown.ts block rules so `startLine` matches `data-m2-line`.

const BLANK = /^[ \t]*$/;
const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const ATX = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-+*]|\d{1,9}[.)])(?:( +)(.*))?$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const MAX_COLUMNS = 128;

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

function fenceStart(line: string): { indent: number; run: string; info: string } | null {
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

function itemStart(line: string): { ordered: boolean; bullet: string; start: number; col: number; content: string } | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  const indent = (m[1] ?? '').length;
  const marker = m[2] ?? '';
  let pad = (m[3] ?? '').length;
  let content = m[4] ?? '';
  if (content === '') pad = 1;
  else if (pad > 4) {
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
  if (fenceStart(line) !== null || ATX.test(line) || HR.test(line) || QUOTE.test(line)) return true;
  const it = itemStart(line);
  return it !== null && it.content.trim() !== '' && (!it.ordered || it.start === 1);
}

function splitRowCount(line: string): number {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  let count = 1;
  for (let k = 0; k < s.length; k++) {
    if (s.charAt(k) === '\\' && s.charAt(k + 1) === '|') {
      k++;
      continue;
    }
    if (s.charAt(k) === '|') count++;
  }
  return count;
}

function isTableStart(header: string, delim: string): boolean {
  if (!header.includes('|') || !delim.includes('|') || leadingSpaces(header) >= 4) return false;
  if (!TABLE_DELIM.test(delim)) return false;
  const h = splitRowCount(header);
  const d = splitRowCount(delim);
  return h === d && h <= MAX_COLUMNS;
}

function scanProseBlocks(text: string, baseLine: number): ProseBlockSpan[] {
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
  const lines = rawLines.map(expandTabs);
  const blocks: ProseBlockSpan[] = [];
  let i = 0;

  while (i < lines.length) {
    const l = lines[i] ?? '';
    if (BLANK.test(l)) {
      i++;
      continue;
    }

    // Fenced code
    const f = fenceStart(l);
    if (f) {
      const start = i;
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length && !isFenceClose(lines[i] ?? '', f.run)) {
        const raw = rawLines[i] ?? '';
        bodyLines.push(raw.slice(Math.min(f.indent, leadingSpaces(lines[i] ?? ''))));
        i++;
      }
      const end = i < lines.length ? i : lines.length - 1;
      if (i < lines.length) i++;
      blocks.push({
        kind: 'fence',
        startLine: baseLine + start,
        endLine: baseLine + end,
        fenceInfo: f.info,
        fenceBody: bodyLines.join('\n'),
      });
      continue;
    }

    // Indented code
    if (leadingSpaces(l) >= 4) {
      const start = i;
      let lastNonBlank = i;
      i++;
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        if (BLANK.test(cur)) {
          i++;
          continue;
        }
        if (leadingSpaces(cur) >= 4) {
          lastNonBlank = i;
          i++;
          continue;
        }
        break;
      }
      blocks.push({
        kind: 'code',
        startLine: baseLine + start,
        endLine: baseLine + lastNonBlank,
      });
      continue;
    }

    // ATX heading
    if (ATX.test(l)) {
      blocks.push({
        kind: 'heading',
        startLine: baseLine + i,
        endLine: baseLine + i,
      });
      i++;
      continue;
    }

    // Thematic break
    if (HR.test(l)) {
      blocks.push({
        kind: 'hr',
        startLine: baseLine + i,
        endLine: baseLine + i,
      });
      i++;
      continue;
    }

    // Blockquote
    if (QUOTE.test(l)) {
      const start = i;
      i++;
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        if (QUOTE.test(cur)) {
          i++;
          continue;
        }
        if (BLANK.test(cur) || interruptsParagraph(cur)) break;
        i++;
      }
      blocks.push({
        kind: 'blockquote',
        startLine: baseLine + start,
        endLine: baseLine + i - 1,
      });
      continue;
    }

    // List
    const first = itemStart(l);
    if (first) {
      const start = i;
      let col = first.col;
      let lastNonBlank = i;
      let blank = false;
      i++;
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        if (BLANK.test(cur)) {
          blank = true;
          i++;
          continue;
        }
        if (leadingSpaces(cur) >= col) {
          blank = false;
          lastNonBlank = i;
          i++;
          continue;
        }
        const it = HR.test(cur) ? null : itemStart(cur);
        if (it?.ordered === first.ordered && it.bullet === first.bullet) {
          col = it.col;
          blank = false;
          lastNonBlank = i;
          i++;
          continue;
        }
        if (blank || interruptsParagraph(cur)) break;
        lastNonBlank = i;
        i++;
      }
      blocks.push({
        kind: 'list',
        startLine: baseLine + start,
        endLine: baseLine + lastNonBlank,
      });
      continue;
    }

    // GFM Table
    if (i + 1 < lines.length && isTableStart(l, lines[i + 1] ?? '')) {
      const start = i;
      i += 2;
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        if (BLANK.test(cur) || !cur.includes('|') || interruptsParagraph(cur)) break;
        i++;
      }
      blocks.push({
        kind: 'table',
        startLine: baseLine + start,
        endLine: baseLine + i - 1,
      });
      continue;
    }

    // Paragraph (or Setext heading)
    const start = i;
    i++;
    let isSetext = false;
    while (i < lines.length) {
      const cur = lines[i] ?? '';
      if (BLANK.test(cur)) break;
      if (SETEXT.test(cur)) {
        isSetext = true;
        i++;
        break;
      }
      if (interruptsParagraph(cur)) break;
      if (i + 1 < lines.length && isTableStart(cur, lines[i + 1] ?? '')) break;
      i++;
    }
    blocks.push({
      kind: isSetext ? 'heading' : 'paragraph',
      startLine: baseLine + start,
      endLine: baseLine + i - 1,
    });
  }

  return blocks;
}

/**
 * Scan a Markdown2 document into an ordered list of top-level prose and resource spans
 * whose `startLine` matches the `data-m2-line` emitted by `renderHtml(..., { sourceLines: true })`.
 */
export function scanSourceBlocks(src: string): SourceBlockSpan[] {
  const doc = parse(src);
  const lines = src.split(/\r?\n/);
  const out: SourceBlockSpan[] = [];

  for (const child of doc.children) {
    if (child.kind === 'prose') {
      if (!/\S/.test(child.text)) continue;
      out.push(...scanProseBlocks(child.text, child.startLine));
    } else {
      let outerStart = child.startLine;
      let outerEnd = child.endLine;
      let wrapped = false;
      if (child.syntax === 'wrapped') {
        const prev = child.startLine > 0 ? lines[child.startLine - 1]?.trim() : undefined;
        const next = child.endLine + 1 < lines.length ? lines[child.endLine + 1]?.trim() : undefined;
        if (prev === '<!--') outerStart = child.startLine - 1;
        if (next === '-->') outerEnd = child.endLine + 1;
        wrapped = true;
      }
      out.push({
        kind: 'resource',
        startLine: child.startLine,
        endLine: child.endLine,
        outerStartLine: outerStart,
        outerEndLine: outerEnd,
        wrapped,
        node: child,
      });
    }
  }
  return out;
}

export function findBlockAtLine(blocks: readonly SourceBlockSpan[], line0: number): SourceBlockSpan | null {
  for (const b of blocks) {
    if (b.startLine === line0) return b;
  }
  for (const b of blocks) {
    const lo = b.kind === 'resource' ? b.outerStartLine : b.startLine;
    const hi = b.kind === 'resource' ? b.outerEndLine : b.endLine;
    if (line0 >= lo && line0 <= hi) return b;
  }
  return null;
}

// ---------------------------------------------------------------- source splicing

export interface SpliceResult {
  text: string;
  /** Change in total line count (newLines - oldLines). */
  lineDelta: number;
}

/** Replace 0-based inclusive line range `[startLine, endLine]` with `replacement`. */
export function spliceSourceLines(
  src: string,
  startLine: number,
  endLine: number,
  replacement: string,
): SpliceResult {
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const hadTrailingNewline = src.endsWith('\n');
  const lines = src.split(/\r?\n/);
  // If src ended with a newline, split produces a trailing '' entry; keep track cleanly
  const contentLines = hadTrailingNewline ? lines.slice(0, -1) : lines;
  const clampedStart = Math.max(0, Math.min(startLine, contentLines.length));
  const clampedEnd = Math.max(clampedStart, Math.min(endLine, contentLines.length - 1));
  const oldCount = clampedEnd >= clampedStart && contentLines.length > 0 ? clampedEnd - clampedStart + 1 : 0;
  const repLines = replacement === '' ? [] : replacement.replace(/\r\n?/g, '\n').split('\n');
  const next = [...contentLines.slice(0, clampedStart), ...repLines, ...contentLines.slice(clampedStart + oldCount)];
  const joined = next.join(eol) + (hadTrailingNewline || next.length > 0 ? eol : '');
  return {
    text: joined,
    lineDelta: repLines.length - oldCount,
  };
}

/** Insert a Markdown block after `afterEndLine` (or at the top when `afterEndLine < 0`). */
export function insertBlockAfter(
  src: string,
  afterEndLine: number,
  markdown: string,
): { text: string; insertedStartLine: number } {
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const trimmed = markdown.replace(/\r\n?/g, '\n').trimEnd();
  if (src.trim() === '') {
    return { text: trimmed + eol, insertedStartLine: 0 };
  }
  const hadTrailingNewline = src.endsWith('\n');
  const raw = src.split(/\r?\n/);
  const lines = hadTrailingNewline ? raw.slice(0, -1) : raw;
  const repLines = trimmed.split('\n');

  if (afterEndLine < 0) {
    const next = [...repLines, '', ...lines];
    return { text: next.join(eol) + eol, insertedStartLine: 0 };
  }

  const insertAt = Math.min(afterEndLine + 1, lines.length);
  const before = lines.slice(0, insertAt);
  const after = lines.slice(insertAt);
  const needBlankBefore = before.length > 0 && before[before.length - 1]?.trim() !== '';
  const needBlankAfter = after.length > 0 && after[0]?.trim() !== '';
  const insertedStartLine = before.length + (needBlankBefore ? 1 : 0);

  const next = [
    ...before,
    ...(needBlankBefore ? [''] : []),
    ...repLines,
    ...(needBlankAfter ? [''] : []),
    ...after,
  ];
  return { text: next.join(eol) + eol, insertedStartLine };
}

/** Delete a block span `[startLine, endLine]` and collapse duplicate blank lines around it. */
export function deleteBlockSpan(src: string, startLine: number, endLine: number): string {
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const hadTrailingNewline = src.endsWith('\n');
  const raw = src.split(/\r?\n/);
  const lines = hadTrailingNewline ? raw.slice(0, -1) : raw;
  const lo = Math.max(0, startLine);
  const hi = Math.min(lines.length - 1, endLine);
  let before = lines.slice(0, lo);
  let after = lines.slice(hi + 1);

  // Trim extra blank separator lines
  if (before.length === 0) {
    while (after.length > 0 && after[0]?.trim() === '') after = after.slice(1);
  } else if (after.length === 0) {
    while (before.length > 0 && before[before.length - 1]?.trim() === '') before = before.slice(0, -1);
  } else if (before[before.length - 1]?.trim() === '' && after[0]?.trim() === '') {
    after = after.slice(1);
  }

  const next = [...before, ...after];
  if (next.length === 0) return '';
  return next.join(eol) + (hadTrailingNewline ? eol : '');
}

/** Swap block `index` with its neighbor (`direction`: -1 up, +1 down). */
export function moveBlockSpan(
  src: string,
  blocks: readonly SourceBlockSpan[],
  index: number,
  direction: -1 | 1,
): { text: string; newStartLine: number } | null {
  const targetIdx = index + direction;
  const a = blocks[index];
  const b = blocks[targetIdx];
  if (!a || !b) return null;

  const first = direction < 0 ? b : a;
  const second = direction < 0 ? a : b;
  const firstLo = first.kind === 'resource' ? first.outerStartLine : first.startLine;
  const firstHi = first.kind === 'resource' ? first.outerEndLine : first.endLine;
  const secondLo = second.kind === 'resource' ? second.outerStartLine : second.startLine;
  const secondHi = second.kind === 'resource' ? second.outerEndLine : second.endLine;

  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const hadTrailingNewline = src.endsWith('\n');
  const raw = src.split(/\r?\n/);
  const lines = hadTrailingNewline ? raw.slice(0, -1) : raw;

  const firstSlice = lines.slice(firstLo, firstHi + 1);
  const between = lines.slice(firstHi + 1, secondLo);
  const secondSlice = lines.slice(secondLo, secondHi + 1);
  const sep = between.length > 0 ? between : [''];

  const next = [
    ...lines.slice(0, firstLo),
    ...secondSlice,
    ...sep,
    ...firstSlice,
    ...lines.slice(secondHi + 1),
  ];

  const newStartLine =
    direction < 0
      ? firstLo + (a.kind === 'resource' ? a.startLine - a.outerStartLine : 0)
      : firstLo + secondSlice.length + sep.length + (a.kind === 'resource' ? a.startLine - a.outerStartLine : 0);

  return {
    text: next.join(eol) + (hadTrailingNewline ? eol : ''),
    newStartLine,
  };
}

// ---------------------------------------------------------------- DOM-to-Markdown serializer

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

function normalizeText(s: string): string {
  // Replace non-breaking spaces inserted by contenteditable with regular spaces
  return s.replace(/\u00A0/g, ' ');
}

function wrapCodeSpan(code: string): string {
  const runs = code.match(/`+/g);
  let fenceLen = 1;
  if (runs) {
    const used = new Set(runs.map((r) => r.length));
    while (used.has(fenceLen)) fenceLen++;
  }
  const fence = '`'.repeat(fenceLen);
  const needsPad = code.startsWith('`') || code.endsWith('`') || (code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '');
  return needsPad ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`;
}

function escapeLinkTitle(title: string): string {
  return title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function serializeChildren(parent: Node): string {
  let out = '';
  for (let child = parent.firstChild; child !== null; child = child.nextSibling) {
    out += serializeInlineNode(child);
  }
  return out;
}

/** Serialize an inline DOM node into CommonMark + GFM Markdown. */
export function serializeInlineNode(node: Node): string {
  if (node.nodeType === TEXT_NODE) {
    return normalizeText(node.nodeValue ?? '');
  }
  if (node.nodeType !== ELEMENT_NODE) return '';

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  // Ignore WYSIWYG chrome / UI widgets injected into preview
  if (
    tag.startsWith('m2-') ||
    el.hasAttribute('data-wysiwyg-ui') ||
    el.classList?.contains('m2-wysiwyg-chrome')
  ) {
    return '';
  }

  if (tag === 'br') {
    // Trailing <br> inside an empty or end-of-block element is a contenteditable placeholder
    if (el.nextSibling === null) return '';
    return '  \n';
  }

  if (tag === 'img') {
    const alt = el.getAttribute('alt') ?? '';
    if (el.classList.contains('m2-math-inline')) return `$${alt}$`;
    const src = el.getAttribute('src') ?? '';
    const title = el.getAttribute('title');
    return title ? `![${alt}](${src} "${escapeLinkTitle(title)}")` : `![${alt}](${src})`;
  }

  if (tag === 'code') {
    const raw = normalizeText(el.textContent ?? '');
    if (raw === '') return '';
    if (el.classList.contains('m2-math-inline')) return `$${raw}$`;
    return wrapCodeSpan(raw);
  }

  const inner = serializeChildren(el);

  if (tag === 'strong' || tag === 'b') {
    if (inner === '') return '';
    const lead = inner.match(/^\s*/)?.[0] ?? '';
    const trail = inner.match(/\s*$/)?.[0] ?? '';
    const core = inner.slice(lead.length, inner.length - trail.length);
    return core === '' ? inner : `${lead}**${core}**${trail}`;
  }

  if (tag === 'em' || tag === 'i') {
    if (inner === '') return '';
    const lead = inner.match(/^\s*/)?.[0] ?? '';
    const trail = inner.match(/\s*$/)?.[0] ?? '';
    const core = inner.slice(lead.length, inner.length - trail.length);
    return core === '' ? inner : `${lead}*${core}*${trail}`;
  }

  if (tag === 'del' || tag === 's' || tag === 'strike') {
    if (inner === '') return '';
    const lead = inner.match(/^\s*/)?.[0] ?? '';
    const trail = inner.match(/\s*$/)?.[0] ?? '';
    const core = inner.slice(lead.length, inner.length - trail.length);
    return core === '' ? inner : `${lead}~~${core}~~${trail}`;
  }

  if (tag === 'a') {
    const href = el.getAttribute('href') ?? '';
    const title = el.getAttribute('title');
    if (inner === '' && href === '') return '';
    if (href === '') return inner;
    return title ? `[${inner}](${href} "${escapeLinkTitle(title)}")` : `[${inner}](${href})`;
  }

  // Review highlight marks or generic spans: unwrap transparently
  if (tag === 'mark' || tag === 'span') {
    const style = el.getAttribute('style') ?? '';
    let result = inner;
    if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(style) && result.trim() !== '') {
      result = `**${result}**`;
    }
    if (/font-style\s*:\s*italic/i.test(style) && result.trim() !== '') {
      result = `*${result}*`;
    }
    if (/text-decoration[^;]*line-through/i.test(style) && result.trim() !== '') {
      result = `~~${result}~~`;
    }
    return result;
  }

  if (tag === 'div' || tag === 'p') {
    return inner;
  }

  return inner;
}

function serializeListItem(li: Element, marker: string, indent: string): string {
  const parts: string[] = [];
  let inlineBuf = '';

  const flushInline = (): void => {
    const t = inlineBuf.trim();
    if (t !== '') parts.push(t);
    inlineBuf = '';
  };

  for (let child = li.firstChild; child !== null; child = child.nextSibling) {
    if (child.nodeType === ELEMENT_NODE) {
      const cel = child as Element;
      const ctag = cel.tagName.toLowerCase();
      if (ctag === 'ul' || ctag === 'ol') {
        flushInline();
        parts.push(serializeList(cel, indent + '  '));
        continue;
      }
      if (ctag === 'p' || ctag === 'div') {
        flushInline();
        const t = serializeChildren(cel).trim();
        if (t !== '') parts.push(t);
        continue;
      }
      if (ctag === 'blockquote') {
        flushInline();
        parts.push(serializeBlockElement(cel));
        continue;
      }
    }
    inlineBuf += serializeInlineNode(child);
  }
  flushInline();

  if (parts.length === 0) return `${indent}${marker}`;
  const [first, ...rest] = parts;
  const firstLines = (first ?? '').split('\n');
  const out = [`${indent}${marker}${firstLines[0] ?? ''}`];
  const contIndent = indent + ' '.repeat(marker.length);
  for (let k = 1; k < firstLines.length; k++) {
    out.push(`${contIndent}${firstLines[k] ?? ''}`);
  }
  for (const part of rest) {
    if (part.startsWith(indent + '  ')) {
      out.push(part);
    } else {
      for (const line of part.split('\n')) {
        out.push(`${contIndent}${line}`);
      }
    }
  }
  return out.join('\n');
}

function serializeList(listEl: Element, indent = ''): string {
  const ordered = listEl.tagName.toLowerCase() === 'ol';
  const startAttr = ordered ? Number.parseInt(listEl.getAttribute('start') ?? '1', 10) : 1;
  let num = Number.isFinite(startAttr) ? startAttr : 1;
  const lines: string[] = [];

  for (let child = listEl.firstChild; child !== null; child = child.nextSibling) {
    if (child.nodeType !== ELEMENT_NODE) continue;
    const cel = child as Element;
    if (cel.tagName.toLowerCase() !== 'li') continue;
    const marker = ordered ? `${num++}. ` : '- ';
    lines.push(serializeListItem(cel, marker, indent));
  }
  return lines.join('\n');
}

function escapeTableCell(text: string): string {
  return text
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function cellAlignment(cell: Element): '' | 'left' | 'center' | 'right' {
  const align = (cell.getAttribute('align') ?? '').toLowerCase();
  if (align === 'left' || align === 'center' || align === 'right') return align;
  const style = cell.getAttribute('style') ?? '';
  const m = /text-align\s*:\s*(left|center|right)/i.exec(style);
  const v = m?.[1]?.toLowerCase();
  if (v === 'left' || v === 'center' || v === 'right') return v;
  return '';
}

function delimForAlign(align: '' | 'left' | 'center' | 'right'): string {
  if (align === 'center') return ':---:';
  if (align === 'right') return '---:';
  if (align === 'left') return ':---';
  return '---';
}

function serializeTable(tableEl: Element): string {
  const rows: Element[] = [];
  const collectRows = (parent: Element): void => {
    for (let c = parent.firstChild; c !== null; c = c.nextSibling) {
      if (c.nodeType !== ELEMENT_NODE) continue;
      const cel = c as Element;
      const t = cel.tagName.toLowerCase();
      if (t === 'tr') rows.push(cel);
      else if (t === 'thead' || t === 'tbody' || t === 'tfoot') collectRows(cel);
    }
  };
  collectRows(tableEl);
  if (rows.length === 0) return '';

  const getCells = (tr: Element): Element[] => {
    const cells: Element[] = [];
    for (let c = tr.firstChild; c !== null; c = c.nextSibling) {
      if (c.nodeType !== ELEMENT_NODE) continue;
      const cel = c as Element;
      const t = cel.tagName.toLowerCase();
      if (t === 'th' || t === 'td') cells.push(cel);
    }
    return cells;
  };

  const headCells = getCells(rows[0]!);
  if (headCells.length === 0) return '';
  const colCount = headCells.length;
  const aligns = headCells.map(cellAlignment);
  const formatRow = (cells: readonly string[]): string => {
    const padded = cells.slice(0, colCount);
    while (padded.length < colCount) padded.push('');
    return `| ${padded.join(' | ')} |`;
  };

  const out: string[] = [
    formatRow(headCells.map((c) => escapeTableCell(serializeChildren(c)))),
    formatRow(aligns.map(delimForAlign)),
  ];

  for (let r = 1; r < rows.length; r++) {
    const cells = getCells(rows[r]!);
    out.push(formatRow(cells.map((c) => escapeTableCell(serializeChildren(c)))));
  }
  return out.join('\n');
}

export function formatFencedCode(info: string, body: string): string {
  const cleanBody = body.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const backtickRuns = cleanBody.match(/^ {0,3}`+/gm);
  let fenceLen = 3;
  if (backtickRuns) {
    for (const r of backtickRuns) {
      const len = r.trim().length;
      if (len >= fenceLen) fenceLen = len + 1;
    }
  }
  const fence = '`'.repeat(fenceLen);
  const header = info.trim() === '' ? fence : `${fence}${info.trim()}`;
  return cleanBody === '' ? `${header}\n${fence}` : `${header}\n${cleanBody}\n${fence}`;
}

/** Serialize an edited top-level prose DOM element back into CommonMark + GFM Markdown. */
export function serializeBlockElement(el: Element): string {
  const tag = el.tagName.toLowerCase();

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag.charAt(1));
    const text = serializeChildren(el).replace(/\n+/g, ' ').trim();
    return `${'#'.repeat(level)} ${text}`;
  }

  if (tag === 'hr') {
    return '---';
  }

  if (tag === 'ul' || tag === 'ol') {
    return serializeList(el);
  }

  if (tag === 'table') {
    return serializeTable(el);
  }

  if (tag === 'pre') {
    const code = el.querySelector('code');
    const cls = code?.getAttribute('class') ?? '';
    const langMatch = /language-([^\s]+)/.exec(cls);
    const info = langMatch?.[1] ?? '';
    const body = (code?.textContent ?? el.textContent ?? '').replace(/\u00A0/g, ' ');
    return formatFencedCode(info, body);
  }

  if (tag === 'blockquote') {
    const blocks: string[] = [];
    let inlineBuf = '';
    const flush = (): void => {
      const t = inlineBuf.trim();
      if (t !== '') blocks.push(t);
      inlineBuf = '';
    };
    for (let c = el.firstChild; c !== null; c = c.nextSibling) {
      if (c.nodeType === ELEMENT_NODE) {
        const cel = c as Element;
        const ctag = cel.tagName.toLowerCase();
        if (
          ctag === 'p' ||
          ctag === 'div' ||
          ctag === 'ul' ||
          ctag === 'ol' ||
          ctag === 'blockquote' ||
          ctag === 'pre' ||
          ctag === 'table' ||
          /^h[1-6]$/.test(ctag)
        ) {
          flush();
          const s = ctag === 'div' ? serializeChildren(cel).trim() : serializeBlockElement(cel);
          if (s !== '') blocks.push(s);
          continue;
        }
      }
      inlineBuf += serializeInlineNode(c);
    }
    flush();
    if (blocks.length === 0) return '> ';
    return blocks
      .join('\n\n')
      .split('\n')
      .map((line) => (line === '' ? '>' : `> ${line}`))
      .join('\n');
  }

  // Paragraph (or div created by contenteditable)
  // Handle nested <div> or <p> children that browsers create when pressing Enter
  const paras: string[] = [];
  let buf = '';
  const flushPara = (): void => {
    const t = buf.trim();
    if (t !== '') paras.push(t);
    buf = '';
  };
  for (let c = el.firstChild; c !== null; c = c.nextSibling) {
    if (c.nodeType === ELEMENT_NODE) {
      const cel = c as Element;
      const ctag = cel.tagName.toLowerCase();
      if (ctag === 'div' || ctag === 'p') {
        flushPara();
        const t = serializeChildren(cel).trim();
        if (t !== '') paras.push(t);
        continue;
      }
    }
    buf += serializeInlineNode(c);
  }
  flushPara();
  return paras.join('\n\n');
}

// ---------------------------------------------------------------- Markdown typing shortcuts

export type BlockShortcut =
  | { kind: 'heading'; level: number; remainder: string }
  | { kind: 'ul'; remainder: string }
  | { kind: 'ol'; start: number; remainder: string }
  | { kind: 'blockquote'; remainder: string }
  | { kind: 'hr' }
  | { kind: 'fence'; lang: string };

/** Detect live Markdown block shortcuts typed at the start of a paragraph. */
export function detectBlockShortcut(text: string): BlockShortcut | null {
  const normalized = normalizeText(text);
  const h = /^(#{1,6}) (.*)$/.exec(normalized);
  if (h) return { kind: 'heading', level: h[1]!.length, remainder: h[2] ?? '' };

  const ul = /^[-*+] (.*)$/.exec(normalized);
  if (ul) return { kind: 'ul', remainder: ul[1] ?? '' };

  const ol = /^(\d{1,3})[.)] (.*)$/.exec(normalized);
  if (ol) return { kind: 'ol', start: Number.parseInt(ol[1]!, 10), remainder: ol[2] ?? '' };

  const bq = /^> (.*)$/.exec(normalized);
  if (bq) return { kind: 'blockquote', remainder: bq[1] ?? '' };

  return null;
}

/** Detect shortcuts triggered on Enter (like `---` or ```` ```lang ````). */
export function detectEnterShortcut(text: string): BlockShortcut | null {
  const trimmed = normalizeText(text).trim();
  if (/^([-*_])\1{2,}$/.test(trimmed)) return { kind: 'hr' };
  const f = /^```([A-Za-z0-9_+-]*)$/.exec(trimmed);
  if (f) return { kind: 'fence', lang: f[1] ?? '' };
  return null;
}

// ---------------------------------------------------------------- Resource templates

export interface ResourceTemplate {
  id: string;
  label: string;
  description: string;
  spec: ResourceBlockSpec;
}

export const RESOURCE_TEMPLATES: readonly ResourceTemplate[] = [
  {
    id: 'mermaid',
    label: 'Mermaid Diagram',
    description: 'Flowchart, sequence, or state diagram',
    spec: {
      type: 'text/vnd.mermaid',
      token: 'DIAGRAM',
      title: 'Flowchart',
      payload: 'flowchart LR\n  A[Start] --> B[Edit visually]\n  B --> C[Publish Markdown2]',
    },
  },
  {
    id: 'math',
    label: 'TeX Math',
    description: 'Display equation rendered with MathJax',
    spec: {
      type: 'application/x-tex',
      token: 'EQ',
      title: 'Equation',
      payload: 'E = mc^2',
    },
  },
  {
    id: 'plotly',
    label: 'Plotly Chart',
    description: 'Interactive chart from inline JSON data',
    spec: {
      type: 'application/vnd.plotly.v1+json',
      token: 'CHART',
      title: 'Sample Chart',
      payload: JSON.stringify(
        {
          data: [{ x: ['Q1', 'Q2', 'Q3', 'Q4'], y: [12, 18, 15, 24], type: 'bar' }],
          layout: { title: 'Quarterly Progress', margin: { t: 40, r: 20, b: 40, l: 40 } },
        },
        null,
        2,
      ),
    },
  },
  {
    id: 'vega',
    label: 'Vega-Lite Chart',
    description: 'Declarative data visualization',
    spec: {
      type: 'application/vnd.vegalite.v5+json',
      token: 'VEGA',
      title: 'Vega-Lite Plot',
      payload: JSON.stringify(
        {
          $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
          data: {
            values: [
              { category: 'A', value: 28 },
              { category: 'B', value: 55 },
              { category: 'C', value: 43 },
            ],
          },
          mark: 'bar',
          encoding: {
            x: { field: 'category', type: 'nominal' },
            y: { field: 'value', type: 'quantitative' },
          },
        },
        null,
        2,
      ),
    },
  },
  {
    id: 'stylesheet',
    label: 'Scoped Stylesheet',
    description: 'M2SS document CSS with optional title',
    spec: {
      type: 'text/css',
      rel: 'stylesheet',
      token: 'STYLE',
      title: 'Custom Theme',
      payload: ':root {\n  --accent: #0f6b5f;\n}\nh1, h2 {\n  color: var(--accent);\n}',
    },
  },
  {
    id: 'markdown',
    label: 'Nested Markdown',
    description: 'Embed a titled Markdown2 resource block',
    spec: {
      type: 'text/markdown',
      token: 'NOTE',
      title: 'Callout Note',
      payload: '**Note:** Nested Markdown2 resources compose cleanly.',
    },
  },
  {
    id: 'plain',
    label: 'Custom Resource…',
    description: 'Any MIME type and payload',
    spec: {
      type: 'text/plain',
      token: 'RES',
      title: 'Resource',
      payload: '',
    },
  },
];

export function buildResourceMarkdown(spec: ResourceBlockSpec): string {
  return formatResourceBlock(spec);
}
