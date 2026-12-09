import { parse } from './parser.js';
import { effectiveRel } from './rel.js';
import { collectResources, typeEssence, type ResolvedNode } from './runtime.js';

export const REVIEW_SCHEMA = 'markdown2.review/1' as const;
export const REVIEW_BUNDLE_SCHEMA = 'markdown2.review-bundle/1' as const;
export const REVIEW_MEDIA_TYPE = 'application/vnd.markdown2.review+json' as const;
export const MAX_REVIEW_JSON_BYTES = 4 * 1024 * 1024;

export type ReviewVerdict = 'approved' | 'changes-requested' | 'commented';
export type ReviewStatus = 'open' | 'resolved' | 'wontfix';
export type ReviewKind = 'comment' | 'suggestion' | 'issue';
export type ReviewSourceKind = 'local' | 'imported' | 'embedded';

export interface TextQuoteSelector {
  exact: string;
  prefix?: string;
  suffix?: string;
}

export interface ReviewAnchor {
  nodeId?: string | null;
  resourceHash?: string;
  lineStart?: number;
  lineEnd?: number;
  quote?: TextQuoteSelector;
}

export interface ReviewComment {
  id: string;
  author: string;
  createdAt: string;
  body: string;
}

export interface ReviewThread {
  id: string;
  kind: ReviewKind;
  status: ReviewStatus;
  anchor: ReviewAnchor;
  suggestion?: string;
  comments: ReviewComment[];
}

export interface ReviewDocument {
  schema: typeof REVIEW_SCHEMA;
  reviewId: string;
  reviewer: string;
  createdAt: string;
  updatedAt?: string;
  documentSha256: string;
  verdict: ReviewVerdict;
  threads: ReviewThread[];
}

export interface ReviewBundle {
  schema: typeof REVIEW_BUNDLE_SCHEMA;
  exportedAt: string;
  reviews: ReviewDocument[];
}

export interface LoadedReview {
  review: ReviewDocument;
  source: ReviewSourceKind;
  /** Filename for `imported`, resource token/id for `embedded`, or undefined for `local`. */
  sourceLabel?: string;
}

const VALID_VERDICTS = new Set<ReviewVerdict>(['approved', 'changes-requested', 'commented']);
const VALID_STATUSES = new Set<ReviewStatus>(['open', 'resolved', 'wontfix']);
const VALID_KINDS = new Set<ReviewKind>(['comment', 'suggestion', 'issue']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asString(v: unknown, field: string): string {
  if (typeof v !== 'string') throw new Error(`review field "${field}" must be a string`);
  return v;
}

function validateComment(v: unknown, idx: number): ReviewComment {
  if (!isRecord(v)) throw new Error(`comment[${idx}] must be an object`);
  return {
    id: asString(v.id, `comment[${idx}].id`),
    author: asString(v.author, `comment[${idx}].author`),
    createdAt: asString(v.createdAt, `comment[${idx}].createdAt`),
    body: asString(v.body, `comment[${idx}].body`),
  };
}

function validateAnchor(v: unknown): ReviewAnchor {
  if (!isRecord(v)) throw new Error('thread.anchor must be an object');
  const anchor: ReviewAnchor = {};
  if (v.nodeId !== undefined) {
    if (v.nodeId !== null && typeof v.nodeId !== 'string') throw new Error('anchor.nodeId must be string or null');
    anchor.nodeId = v.nodeId;
  }
  if (v.resourceHash !== undefined) anchor.resourceHash = asString(v.resourceHash, 'anchor.resourceHash');
  if (v.lineStart !== undefined) {
    if (typeof v.lineStart !== 'number' || !Number.isInteger(v.lineStart))
      throw new Error('anchor.lineStart must be int');
    anchor.lineStart = v.lineStart;
  }
  if (v.lineEnd !== undefined) {
    if (typeof v.lineEnd !== 'number' || !Number.isInteger(v.lineEnd)) throw new Error('anchor.lineEnd must be int');
    anchor.lineEnd = v.lineEnd;
  }
  if (v.quote !== undefined) {
    if (!isRecord(v.quote)) throw new Error('anchor.quote must be an object');
    anchor.quote = {
      exact: asString(v.quote.exact, 'anchor.quote.exact'),
      ...(v.quote.prefix !== undefined ? { prefix: asString(v.quote.prefix, 'anchor.quote.prefix') } : {}),
      ...(v.quote.suffix !== undefined ? { suffix: asString(v.quote.suffix, 'anchor.quote.suffix') } : {}),
    };
  }
  return anchor;
}

function validateThread(v: unknown, idx: number): ReviewThread {
  if (!isRecord(v)) throw new Error(`thread[${idx}] must be an object`);
  const kind = asString(v.kind, `thread[${idx}].kind`) as ReviewKind;
  if (!VALID_KINDS.has(kind)) throw new Error(`invalid thread kind "${kind}"`);
  const status = asString(v.status, `thread[${idx}].status`) as ReviewStatus;
  if (!VALID_STATUSES.has(status)) throw new Error(`invalid thread status "${status}"`);
  if (!Array.isArray(v.comments)) throw new Error(`thread[${idx}].comments must be an array`);
  return {
    id: asString(v.id, `thread[${idx}].id`),
    kind,
    status,
    anchor: validateAnchor(v.anchor),
    ...(v.suggestion !== undefined ? { suggestion: asString(v.suggestion, `thread[${idx}].suggestion`) } : {}),
    comments: v.comments.map((c, ci) => validateComment(c, ci)),
  };
}

export function validateReviewDocument(v: unknown): ReviewDocument {
  if (!isRecord(v)) throw new Error('review must be a JSON object');
  if (v.schema !== REVIEW_SCHEMA) throw new Error(`unsupported review schema "${String(v.schema)}"`);
  const verdict = asString(v.verdict, 'verdict') as ReviewVerdict;
  if (!VALID_VERDICTS.has(verdict)) throw new Error(`invalid verdict "${verdict}"`);
  if (!Array.isArray(v.threads)) throw new Error('threads must be an array');
  const reviewId =
    typeof v.reviewId === 'string' && v.reviewId !== ''
      ? v.reviewId
      : `${asString(v.reviewer, 'reviewer')}:${asString(v.createdAt, 'createdAt')}`;
  return {
    schema: REVIEW_SCHEMA,
    reviewId,
    reviewer: asString(v.reviewer, 'reviewer'),
    createdAt: asString(v.createdAt, 'createdAt'),
    ...(v.updatedAt !== undefined ? { updatedAt: asString(v.updatedAt, 'updatedAt') } : {}),
    documentSha256: asString(v.documentSha256, 'documentSha256'),
    verdict,
    threads: v.threads.map((t, i) => validateThread(t, i)),
  };
}

/**
 * Strictly parse and validate a `.m2review.json` file (either a single
 * `markdown2.review/1` object or a `markdown2.review-bundle/1` array wrapper).
 */
export function parseReviewJson(text: string): ReviewDocument[] {
  if (new TextEncoder().encode(text).length > MAX_REVIEW_JSON_BYTES) {
    throw new Error(`review JSON exceeds ${MAX_REVIEW_JSON_BYTES} byte limit`);
  }
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) throw new Error('review JSON root must be an object');
  if (parsed.schema === REVIEW_BUNDLE_SCHEMA) {
    if (!Array.isArray(parsed.reviews)) throw new Error('review bundle "reviews" must be an array');
    return parsed.reviews.map((r) => validateReviewDocument(r));
  }
  return [validateReviewDocument(parsed)];
}

