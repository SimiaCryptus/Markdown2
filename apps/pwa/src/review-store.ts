import {
  canonicalReviewDocumentSource,
  mergeReviews,
  parseReviewJson,
  REVIEW_BUNDLE_SCHEMA,
  REVIEW_SCHEMA,
  sha256Hex,
  type LoadedReview,
  type ReviewAnchor,
  type ReviewDocument,
  type ReviewKind,
  type ReviewStatus,
  type ReviewThread,
  type ReviewVerdict,
} from '@markdown2/core';
import { idbDelete, idbGet, idbSet } from './storage.js';

interface StoredLocalReviews {
  documentSha256: string;
  entries: LoadedReview[];
}

function uid(prefix: string): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}`;
}

/**
 * Manages document reviews across all three storage modes:
 * 1. Local IndexedDB drafts (`m2-store/reviews`)
 * 2. External `.m2review.json` sidecar files (export + peer import/merge)
 * 3. Embedded `rel="review"` resource blocks (parsed by the pipeline)
 */
export class ReviewManager {
  private currentHash = '';
  private localEntries: LoadedReview[] = [];
  private embeddedEntries: LoadedReview[] = [];

  async syncDocument(source: string, embedded: readonly LoadedReview[]): Promise<string> {
    const canonical = canonicalReviewDocumentSource(source);
    const hash = await sha256Hex(canonical);
    this.embeddedEntries = [...embedded];
    if (hash !== this.currentHash) {
      this.currentHash = hash;
      const stored = await idbGet<StoredLocalReviews>('reviews', hash);
      this.localEntries = stored?.entries ?? [];
    }
    return hash;
  }

  getDocumentHash(): string {
    return this.currentHash;
  }

  /** Merged view of embedded, imported, and local reviews with provenance badges. */
  getAll(): LoadedReview[] {
    const provenance = new Map<string, { source: LoadedReview['source']; sourceLabel?: string }>();
    for (const e of this.embeddedEntries) {
      provenance.set(e.review.reviewId, { source: 'embedded', ...(e.sourceLabel ? { sourceLabel: e.sourceLabel } : {}) });
    }
    for (const e of this.localEntries) {
      if (!provenance.has(e.review.reviewId)) {
        provenance.set(e.review.reviewId, { source: e.source, ...(e.sourceLabel ? { sourceLabel: e.sourceLabel } : {}) });
      }
    }
    const merged = mergeReviews(
      this.embeddedEntries.map((e) => e.review),
      this.localEntries.map((e) => e.review),
    );
    return merged.map((review) => {
      const p = provenance.get(review.reviewId) ?? { source: 'local' as const };
      return { review, source: p.source, ...(p.sourceLabel ? { sourceLabel: p.sourceLabel } : {}) };
    });
  }

  private async persist(): Promise<void> {
    if (!this.currentHash) return;
    await idbSet<StoredLocalReviews>('reviews', this.currentHash, {
      documentSha256: this.currentHash,
      entries: this.localEntries,
    });
  }

  async addThread(params: {
    reviewer: string;
    kind: ReviewKind;
    anchor: ReviewAnchor;
    body: string;
    suggestion?: string;
  }): Promise<ReviewThread> {
    const now = new Date().toISOString();
    let entry = this.localEntries.find((e) => e.source === 'local' && e.review.reviewer === params.reviewer);
    if (!entry) {
      const review: ReviewDocument = {
        schema: REVIEW_SCHEMA,
        reviewId: uid('rev'),
        reviewer: params.reviewer,
        createdAt: now,
        updatedAt: now,
        documentSha256: this.currentHash,
        verdict: 'commented',
        threads: [],
      };
      entry = { review, source: 'local' };
      this.localEntries.push(entry);
    }
    const thread: ReviewThread = {
      id: uid('th'),
      kind: params.kind,
      status: 'open',
      anchor: params.anchor,
      ...(params.suggestion !== undefined && params.suggestion !== '' ? { suggestion: params.suggestion } : {}),
      comments: [{ id: uid('c'), author: params.reviewer, createdAt: now, body: params.body }],
    };
    entry.review.threads.push(thread);
    entry.review.updatedAt = now;
    await this.persist();
    return thread;
  }

  async addReply(reviewId: string, threadId: string, author: string, body: string): Promise<void> {
    const now = new Date().toISOString();
    const target = this.ensureLocalCopy(reviewId);
    const thread = target.review.threads.find((t) => t.id === threadId);
    if (!thread) return;
    thread.comments.push({ id: uid('c'), author, createdAt: now, body });
    target.review.updatedAt = now;
    await this.persist();
  }

  async setThreadStatus(reviewId: string, threadId: string, status: ReviewStatus): Promise<void> {
    const target = this.ensureLocalCopy(reviewId);
    const thread = target.review.threads.find((t) => t.id === threadId);
    if (!thread) return;
    thread.status = status;
    target.review.updatedAt = new Date().toISOString();
    await this.persist();
  }

  async setVerdict(reviewId: string, verdict: ReviewVerdict): Promise<void> {
    const target = this.ensureLocalCopy(reviewId);
    target.review.verdict = verdict;
    target.review.updatedAt = new Date().toISOString();
    await this.persist();
  }

  private ensureLocalCopy(reviewId: string): LoadedReview {
    let entry = this.localEntries.find((e) => e.review.reviewId === reviewId);
    if (entry) return entry;
    const emb = this.embeddedEntries.find((e) => e.review.reviewId === reviewId);
    if (emb) {
      entry = {
        review: structuredClone(emb.review),
        source: 'local',
      };
      this.localEntries.push(entry);
      return entry;
    }
    throw new Error(`Review "${reviewId}" not found`);
  }

  /**
   * Parse and merge an external `.m2review.json` file from a peer.
   * Returns revision mismatch info so the caller can warn/confirm when hashes differ.
   */
  inspectImportJson(jsonText: string): { reviews: ReviewDocument[]; hashMismatch: boolean } {
    const reviews = parseReviewJson(jsonText);
    const hashMismatch =
      this.currentHash !== '' &&
      reviews.some((r) => r.documentSha256 !== '' && r.documentSha256 !== this.currentHash);
    return { reviews, hashMismatch };
  }

  async commitImportedReviews(reviews: readonly ReviewDocument[], filename: string): Promise<number> {
    const existingDocs = this.localEntries.map((e) => e.review);
    const merged = mergeReviews(existingDocs, reviews);
    const prevSource = new Map(this.localEntries.map((e) => [e.review.reviewId, e] as const));
    this.localEntries = merged.map((review) => {
      const prev = prevSource.get(review.reviewId);
      if (prev) return { ...prev, review };
      return { review, source: 'imported' as const, sourceLabel: filename };
    });
    await this.persist();
    return reviews.length;
  }

  /** Serialize active reviews for saving as an external `.m2review.json` file. */
  exportJson(reviewId?: string): { filename: string; json: string } {
    const all = this.getAll().map((e) => e.review);
    if (reviewId !== undefined) {
      const single = all.find((r) => r.reviewId === reviewId);
      if (!single) throw new Error(`Review "${reviewId}" not found`);
      const safeReviewer = single.reviewer.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'review';
      return {
        filename: `${safeReviewer}.m2review.json`,
        json: JSON.stringify(single, null, 2) + '\n',
      };
    }
    if (all.length === 1 && all[0]) {
      const safeReviewer = all[0].reviewer.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'review';
      return {
        filename: `${safeReviewer}.m2review.json`,
        json: JSON.stringify(all[0], null, 2) + '\n',
      };
    }
    const bundle = {
      schema: REVIEW_BUNDLE_SCHEMA,
      exportedAt: new Date().toISOString(),
      reviews: all,
    };
    return {
      filename: 'reviews.m2review.json',
      json: JSON.stringify(bundle, null, 2) + '\n',
    };
  }

  async clearLocalDrafts(): Promise<void> {
    this.localEntries = [];
    if (this.currentHash) await idbDelete('reviews', this.currentHash);
  }
}
