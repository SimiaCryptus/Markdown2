import type { LoadedReview, ReviewAnchor, ReviewThread } from '@markdown2/core';

export interface PreviewSelectionAnchor {
  anchor: ReviewAnchor;
  rect: DOMRect;
}

/**
 * Find the first DOM Range in `root` matching a thread's `TextQuoteSelector`,
 * avoiding closed shadow roots and iframes.
 */
function findQuoteRange(root: HTMLElement, quote: string): Range | null {
  if (!quote) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let combined = '';
  const offsets: number[] = [];
  let cur: Node | null;
  while ((cur = walker.nextNode()) !== null) {
    const t = cur as Text;
    if (!t.nodeValue) continue;
    offsets.push(combined.length);
    nodes.push(t);
    combined += t.nodeValue;
  }
  const idx = combined.indexOf(quote);
  if (idx < 0) return null;
  const endIdx = idx + quote.length;

  let startNode: Text | null = null;
  let startOff = 0;
  let endNode: Text | null = null;
  let endOff = 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const s = offsets[i]!;
    const e = s + (n.nodeValue?.length ?? 0);
    if (startNode === null && idx >= s && idx <= e) {
      startNode = n;
      startOff = idx - s;
    }
    if (endIdx >= s && endIdx <= e) {
      endNode = n;
      endOff = endIdx - s;
      break;
    }
  }
  if (!startNode || !endNode) return null;
  const range = document.createRange();
  range.setStart(startNode, startOff);
  range.setEnd(endNode, endOff);
  return range;
}

/**
 * Highlight anchored review threads inside `#preview` using the CSS Custom
 * Highlight API (zero DOM mutation inside prose/tables/resources).
 */
export function paintReviewHighlights(preview: HTMLElement, reviews: readonly LoadedReview[]): Set<string> {
  const detachedIds = new Set<string>();
  const openRanges: Range[] = [];
  const resolvedRanges: Range[] = [];

  for (const el of preview.querySelectorAll('[data-m2-reviewed]')) {
    el.removeAttribute('data-m2-reviewed');
  }

  for (const entry of reviews) {
    for (const thread of entry.review.threads) {
      let matched = false;
      if (thread.anchor.nodeId) {
        const resEl = preview.querySelector<HTMLElement>(`md2-resource[data-m2-id="${CSS.escape(thread.anchor.nodeId)}"]`);
        if (resEl) {
          resEl.setAttribute('data-m2-reviewed', thread.status);
          matched = true;
        }
      }
      if (!matched && thread.anchor.quote?.exact) {
        const r = findQuoteRange(preview, thread.anchor.quote.exact);
        if (r) {
          if (thread.status === 'open') openRanges.push(r);
          else resolvedRanges.push(r);
          matched = true;
        }
      }
      if (!matched) detachedIds.add(thread.id);
    }
  }

  const hlRegistry = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined)?.highlights;
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (hlRegistry && HighlightCtor) {
    if (openRanges.length > 0) hlRegistry.set('m2-review-open', new HighlightCtor(...openRanges));
    else hlRegistry.delete('m2-review-open');
    if (resolvedRanges.length > 0) hlRegistry.set('m2-review-resolved', new HighlightCtor(...resolvedRanges));
    else hlRegistry.delete('m2-review-resolved');
  }
  return detachedIds;
}

/** Build a composite `ReviewAnchor` from the user's current text selection in `#preview`. */
export function capturePreviewSelection(preview: HTMLElement): PreviewSelectionAnchor | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!preview.contains(range.commonAncestorContainer)) return null;
  const exact = sel.toString().trim();
  if (exact.length < 2) return null;

  const containerEl =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;
  const lineEl = containerEl?.closest<HTMLElement>('[data-m2-line]');
  const lineStart = lineEl ? Number.parseInt(lineEl.dataset.m2Line ?? '', 10) : undefined;
  const resEl = containerEl?.closest<HTMLElement>('md2-resource[data-m2-id]');

  const blockText = (lineEl ?? preview).textContent ?? '';
  const pos = blockText.indexOf(exact);
  const prefix = pos > 0 ? blockText.slice(Math.max(0, pos - 32), pos) : undefined;
  const suffix =
    pos >= 0 && pos + exact.length < blockText.length
      ? blockText.slice(pos + exact.length, pos + exact.length + 32)
      : undefined;

  return {
    anchor: {
      ...(resEl?.dataset.m2Id ? { nodeId: resEl.dataset.m2Id } : { nodeId: null }),
      ...(lineStart !== undefined && Number.isFinite(lineStart) ? { lineStart } : {}),
      quote: {
        exact,
        ...(prefix ? { prefix } : {}),
        ...(suffix ? { suffix } : {}),
      },
    },
    rect: range.getBoundingClientRect(),
  };
}

/**
 * Mount a closed Shadow DOM floating "Add Review Note" pill above `#preview`
 * selections so document CSS can never restyle or spoof the review trigger.
 */
export function installReviewSelectionTrigger(
  preview: HTMLElement,
  onTrigger: (anchor: ReviewAnchor) => void,
): () => void {
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.zIndex = '60';
  host.style.display = 'none';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    button {
      font: 500 12px/1 system-ui, sans-serif;
      padding: 6px 10px;
      border-radius: 6px;
      border: 1px solid rgba(255,255,255,0.2);
      background: #1c1a24;
      color: #f4f2f8;
      box-shadow: 0 4px 12px rgba(0,0,0,0.35);
      cursor: pointer;
    }
    button:hover { background: #2f2b3d; }
  `;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = '+ Review note';
  shadow.append(style, btn);
  document.body.append(host);

  let pending: ReviewAnchor | null = null;
  const hide = () => {
    host.style.display = 'none';
    pending = null;
  };

  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', () => {
    if (!pending) return;
    const anchor = pending;
    hide();
    window.getSelection()?.removeAllRanges();
    onTrigger(anchor);
  });

  const onMouseUp = () => {
    const captured = capturePreviewSelection(preview);
    if (!captured) {
      hide();
      return;
    }
    pending = captured.anchor;
    host.style.left = `${Math.max(8, Math.min(window.innerWidth - 130, captured.rect.left))}px`;
    host.style.top = `${Math.max(8, captured.rect.top - 36)}px`;
    host.style.display = 'block';
  };

  const onMouseDown = (e: MouseEvent) => {
    if (e.target !== host) hide();
  };

  preview.addEventListener('mouseup', onMouseUp);
  document.addEventListener('mousedown', onMouseDown);
  return () => {
    preview.removeEventListener('mouseup', onMouseUp);
    document.removeEventListener('mousedown', onMouseDown);
    host.remove();
  };
}

/** Scroll `#preview` to a review thread's anchor if present. */
export function scrollPreviewToThread(preview: HTMLElement, thread: ReviewThread): void {
  if (thread.anchor.nodeId) {
    const el = preview.querySelector<HTMLElement>(`md2-resource[data-m2-id="${CSS.escape(thread.anchor.nodeId)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
  }
  if (thread.anchor.lineStart !== undefined) {
    const el = preview.querySelector<HTMLElement>(`[data-m2-line="${thread.anchor.lineStart}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
  }
  if (thread.anchor.quote?.exact) {
    const r = findQuoteRange(preview, thread.anchor.quote.exact);
    const parent = r?.startContainer.parentElement;
    if (parent) parent.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}