/**
 * Strip all `rel="review"` resource blocks from a Markdown2 source string so
 * `documentSha256` stays stable when reviews are embedded or updated.
 */
export function canonicalReviewDocumentSource(source: string): string {
  const doc = parse(source);
  const lines = source.split(/\r?\n/);
  const skip = new Set<number>();
  for (const child of doc.children) {
    if (child.kind !== 'resource') continue;
    if (effectiveRel(child.rel) !== 'review') continue;
    let start = child.startLine;
    let end = child.endLine;
    if (child.syntax === 'wrapped') {
      if (start > 0 && lines[start - 1]?.trim() === '<!--') start--;
      if (end + 1 < lines.length && lines[end + 1]?.trim() === '-->') end++;
    }
    for (let i = start; i <= end; i++) skip.add(i);
  }
  if (skip.size === 0) return source;
  return (
    lines
      .filter((_, i) => !skip.has(i))
      .join('\n')
      .trimEnd() + '\n'
  );
}

/** Compute lowercase hex SHA-256 of a UTF-8 string using Web Crypto. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface QuoteMatch {
  start: number;
  end: number;
  exact: boolean;
}

/**
 * Locate a `ReviewAnchor`'s `TextQuoteSelector` in `fullText`, using `lineStart`
 * and `prefix`/`suffix` context to disambiguate duplicate occurrences.
 * Returns `null` if the quote can no longer be found (detached thread).
 */
