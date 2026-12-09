import { parse } from './parser.js';
import type { ResolvedNode } from './runtime.js';

/** Split a raw URI reference into its fetchable target and optional `#fragment`. */
export function splitUriFragment(raw: string): { uri: string; fragment?: string } {
  const trimmed = raw.trim();
  const idx = trimmed.indexOf('#');
  if (idx < 0) return { uri: trimmed };
  const uri = trimmed.slice(0, idx);
  const fragment = trimmed.slice(idx + 1);
  return fragment === '' ? { uri } : { uri, fragment };
}

/**
 * Canonicalize a URI against an optional base URI, stripping any `#fragment`
 * so cycle detection matches the underlying document identity.
 */
export function canonicalizeUri(raw: string, baseUri?: string): string {
  const { uri } = splitUriFragment(raw);
  try {
    const resolved = baseUri !== undefined ? new URL(uri, baseUri) : new URL(uri);
    resolved.hash = '';
    return resolved.href;
  } catch {
    return uri;
  }
}

/** GitHub / CommonMark-compatible heading slugifier. */
export function headingSlug(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

const OPENER_RE = /^<<<([A-Za-z_][A-Za-z0-9_.-]*)(?:[ \t]|$)/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const ATX_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/;
const SETEXT_RE = /^ {0,3}(=+|-+)[ \t]*$/;

interface LineState {
  inFence: { char: string; len: number } | null;
  inResource: string | null;
}

function advanceLineState(line: string, state: LineState): boolean {
  if (state.inResource !== null) {
    if (line.trimEnd() === state.inResource) state.inResource = null;
    return true;
  }
  if (state.inFence !== null) {
    const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
    if (m && m[1]?.[0] === state.inFence.char && m[1].length >= state.inFence.len) {
      state.inFence = null;
    }
    return true;
  }
  const om = OPENER_RE.exec(line);
  if (om?.[1] !== undefined) {
    state.inResource = om[1];
    return true;
  }
  const fm = FENCE_RE.exec(line);
  if (fm?.[1] !== undefined) {
    state.inFence = { char: fm[1][0] ?? '`', len: fm[1].length };
    return true;
  }
  return false;
}

/**
 * Extract a fragment from a Markdown2 document:
 * - `res:<token-or-id>` extracts a single matching resource block intact.
 * - `<heading-slug>` extracts the matching ATX/Setext heading and all content
 *   up to the next heading of equal or higher level.
 * Returns `null` when the fragment is not found (callers must fail closed).
 */
export function extractMarkdownFragment(source: string, fragment: string): string | null {
  const frag = decodeURIComponent(fragment).trim();
  if (frag === '') return null;

  if (frag.toLowerCase().startsWith('res:')) {
    const target = frag.slice(4).trim();
    if (target === '') return null;
    const doc = parse(source);
    const lines = source.split(/\r?\n/);
    for (const child of doc.children) {
      if (child.kind !== 'resource') continue;
      const matches =
        child.token === target ||
        child.id === target ||
        child.resource.attributes.get('id') === target ||
        child.resource.attributes.get('title') === target;
      if (matches) {
        return lines.slice(child.startLine, child.endLine + 1).join('\n');
      }
    }
    return null;
  }

  const targetSlug = headingSlug(frag);
  if (targetSlug === '') return null;
  const lines = source.split(/\r?\n/);
  const state: LineState = { inFence: null, inResource: null };
  let startIdx = -1;
  let startLevel = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (advanceLineState(line, state)) continue;

    const atx = ATX_RE.exec(line);
    if (atx?.[1] !== undefined) {
      const level = atx[1].length;
      const text = atx[2] ?? '';
      if (startIdx >= 0) {
        if (level <= startLevel) return lines.slice(startIdx, i).join('\n').trimEnd();
      } else if (headingSlug(text) === targetSlug) {
        startIdx = i;
        startLevel = level;
      }
      continue;
    }

    const next = lines[i + 1];
    if (next !== undefined && line.trim() !== '' && SETEXT_RE.test(next)) {
      const level = next.trim().startsWith('=') ? 1 : 2;
      if (startIdx >= 0) {
        if (level <= startLevel) return lines.slice(startIdx, i).join('\n').trimEnd();
      } else if (headingSlug(line) === targetSlug) {
        startIdx = i;
        startLevel = level;
      }
      i++; // skip underline
    }
  }

  return startIdx >= 0 ? lines.slice(startIdx).join('\n').trimEnd() : null;
}

/** Return the shallowest heading level (1..6) in a Markdown2 document, or null if none. */
export function minHeadingLevel(source: string): number | null {
  const lines = source.split(/\r?\n/);
  const state: LineState = { inFence: null, inResource: null };
  let min: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (advanceLineState(line, state)) continue;
    const atx = ATX_RE.exec(line);
    if (atx?.[1] !== undefined) {
      const level = atx[1].length;
      if (min === null || level < min) min = level;
      continue;
    }
    const next = lines[i + 1];
    if (next !== undefined && line.trim() !== '' && SETEXT_RE.test(next)) {
      const level = next.trim().startsWith('=') ? 1 : 2;
      if (min === null || level < min) min = level;
      i++;
    }
  }
  return min;
}

/** Find the last heading level in preceding prose nodes of a document (0 if none). */
export function lastHeadingLevel(nodes: readonly ResolvedNode[]): number {
  let level = 0;
  for (const n of nodes) {
    if (n.kind !== 'prose') continue;
    const lines = n.text.split(/\r?\n/);
    const state: LineState = { inFence: null, inResource: null };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (advanceLineState(line, state)) continue;
      const atx = ATX_RE.exec(line);
      if (atx?.[1] !== undefined) {
        level = atx[1].length;
        continue;
      }
      const next = lines[i + 1];
      if (next !== undefined && line.trim() !== '' && SETEXT_RE.test(next)) {
        level = next.trim().startsWith('=') ? 1 : 2;
        i++;
      }
    }
  }
  return level;
}

/** Shift all ATX and Setext headings outside fences/resources by `offset` (clamped to 1..6). */
export function shiftMarkdownHeadings(source: string, offset: number): string {
  if (offset === 0) return source;
  const lines = source.split(/\r?\n/);
  const out: string[] = [];
  const state: LineState = { inFence: null, inResource: null };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (advanceLineState(line, state)) {
      out.push(line);
      continue;
    }
    const atx = ATX_RE.exec(line);
    if (atx?.[1] !== undefined) {
      const level = Math.max(1, Math.min(6, atx[1].length + offset));
      const text = atx[2] ?? '';
      out.push(`${'#'.repeat(level)}${text === '' ? '' : ` ${text}`}`);
      continue;
    }
    const next = lines[i + 1];
    if (next !== undefined && line.trim() !== '' && SETEXT_RE.test(next)) {
      const baseLevel = next.trim().startsWith('=') ? 1 : 2;
      const level = Math.max(1, Math.min(6, baseLevel + offset));
      out.push(`${'#'.repeat(level)} ${line.trim()}`);
      i++; // consume underline
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}