export function anchorQuoteInText(fullText: string, anchor: ReviewAnchor): QuoteMatch | null {
  const q = anchor.quote;
  if (!q || q.exact === '') return null;
  const exact = q.exact;
  const occurrences: number[] = [];
  let pos = 0;
  while ((pos = fullText.indexOf(exact, pos)) !== -1) {
    occurrences.push(pos);
    pos += Math.max(1, exact.length);
  }
  const first = occurrences[0];
  if (first === undefined) return null;
  if (occurrences.length === 1) {
    return { start: first, end: first + exact.length, exact: true };
  }

  // Score each occurrence by prefix/suffix match and line proximity.
  const lineOffsets: number[] = [0];
  for (let i = 0; i < fullText.length; i++) {
    if (fullText[i] === '\n') lineOffsets.push(i + 1);
  }
  const lineAt = (offset: number): number => {
    let lo = 0;
    let hi = lineOffsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lineOffsets[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  let bestIdx = first;
  let bestScore = -1;
  for (const idx of occurrences) {
    let score = 0;
    if (q.prefix) {
      const before = fullText.slice(Math.max(0, idx - q.prefix.length), idx);
      if (before === q.prefix) score += 100;
      else if (before.endsWith(q.prefix.slice(-12))) score += 40;
    }
    if (q.suffix) {
      const after = fullText.slice(idx + exact.length, idx + exact.length + q.suffix.length);
      if (after === q.suffix) score += 100;
      else if (after.startsWith(q.suffix.slice(0, 12))) score += 40;
    }
    if (anchor.lineStart !== undefined) {
      const dist = Math.abs(lineAt(idx) - anchor.lineStart);
      if (dist === 0) score += 80;
      else if (dist <= 50) score += Math.max(0, 50 - dist);
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }
  return { start: bestIdx, end: bestIdx + exact.length, exact: bestScore >= 80 };
}

/**
 * Idempotently merge incoming peer reviews into an existing review list.
 * Deduplicates by `reviewId`, `thread.id`, and `comment.id`, updating thread
 * status/verdict from newer entries without duplicating comments.
 */
export function mergeReviews(
  existing: readonly ReviewDocument[],
  incoming: readonly ReviewDocument[],
): ReviewDocument[] {
  const byId = new Map<string, ReviewDocument>();
  for (const r of existing) {
    byId.set(r.reviewId, {
      ...r,
      threads: r.threads.map((t) => ({ ...t, comments: [...t.comments] })),
    });
  }
  for (const inc of incoming) {
    const prev = byId.get(inc.reviewId);
    if (!prev) {
      byId.set(inc.reviewId, {
        ...inc,
        threads: inc.threads.map((t) => ({ ...t, comments: [...t.comments] })),
      });
      continue;
    }
    const prevTime = prev.updatedAt ?? prev.createdAt;
    const incTime = inc.updatedAt ?? inc.createdAt;
    if (incTime >= prevTime) {
      prev.verdict = inc.verdict;
      prev.updatedAt = incTime;
    }
    const threadMap = new Map(prev.threads.map((t) => [t.id, t]));
    for (const t of inc.threads) {
      const pt = threadMap.get(t.id);
      if (!pt) {
        const copy: ReviewThread = { ...t, comments: [...t.comments] };
        prev.threads.push(copy);
        threadMap.set(t.id, copy);
        continue;
      }
      if (incTime >= prevTime) {
        pt.status = t.status;
        if (t.suggestion !== undefined) pt.suggestion = t.suggestion;
      }
      const seenComments = new Set(pt.comments.map((c) => c.id));
      for (const c of t.comments) {
        if (!seenComments.has(c.id)) {
          pt.comments.push(c);
          seenComments.add(c.id);
        }
      }
      pt.comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }
  }
  return [...byId.values()];
}

/** Extract all decoded `rel="review"` resources from a resolved document. */
export function collectReviews(nodes: readonly ResolvedNode[]): LoadedReview[] {
  const out: LoadedReview[] = [];
  for (const r of collectResources(nodes)) {
    if (effectiveRel(r.node.rel) !== 'review') continue;
    if (r.result.state !== 'decoded' || r.result.bytes === undefined) continue;
    const essence = typeEssence(r.node.resource.type);
    if (essence !== REVIEW_MEDIA_TYPE && essence !== 'application/json') continue;
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(r.result.bytes);
      for (const review of parseReviewJson(text)) {
        out.push({
          review,
          source: 'embedded',
          sourceLabel: r.node.token ?? r.node.id,
        });
      }
    } catch {
      // Malformed embedded review JSON is skipped (still visible in Resources tab).
    }
  }
  return out;
}

/** Format one or more reviews as a readable Markdown summary report. */
export function formatReviewMarkdownSummary(reviews: readonly ReviewDocument[]): string {
  const lines: string[] = ['# Document Review Summary', ''];
  for (const r of reviews) {
    lines.push(`## Review by ${r.reviewer} — \`${r.verdict}\``);
    lines.push(`_Created: ${r.createdAt}_`);
    lines.push('');
    if (r.threads.length === 0) {
      lines.push('_No threads._', '');
      continue;
    }
    for (const t of r.threads) {
      const loc =
        t.anchor.lineStart !== undefined
          ? `line ${t.anchor.lineStart + 1}`
          : t.anchor.nodeId
            ? `resource #${t.anchor.nodeId}`
            : 'document';
      lines.push(`### [${t.status.toUpperCase()}] ${t.kind} (${loc})`);
      if (t.anchor.quote?.exact) lines.push(`> ${t.anchor.quote.exact}`);
      if (t.suggestion !== undefined) {
        lines.push('', 'Suggested replacement:', '```markdown', t.suggestion, '```');
      }
      for (const c of t.comments) {
        lines.push('', `- **${c.author}** (${c.createdAt}): ${c.body}`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}
