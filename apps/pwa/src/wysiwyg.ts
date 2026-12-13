import {
  buildResourceMarkdown,
  deleteBlockSpan,
  detectBlockShortcut,
  detectEnterShortcut,
  findBlockAtLine,
  formatFencedCode,
  insertBlockAfter,
  moveBlockSpan,
  RESOURCE_TEMPLATES,
  scanSourceBlocks,
  serializeBlockElement,
  spliceSourceLines,
  type ResourceBlockSpan,
  type SourceBlockSpan,
} from './wysiwyg-serializer.js';
import type { ResourceBlockSpec } from './transforms.js';

/**
 * Interactive WYSIWYG editor controller for Markdown2 `#preview`.
 *
 * Operates directly on the rendered M2SS page surface so document styles,
 * themes, and sandboxed visualizations remain live while prose, lists, tables,
 * headings, code fences, and Markdown2 `<<<TOKEN` resources are edited in place.
 */

export interface LinkPromptRequest {
  text: string;
  href: string;
}

export interface LinkPromptResult {
  text: string;
  href: string;
}

export interface FenceEditRequest {
  lang: string;
  body: string;
  isNew?: boolean;
}

export interface FenceEditResult {
  lang: string;
  body: string;
}

export interface ResourceEditRequest {
  isNew: boolean;
  type: string;
  token: string;
  title: string;
  rel: string;
  encoding: string;
  wrapped: boolean;
  payload: string;
  /** True when the payload is encoded (e.g. age/gzip/base64) and edited raw. */
  encoded: boolean;
}

export interface ResourceEditResult {
  spec: ResourceBlockSpec;
}

export interface WysiwygOptions {
  preview: HTMLElement;
  toolbarHost: HTMLElement;
  getSource: () => string;
  /**
   * Called for live in-place edits inside a single block.
   * Updates Monaco source without wiping `#preview.innerHTML` so caret stays intact.
   */
  onInlineSync: (nextSource: string, startLine: number, endLine: number, replacement: string) => void;
  /**
   * Called for structural edits (block split, conversion, insert, delete, move, resource/fence edit)
   * that require a full re-render. Returns a promise resolving after `#preview` is re-rendered.
   */
  onStructuralEdit: (nextSource: string, focusLine?: number, caretAtEnd?: boolean) => Promise<void>;
  onUndo: () => void;
  onRedo: () => void;
  onStatus: (message: string, sticky?: boolean) => void;
  askLink: (req: LinkPromptRequest) => Promise<LinkPromptResult | null>;
  askFenceEdit: (req: FenceEditRequest) => Promise<FenceEditResult | null>;
  askResourceEdit: (req: ResourceEditRequest) => Promise<ResourceEditResult | null>;
}

export interface WysiwygController {
  isEnabled(): boolean;
  setEnabled(on: boolean): void;
  /** Re-decorate `#preview` after a pipeline render. */
  decorate(): void;
  /** Focus a rendered block by its 0-based `data-m2-line`. */
  focusBlockAtLine(line0: number, atEnd?: boolean): void;
  /** Flush any pending debounced inline edit to source immediately. */
  flush(): void;
  /** True if `target` belongs to the WYSIWYG toolbar or an editable preview block. */
  containsTarget(target: EventTarget | null): boolean;
}

// Closed-shadow-DOM styles for per-block controls (immune to document author CSS)
const cardBarSheet = new CSSStyleSheet();
cardBarSheet.replaceSync(`
:host {
  all: initial;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem;
  padding: 0.25rem 0.45rem;
  margin-bottom: 0.35rem;
  border-radius: 7px;
  border: 1px solid var(--rule, #e0d7c7);
  background: var(--surface, #fbf8f2);
  color: var(--text, #25222c);
  font: 500 0.72rem/1.2 var(--sans, system-ui, sans-serif);
  user-select: none;
}
.badge {
  font-weight: 600;
  color: var(--muted, #706979);
  margin-right: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 32ch;
}
.badge b {
  color: var(--text, #25222c);
}
button {
  appearance: none;
  border: 1px solid var(--rule, #e0d7c7);
  background: var(--paper, #fff);
  color: inherit;
  font: 600 0.7rem/1 var(--sans, system-ui, sans-serif);
  padding: 0.28rem 0.5rem;
  border-radius: 5px;
  cursor: pointer;
}
button:hover {
  border-color: var(--gold, #b0802a);
  background: var(--gold-soft, #f5ecd8);
}
button.primary {
  background: var(--teal, #0f6b5f);
  border-color: var(--teal, #0f6b5f);
  color: var(--on-teal, #fff);
}
button.primary:hover {
  filter: brightness(1.08);
}
button.danger:hover {
  border-color: var(--vermilion, #c0392b);
  background: var(--vermilion-soft, #fdecea);
  color: var(--vermilion, #c0392b);
}
@media print { :host { display: none; } }
`);

function makeShadowBar(tag: string): [HTMLElement, ShadowRoot] {
  const host = document.createElement(tag);
  host.setAttribute('data-wysiwyg-ui', 'true');
  host.setAttribute('contenteditable', 'false');
  const root = host.attachShadow({ mode: 'closed' });
  root.adoptedStyleSheets = [cardBarSheet];
  return [host, root];
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const decoder = new TextDecoder();

/** Place caret at the start or end of an editable element. */
function placeCaret(target: HTMLElement, atEnd = false): void {
  target.focus({ preventScroll: false });
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(target);
  range.collapse(!atEnd);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Check if the selection caret is at the very start (offset 0) of `root`. */
function isCaretAtStart(root: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return false;
  const pre = document.createRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.startContainer, range.startOffset);
  return pre.toString().length === 0;
}

/** Split an editable element's contents at the current caret into before & after fragments. */
function splitElementAtCaret(root: HTMLElement): { before: HTMLElement; after: HTMLElement } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;

  const beforeRange = document.createRange();
  beforeRange.selectNodeContents(root);
  beforeRange.setEnd(range.startContainer, range.startOffset);

  const afterRange = document.createRange();
  afterRange.selectNodeContents(root);
  afterRange.setStart(range.endContainer, range.endOffset);

  const tag = root.tagName.toLowerCase();
  const before = document.createElement(tag);
  before.append(beforeRange.cloneContents());
  const after = document.createElement('p');
  after.append(afterRange.cloneContents());
  return { before, after };
}

/** Wrap or unwrap the current selection with an inline tag (e.g. `code`, `del`). */
function toggleInlineTag(root: HTMLElement, tagName: 'code' | 'del' | 'strong' | 'em'): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return false;

  // Check if selection is already inside `tagName`
  const ancestor =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  const existing = ancestor?.closest(tagName);
  if (existing && root.contains(existing)) {
    const parent = existing.parentNode;
    if (!parent) return false;
    const frag = document.createDocumentFragment();
    while (existing.firstChild) frag.appendChild(existing.firstChild);
    parent.replaceChild(frag, existing);
    return true;
  }

  if (range.collapsed) return false;
  const wrapper = document.createElement(tagName);
  try {
    range.surroundContents(wrapper);
  } catch {
    const frag = range.extractContents();
    wrapper.appendChild(frag);
    range.insertNode(wrapper);
  }
  const nextRange = document.createRange();
  nextRange.selectNodeContents(wrapper);
  sel.removeAllRanges();
  sel.addRange(nextRange);
  return true;
}

export function createWysiwygController(opts: WysiwygOptions): WysiwygController {
  let enabled = false;
  let blocks: SourceBlockSpan[] = [];
  let activeBlockEl: HTMLElement | null = null;
  let activeLine: number | null = null;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSyncEl: HTMLElement | null = null;
  let resMenuOpen = false;

  // ---------------------------------------------------------------- toolbar
  const toolbar = el('div', 'wysiwyg-toolbar');
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Visual editing toolbar');
  toolbar.setAttribute('data-wysiwyg-ui', 'true');

  const blockSelect = el('select', 'wt-select');
  blockSelect.setAttribute('aria-label', 'Block format');
  const blockOptions: [string, string][] = [
    ['p', 'Paragraph'],
    ['h1', 'Heading 1'],
    ['h2', 'Heading 2'],
    ['h3', 'Heading 3'],
    ['h4', 'Heading 4'],
    ['blockquote', 'Quote'],
  ];
  for (const [val, label] of blockOptions) {
    const o = el('option', undefined, label);
    o.value = val;
    blockSelect.append(o);
  }

  const fmtButtons = new Map<string, HTMLButtonElement>();
  function makeToolBtn(
    id: string,
    label: string,
    title: string,
    onClick: () => void,
    extraClass?: string,
  ): HTMLButtonElement {
    const b = el('button', extraClass ? `wt-btn ${extraClass}` : 'wt-btn', label);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    // Keep text selection in `#preview` intact when clicking formatting buttons
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });
    b.addEventListener('click', (e) => {
      e.preventDefault();
      onClick();
    });
    fmtButtons.set(id, b);
    return b;
  }

  function makeSep(): HTMLSpanElement {
    const s = el('span', 'wt-sep');
    s.setAttribute('aria-hidden', 'true');
    return s;
  }

  // Resource dropdown menu inside toolbar
  const resWrap = el('div', 'wt-menu-wrap');
  const resBtn = el('button', 'wt-btn wt-accent', '+ Resource ▾');
  resBtn.type = 'button';
  resBtn.title = 'Insert Markdown2 resource block';
  resBtn.setAttribute('aria-haspopup', 'menu');
  resBtn.setAttribute('aria-expanded', 'false');
  const resMenu = el('div', 'wt-menu');
  resMenu.setAttribute('role', 'menu');
  resMenu.hidden = true;

  function closeResMenu(): void {
    resMenuOpen = false;
    resMenu.hidden = true;
    resBtn.setAttribute('aria-expanded', 'false');
  }

  for (const tpl of RESOURCE_TEMPLATES) {
    const item = el('button', 'wt-menu-item');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.append(el('span', 'wt-menu-title', tpl.label), el('span', 'wt-menu-sub', tpl.description));
    item.addEventListener('click', () => {
      closeResMenu();
      void insertResourceFromTemplate(tpl.spec, tpl.id === 'plain');
    });
    resMenu.append(item);
  }

  resBtn.addEventListener('mousedown', (e) => e.preventDefault());
  resBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    resMenuOpen = !resMenuOpen;
    resMenu.hidden = !resMenuOpen;
    resBtn.setAttribute('aria-expanded', String(resMenuOpen));
  });
  resWrap.append(resBtn, resMenu);

  toolbar.append(
    blockSelect,
    makeSep(),
    makeToolBtn('bold', 'B', 'Bold (Mod+B)', () => applyInlineFormat('strong'), 'wt-bold'),
    makeToolBtn('italic', 'I', 'Italic (Mod+I)', () => applyInlineFormat('em'), 'wt-italic'),
    makeToolBtn('strike', 'S', 'Strikethrough (Mod+Shift+X)', () => applyInlineFormat('del'), 'wt-strike'),
    makeToolBtn('code', '</>', 'Inline code (Mod+E)', () => applyInlineFormat('code'), 'wt-mono'),
    makeToolBtn('link', 'Link', 'Insert or edit link (Mod+K)', () => void applyLink()),
    makeSep(),
    makeToolBtn('ul', '• List', 'Bullet list', () => void insertOrConvertBlock('ul')),
    makeToolBtn('ol', '1. List', 'Ordered list', () => void insertOrConvertBlock('ol')),
    makeToolBtn('table', 'Table', 'Insert table', () => void insertNewMarkdown('| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Cell 1 | Cell 2 | Cell 3 |\n| Cell 4 | Cell 5 | Cell 6 |')),
    makeToolBtn('fence', 'Code', 'Insert fenced code block', () => void insertNewFence()),
    makeToolBtn('hr', '—', 'Insert horizontal rule', () => void insertNewMarkdown('---')),
    makeSep(),
    resWrap,
    makeSep(),
    makeToolBtn('up', '↑', 'Move block up', () => void moveActiveBlock(-1)),
    makeToolBtn('down', '↓', 'Move block down', () => void moveActiveBlock(1)),
    makeToolBtn('del', '✕', 'Delete block', () => void deleteActiveBlock(), 'wt-danger'),
    makeSep(),
    makeToolBtn('undo', '↶', 'Undo (Mod+Z)', () => {
      flush();
      opts.onUndo();
    }),
    makeToolBtn('redo', '↷', 'Redo (Mod+Shift+Z)', () => {
      flush();
      opts.onRedo();
    }),
  );

  blockSelect.addEventListener('change', () => {
    const val = blockSelect.value;
    if (val === 'p' || val === 'h1' || val === 'h2' || val === 'h3' || val === 'h4' || val === 'blockquote') {
      void convertActiveBlock(val);
    }
  });

  opts.toolbarHost.replaceChildren(toolbar);
  opts.toolbarHost.hidden = true;

  // Close resource menu on outside click
  document.addEventListener('pointerdown', (e) => {
    if (resMenuOpen && e.target instanceof Node && !resWrap.contains(e.target)) {
      closeResMenu();
    }
  });

  // ---------------------------------------------------------------- sync helpers

  function getActiveSpan(): { span: SourceBlockSpan; index: number } | null {
    if (activeLine === null) return null;
    const idx = blocks.findIndex((b) => b.startLine === activeLine);
    if (idx >= 0) return { span: blocks[idx]!, index: idx };
    const found = findBlockAtLine(blocks, activeLine);
    if (!found) return null;
    return { span: found, index: blocks.indexOf(found) };
  }

  function shiftLineAttributesAfter(afterLine: number, delta: number): void {
    if (delta === 0) return;
    for (const b of blocks) {
      if (b.startLine > afterLine) {
        b.startLine += delta;
        b.endLine += delta;
        if (b.kind === 'resource') {
          b.outerStartLine += delta;
          b.outerEndLine += delta;
        }
      }
    }
    for (const node of opts.preview.querySelectorAll<HTMLElement>('[data-m2-line]')) {
      if (node.closest('md2-resource') && node.tagName.toLowerCase() !== 'md2-resource') continue;
      const line = Number(node.dataset.m2Line);
      if (Number.isFinite(line) && line > afterLine) {
        node.dataset.m2Line = String(line + delta);
      }
    }
  }

  function syncElementNow(blockEl: HTMLElement): void {
    clearTimeout(syncTimer);
    syncTimer = undefined;
    pendingSyncEl = null;

    const line = Number(blockEl.dataset.m2Line);
    if (!Number.isFinite(line)) return;
    const span = findBlockAtLine(blocks, line);
    if (!span || span.kind === 'resource') return;

    const md = serializeBlockElement(blockEl);
    const src = opts.getSource();
    const { text: nextSource, lineDelta } = spliceSourceLines(src, span.startLine, span.endLine, md);
    if (nextSource === src) return;

    const oldEnd = span.endLine;
    span.endLine += lineDelta;
    shiftLineAttributesAfter(span.startLine, lineDelta);
    opts.onInlineSync(nextSource, span.startLine, oldEnd, md);
  }

  function scheduleSync(blockEl: HTMLElement): void {
    pendingSyncEl = blockEl;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      if (pendingSyncEl) syncElementNow(pendingSyncEl);
    }, 120);
  }

  function flush(): void {
    if (pendingSyncEl) {
      syncElementNow(pendingSyncEl);
    }
  }

  // ---------------------------------------------------------------- toolbar state reflection

  function updateToolbarState(): void {
    if (!enabled) return;
    const sel = window.getSelection();
    const anchor = sel?.anchorNode ?? null;
    const elNode = anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as Element) : anchor?.parentElement;

    const setPressed = (id: string, on: boolean): void => {
      fmtButtons.get(id)?.setAttribute('aria-pressed', String(on));
    };

    if (elNode && opts.preview.contains(elNode)) {
      setPressed('bold', elNode.closest('strong, b') !== null);
      setPressed('italic', elNode.closest('em, i') !== null);
      setPressed('strike', elNode.closest('del, s, strike') !== null);
      setPressed('code', elNode.closest('code') !== null);
      setPressed('link', elNode.closest('a[href]') !== null);
    } else {
      setPressed('bold', false);
      setPressed('italic', false);
      setPressed('strike', false);
      setPressed('code', false);
      setPressed('link', false);
    }

    if (activeBlockEl) {
      const tag = activeBlockEl.tagName.toLowerCase();
      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'blockquote' || tag === 'p') {
        blockSelect.value = tag;
      } else {
        blockSelect.value = 'p';
      }
    }
  }

  document.addEventListener('selectionchange', () => {
    if (!enabled) return;
    const sel = window.getSelection();
    const node = sel?.anchorNode;
    if (node && opts.preview.contains(node)) {
      const block = findEditableBlockEl(node);
      if (block) setActiveBlock(block);
      updateToolbarState();
    }
  });

  function setActiveBlock(blockEl: HTMLElement | null): void {
    if (activeBlockEl && activeBlockEl !== blockEl) {
      activeBlockEl.classList.remove('m2-wysiwyg-active');
    }
    activeBlockEl = blockEl;
    if (blockEl) {
      blockEl.classList.add('m2-wysiwyg-active');
      const line = Number(blockEl.dataset.m2Line);
      activeLine = Number.isFinite(line) ? line : null;
    } else {
      activeLine = null;
    }
    updateToolbarState();
  }

  function findEditableBlockEl(node: Node | null): HTMLElement | null {
    if (!node) return null;
    const start = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    if (!start) return null;
    const found = start.closest<HTMLElement>('[data-wysiwyg-block]');
    if (!found || !opts.preview.contains(found)) return null;
    return found;
  }

  // ---------------------------------------------------------------- formatting & block actions

  function applyInlineFormat(tag: 'strong' | 'em' | 'del' | 'code'): void {
    if (!activeBlockEl || !activeBlockEl.isContentEditable) {
      // Check if selection is inside an editable table cell
      const sel = window.getSelection();
      const cell =
        sel?.anchorNode instanceof Element
          ? sel.anchorNode.closest<HTMLElement>('td[contenteditable], th[contenteditable]')
          : sel?.anchorNode?.parentElement?.closest<HTMLElement>('td[contenteditable], th[contenteditable]');
      if (cell && activeBlockEl?.contains(cell)) {
        if (toggleInlineTag(cell, tag)) {
          syncElementNow(activeBlockEl);
          updateToolbarState();
        }
      }
      return;
    }
    if (toggleInlineTag(activeBlockEl, tag)) {
      syncElementNow(activeBlockEl);
      updateToolbarState();
    } else {
      opts.onStatus('Select text to format');
    }
  }

  async function applyLink(): Promise<void> {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      opts.onStatus('Place cursor or select text inside a block first');
      return;
    }
    const range = sel.getRangeAt(0).cloneRange();
    const block = findEditableBlockEl(range.commonAncestorContainer);
    if (!block) {
      opts.onStatus('Place cursor or select text inside a block first');
      return;
    }

    const anchorEl =
      (range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as Element)
        : range.commonAncestorContainer.parentElement
      )?.closest('a') ?? null;

    const defaultText = anchorEl ? (anchorEl.textContent ?? '') : range.toString();
    const defaultHref = anchorEl?.getAttribute('href') ?? 'https://';
    const result = await opts.askLink({ text: defaultText, href: defaultHref });
    if (!result) return;

    if (anchorEl && block.contains(anchorEl)) {
      if (result.href.trim() === '') {
        const txt = document.createTextNode(result.text || anchorEl.textContent || '');
        anchorEl.replaceWith(txt);
      } else {
        anchorEl.setAttribute('href', result.href.trim());
        anchorEl.textContent = result.text || result.href.trim();
      }
    } else if (result.href.trim() !== '') {
      const a = document.createElement('a');
      a.setAttribute('href', result.href.trim());
      a.setAttribute('rel', 'noopener noreferrer nofollow');
      a.textContent = result.text || result.href.trim();
      range.deleteContents();
      range.insertNode(a);
    }
    syncElementNow(block);
    updateToolbarState();
  }

  async function convertActiveBlock(target: 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'blockquote'): Promise<void> {
    flush();
    const active = getActiveSpan();
    if (!active || active.span.kind === 'resource' || !activeBlockEl) {
      const prefix =
        target === 'h1'
          ? '# '
          : target === 'h2'
            ? '## '
            : target === 'h3'
              ? '### '
              : target === 'h4'
                ? '#### '
                : target === 'blockquote'
                  ? '> '
                  : '';
      await insertNewMarkdown(`${prefix}New text`);
      return;
    }
    const rawMd = serializeBlockElement(activeBlockEl);
    // Strip existing heading / quote prefix
    const plain = rawMd
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/gm, '')
      .trim();
    let nextMd = plain;
    if (target === 'h1') nextMd = `# ${plain}`;
    else if (target === 'h2') nextMd = `## ${plain}`;
    else if (target === 'h3') nextMd = `### ${plain}`;
    else if (target === 'h4') nextMd = `#### ${plain}`;
    else if (target === 'blockquote') {
      nextMd = plain
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
    }

    const src = opts.getSource();
    const { text } = spliceSourceLines(src, active.span.startLine, active.span.endLine, nextMd);
    await opts.onStructuralEdit(text, active.span.startLine, true);
  }

  async function insertOrConvertBlock(kind: 'ul' | 'ol'): Promise<void> {
    flush();
    const active = getActiveSpan();
    if (active && active.span.kind === 'paragraph' && activeBlockEl) {
      const text = serializeBlockElement(activeBlockEl).trim();
      const md = kind === 'ul' ? `- ${text || 'List item'}` : `1. ${text || 'List item'}`;
      const res = spliceSourceLines(opts.getSource(), active.span.startLine, active.span.endLine, md);
      await opts.onStructuralEdit(res.text, active.span.startLine, true);
      return;
    }
    await insertNewMarkdown(kind === 'ul' ? '- First item\n- Second item' : '1. First item\n2. Second item');
  }

  async function insertNewMarkdown(md: string, afterLineOverride?: number): Promise<void> {
    flush();
    const src = opts.getSource();
    let afterEnd = afterLineOverride;
    if (afterEnd === undefined) {
      const active = getActiveSpan();
      if (active) {
        afterEnd = active.span.kind === 'resource' ? active.span.outerEndLine : active.span.endLine;
      } else {
        const last = blocks[blocks.length - 1];
        afterEnd = last ? (last.kind === 'resource' ? last.outerEndLine : last.endLine) : -1;
      }
    }
    const { text, insertedStartLine } = insertBlockAfter(src, afterEnd, md);
    await opts.onStructuralEdit(text, insertedStartLine, false);
  }

  async function insertNewFence(afterLineOverride?: number): Promise<void> {
    flush();
    const res = await opts.askFenceEdit({ lang: 'text', body: '', isNew: true });
    if (!res) return;
    await insertNewMarkdown(formatFencedCode(res.lang, res.body), afterLineOverride);
  }

  async function insertResourceFromTemplate(spec: ResourceBlockSpec, alwaysPrompt: boolean): Promise<void> {
    flush();
    let finalSpec = spec;
    if (alwaysPrompt) {
      const res = await opts.askResourceEdit({
        isNew: true,
        type: spec.type,
        token: spec.token ?? 'RES',
        title: spec.title ?? '',
        rel: spec.rel ?? 'inline',
        encoding: spec.encoding ?? 'utf-8',
        wrapped: spec.wrapped ?? false,
        payload: spec.payload,
        encoded: false,
      });
      if (!res) return;
      finalSpec = res.spec;
    }
    const md = buildResourceMarkdown(finalSpec);
    await insertNewMarkdown(md);
    opts.onStatus(`Inserted ${finalSpec.type} resource`);
  }

  async function editFenceBlock(span: SourceBlockSpan): Promise<void> {
    if (span.kind !== 'fence') return;
    flush();
    const res = await opts.askFenceEdit({
      lang: span.fenceInfo ?? '',
      body: span.fenceBody ?? '',
      isNew: false,
    });
    if (!res) return;
    const md = formatFencedCode(res.lang, res.body);
    const spliced = spliceSourceLines(opts.getSource(), span.startLine, span.endLine, md);
    await opts.onStructuralEdit(spliced.text, span.startLine, false);
    opts.onStatus('Updated code block');
  }

  async function editResourceBlock(span: ResourceBlockSpan): Promise<void> {
    flush();
    const node = span.node;
    const enc = node.resource.encoding.join(' ');
    const encoded = enc !== '' && enc !== 'utf-8';
    const res = await opts.askResourceEdit({
      isNew: false,
      type: node.resource.type ?? 'text/plain',
      token: node.token ?? 'RES',
      title: node.resource.attributes.get('title') ?? '',
      rel: node.rel,
      encoding: enc || 'utf-8',
      wrapped: span.wrapped,
      payload: decoder.decode(node.resource.payload),
      encoded,
    });
    if (!res) return;
    const md = buildResourceMarkdown(res.spec);
    const spliced = spliceSourceLines(opts.getSource(), span.outerStartLine, span.outerEndLine, md);
    await opts.onStructuralEdit(spliced.text, span.outerStartLine, false);
    opts.onStatus('Updated resource block');
  }

  async function moveBlock(span: SourceBlockSpan, dir: -1 | 1): Promise<void> {
    flush();
    const idx = blocks.findIndex((b) => b.startLine === span.startLine);
    if (idx < 0) return;
    const moved = moveBlockSpan(opts.getSource(), blocks, idx, dir);
    if (!moved) {
      opts.onStatus(dir < 0 ? 'Already at top of document' : 'Already at bottom of document');
      return;
    }
    await opts.onStructuralEdit(moved.text, moved.newStartLine, false);
  }

  async function moveActiveBlock(dir: -1 | 1): Promise<void> {
    const active = getActiveSpan();
    if (!active) {
      opts.onStatus('Select a block to move');
      return;
    }
    await moveBlock(active.span, dir);
  }

  async function deleteBlock(span: SourceBlockSpan): Promise<void> {
    flush();
    const lo = span.kind === 'resource' ? span.outerStartLine : span.startLine;
    const hi = span.kind === 'resource' ? span.outerEndLine : span.endLine;
    const next = deleteBlockSpan(opts.getSource(), lo, hi);
    await opts.onStructuralEdit(next, Math.max(0, lo - 1), false);
    opts.onStatus('Deleted block');
  }

  async function deleteActiveBlock(): Promise<void> {
    const active = getActiveSpan();
    if (!active) {
      opts.onStatus('Select a block to delete');
      return;
    }
    await deleteBlock(active.span);
  }

  // ---------------------------------------------------------------- table editing helpers

  function mutateTable(tableEl: HTMLElement, fn: (table: HTMLTableElement) => void): void {
    if (!(tableEl instanceof HTMLTableElement)) return;
    fn(tableEl);
    // Ensure all cells remain editable
    for (const cell of tableEl.querySelectorAll<HTMLElement>('th, td')) {
      cell.contentEditable = 'true';
    }
    syncElementNow(tableEl);
  }

  function addTableRow(tableEl: HTMLElement): void {
    mutateTable(tableEl, (table) => {
      const tbody = table.tBodies[0] ?? table.createTBody();
      const cols = table.rows[0]?.cells.length ?? 2;
      const tr = tbody.insertRow();
      for (let i = 0; i < cols; i++) {
        const td = tr.insertCell();
        td.textContent = '';
        td.contentEditable = 'true';
      }
      const first = tr.cells[0];
      if (first) placeCaret(first, false);
    });
  }

  function removeTableRow(tableEl: HTMLElement): void {
    mutateTable(tableEl, (table) => {
      const tbody = table.tBodies[0];
      if (!tbody || tbody.rows.length <= 1) {
        opts.onStatus('Table must keep at least one body row');
        return;
      }
      tbody.deleteRow(tbody.rows.length - 1);
    });
  }

  function addTableCol(tableEl: HTMLElement): void {
    mutateTable(tableEl, (table) => {
      for (let r = 0; r < table.rows.length; r++) {
        const row = table.rows[r]!;
        const isHeader = row.parentElement?.tagName.toLowerCase() === 'thead' || r === 0;
        const cell = document.createElement(isHeader ? 'th' : 'td');
        cell.textContent = isHeader ? `Col ${row.cells.length + 1}` : '';
        cell.contentEditable = 'true';
        row.appendChild(cell);
      }
    });
  }

  function removeTableCol(tableEl: HTMLElement): void {
    mutateTable(tableEl, (table) => {
      const cols = table.rows[0]?.cells.length ?? 0;
      if (cols <= 1) {
        opts.onStatus('Table must keep at least one column');
        return;
      }
      for (let r = 0; r < table.rows.length; r++) {
        table.rows[r]?.deleteCell(cols - 1);
      }
    });
  }

  // ---------------------------------------------------------------- preview event delegation

  opts.preview.addEventListener('focusin', (e) => {
    if (!enabled) return;
    const block = findEditableBlockEl(e.target as Node);
    if (block) setActiveBlock(block);
  });

  opts.preview.addEventListener('input', (e) => {
    if (!enabled) return;
    const block = findEditableBlockEl(e.target as Node);
    if (!block) return;

    // Live Markdown typing shortcuts in paragraphs (`# `, `- `, `1. `, `> `)
    if (block.tagName.toLowerCase() === 'p') {
      const sc = detectBlockShortcut(block.textContent ?? '');
      if (sc) {
        const line = Number(block.dataset.m2Line);
        const span = Number.isFinite(line) ? findBlockAtLine(blocks, line) : null;
        if (span && span.kind === 'paragraph') {
          let nextMd = '';
          if (sc.kind === 'heading') nextMd = `${'#'.repeat(sc.level)} ${sc.remainder}`;
          else if (sc.kind === 'ul') nextMd = `- ${sc.remainder}`;
          else if (sc.kind === 'ol') nextMd = `${sc.start}. ${sc.remainder}`;
          else if (sc.kind === 'blockquote') nextMd = `> ${sc.remainder}`;
          if (nextMd !== '') {
            clearTimeout(syncTimer);
            pendingSyncEl = null;
            const spliced = spliceSourceLines(opts.getSource(), span.startLine, span.endLine, nextMd);
            void opts.onStructuralEdit(spliced.text, span.startLine, true);
            return;
          }
        }
      }
    }

    scheduleSync(block);
  });

  opts.preview.addEventListener('keydown', (e) => {
    if (!enabled) return;
    const block = findEditableBlockEl(e.target as Node);
    if (!block) return;

    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    // Formatting shortcuts
    if (mod && !e.altKey) {
      if (!e.shiftKey && key === 'b') {
        e.preventDefault();
        applyInlineFormat('strong');
        return;
      }
      if (!e.shiftKey && key === 'i') {
        e.preventDefault();
        applyInlineFormat('em');
        return;
      }
      if (!e.shiftKey && key === 'e') {
        e.preventDefault();
        applyInlineFormat('code');
        return;
      }
      if (e.shiftKey && key === 'x') {
        e.preventDefault();
        applyInlineFormat('del');
        return;
      }
      if (!e.shiftKey && key === 'k') {
        e.preventDefault();
        void applyLink();
        return;
      }
      if (!e.shiftKey && key === 'z') {
        e.preventDefault();
        flush();
        opts.onUndo();
        return;
      }
      if ((e.shiftKey && key === 'z') || (!e.shiftKey && key === 'y')) {
        e.preventDefault();
        flush();
        opts.onRedo();
        return;
      }
    }

    const tag = block.tagName.toLowerCase();

    // Table cell Tab / Enter navigation
    if (tag === 'table') {
      const cell = (e.target as Element)?.closest<HTMLTableCellElement>('th, td');
      if (cell && e.key === 'Tab') {
        e.preventDefault();
        const cells = [...block.querySelectorAll<HTMLTableCellElement>('th, td')];
        const idx = cells.indexOf(cell);
        const nextIdx = e.shiftKey ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < cells.length) {
          placeCaret(cells[nextIdx]!, true);
        } else if (!e.shiftKey) {
          addTableRow(block);
        }
        return;
      }
      if (cell && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const row = cell.parentElement as HTMLTableRowElement | null;
        const table = block as HTMLTableElement;
        if (row) {
          const rIdx = row.rowIndex;
          const cIdx = cell.cellIndex;
          const nextRow = table.rows[rIdx + 1];
          if (nextRow?.cells[cIdx]) {
            placeCaret(nextRow.cells[cIdx]!, true);
          } else {
            addTableRow(block);
          }
        }
        return;
      }
      return;
    }

    // Enter inside paragraphs & headings -> clean block split
    if (e.key === 'Enter' && !e.shiftKey && (tag === 'p' || /^h[1-6]$/.test(tag))) {
      e.preventDefault();
      const line = Number(block.dataset.m2Line);
      const span = Number.isFinite(line) ? findBlockAtLine(blocks, line) : null;
      if (!span || span.kind === 'resource') return;

      // Check Enter-triggered Markdown shortcuts (`---` or ```lang)
      if (tag === 'p') {
        const enterSc = detectEnterShortcut(block.textContent ?? '');
        if (enterSc?.kind === 'hr') {
          clearTimeout(syncTimer);
          pendingSyncEl = null;
          const spliced = spliceSourceLines(opts.getSource(), span.startLine, span.endLine, '---\n\n');
          void opts.onStructuralEdit(spliced.text, span.startLine + 2, false);
          return;
        }
        if (enterSc?.kind === 'fence') {
          clearTimeout(syncTimer);
          pendingSyncEl = null;
          const spliced = spliceSourceLines(
            opts.getSource(),
            span.startLine,
            span.endLine,
            formatFencedCode(enterSc.lang, ''),
          );
          void opts.onStructuralEdit(spliced.text, span.startLine, false);
          return;
        }
      }

      const split = splitElementAtCaret(block);
      if (!split) return;
      const beforeMd = serializeBlockElement(split.before);
      const afterMd = serializeBlockElement(split.after);
      const combined = afterMd === '' ? `${beforeMd}\n\n` : `${beforeMd}\n\n${afterMd}`;
      clearTimeout(syncTimer);
      pendingSyncEl = null;
      const spliced = spliceSourceLines(opts.getSource(), span.startLine, span.endLine, combined);
      const newLine = span.startLine + beforeMd.split('\n').length + 1;
      if (afterMd === '') {
        // Insert a placeholder empty-ish paragraph or append at end
        const nextWithPara = spliceSourceLines(opts.getSource(), span.startLine, span.endLine, `${beforeMd}\n\n\u200B`);
        void opts.onStructuralEdit(nextWithPara.text, newLine, false);
      } else {
        void opts.onStructuralEdit(spliced.text, newLine, false);
      }
      return;
    }

    // Backspace at start of heading or blockquote -> unwrap to paragraph
    if (e.key === 'Backspace' && (/^h[1-6]$/.test(tag) || tag === 'blockquote') && isCaretAtStart(block)) {
      e.preventDefault();
      void convertActiveBlock('p');
      return;
    }

    // Delete / Backspace on a selected HR
    if ((e.key === 'Backspace' || e.key === 'Delete') && tag === 'hr') {
      e.preventDefault();
      void deleteActiveBlock();
      return;
    }
  });

  // Clean plain-text paste inside contenteditable blocks
  opts.preview.addEventListener('paste', (e) => {
    if (!enabled) return;
    const block = findEditableBlockEl(e.target as Node);
    if (!block) return;
    const text = e.clipboardData?.getData('text/plain');
    if (text === undefined) return;
    e.preventDefault();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    scheduleSync(block);
  });

  // Strip zero-width placeholder used when splitting into a blank paragraph
  opts.preview.addEventListener('focusout', (e) => {
    if (!enabled) return;
    const block = findEditableBlockEl(e.target as Node);
    if (block && block.textContent === '\u200B') {
      block.textContent = '';
    }
    if (pendingSyncEl) {
      syncElementNow(pendingSyncEl);
    }
  });

  // ---------------------------------------------------------------- decorate `#preview`

  function attachCardBar(target: HTMLElement, labelHtml: string, actions: { text: string; title: string; cls?: string; run: () => void }[]): void {
    const [host, root] = makeShadowBar('m2-wysiwyg-card-bar');
    const badge = el('span', 'badge');
    badge.innerHTML = labelHtml;
    root.append(badge);
    for (const a of actions) {
      const b = el('button', a.cls, a.text);
      b.type = 'button';
      b.title = a.title;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        a.run();
      });
      root.append(b);
    }
    target.prepend(host);
  }

  function decorate(): void {
    // Clean up any previous WYSIWYG UI elements
    for (const ui of opts.preview.querySelectorAll('[data-wysiwyg-ui]')) {
      ui.remove();
    }
    if (!enabled) {
      opts.preview.removeAttribute('data-wysiwyg');
      return;
    }

    opts.preview.setAttribute('data-wysiwyg', 'on');
    blocks = scanSourceBlocks(opts.getSource());

    const docRoot = opts.preview.querySelector('md2-document[data-m2-root]') ?? opts.preview;

    for (const node of opts.preview.querySelectorAll<HTMLElement>('[data-m2-line]')) {
      // Skip nested blocks inside an embedded md2-resource (unless it IS a top-level md2-resource)
      const parentRes = node.parentElement?.closest('md2-resource');
      if (parentRes) continue;

      const line = Number(node.dataset.m2Line);
      if (!Number.isFinite(line)) continue;
      const span = findBlockAtLine(blocks, line);
      if (!span) continue;

      if (span.kind === 'resource') {
        node.dataset.wysiwygBlock = 'resource';
        const title = span.node.resource.attributes.get('title');
        const type = span.node.resource.type ?? 'resource';
        const enc = span.node.resource.encoding.join(' ');
        const encBadge = enc && enc !== 'utf-8' ? ` · ${enc}` : '';
        const esc = (s: string): string =>
          s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const label = title ? `<b>${esc(title)}</b> · ${esc(type)}${esc(encBadge)}` : `<b>${esc(type)}</b>${esc(encBadge)}`;
        attachCardBar(node, label, [
          { text: 'Edit…', title: 'Edit resource block', cls: 'primary', run: () => void editResourceBlock(span) },
          { text: '↑', title: 'Move up', run: () => void moveBlock(span, -1) },
          { text: '↓', title: 'Move down', run: () => void moveBlock(span, 1) },
          { text: '+', title: 'Insert paragraph below', run: () => void insertNewMarkdown('New paragraph', span.outerEndLine) },
          { text: '✕', title: 'Delete resource', cls: 'danger', run: () => void deleteBlock(span) },
        ]);
        continue;
      }

      if (span.kind === 'fence') {
        node.dataset.wysiwygBlock = 'fence';
        const lang = span.fenceInfo || 'plain text';
        const esc = (s: string): string =>
          s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        attachCardBar(node, `<b>Code fence</b> · ${esc(lang)}`, [
          { text: 'Edit…', title: 'Edit code block', cls: 'primary', run: () => void editFenceBlock(span) },
          { text: '↑', title: 'Move up', run: () => void moveBlock(span, -1) },
          { text: '↓', title: 'Move down', run: () => void moveBlock(span, 1) },
          { text: '+', title: 'Insert paragraph below', run: () => void insertNewMarkdown('New paragraph', span.endLine) },
          { text: '✕', title: 'Delete code block', cls: 'danger', run: () => void deleteBlock(span) },
        ]);
        continue;
      }

      if (span.kind === 'table') {
        node.dataset.wysiwygBlock = 'table';
        for (const cell of node.querySelectorAll<HTMLElement>('th, td')) {
          cell.contentEditable = 'true';
          cell.spellcheck = true;
        }
        const [host, root] = makeShadowBar('m2-wysiwyg-table-bar');
        const badge = el('span', 'badge');
        badge.innerHTML = '<b>Table</b>';
        root.append(badge);
        const tblActions: [string, string, () => void][] = [
          ['+ Row', 'Add row', () => addTableRow(node)],
          ['− Row', 'Remove last row', () => removeTableRow(node)],
          ['+ Col', 'Add column', () => addTableCol(node)],
          ['− Col', 'Remove last column', () => removeTableCol(node)],
          ['↑', 'Move up', () => void moveBlock(span, -1)],
          ['↓', 'Move down', () => void moveBlock(span, 1)],
          ['✕', 'Delete table', () => void deleteBlock(span)],
        ];
        for (const [text, title, run] of tblActions) {
          const b = el('button', text === '✕' ? 'danger' : undefined, text);
          b.type = 'button';
          b.title = title;
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            run();
          });
          root.append(b);
        }
        node.before(host);
        continue;
      }

      if (span.kind === 'hr') {
        node.dataset.wysiwygBlock = 'hr';
        node.tabIndex = 0;
        node.addEventListener('click', () => setActiveBlock(node));
        continue;
      }

      // Directly editable prose blocks: p, h1-h6, ul, ol, blockquote, indented code
      node.dataset.wysiwygBlock = 'prose';
      node.contentEditable = 'true';
      node.spellcheck = true;
    }

    // Interactive tail zone to append new paragraphs (or start writing in an empty doc)
    const tail = el('button', 'm2-wysiwyg-tail', blocks.length === 0 ? 'Click to start writing…' : '+ Click to add a paragraph…');
    tail.type = 'button';
    tail.setAttribute('data-wysiwyg-ui', 'true');
    tail.addEventListener('click', () => {
      void insertNewMarkdown('\u200B');
    });
    docRoot.append(tail);
  }

  function focusBlockAtLine(line0: number, atEnd = false): void {
    if (!enabled) return;
    let target: HTMLElement | null = null;
    for (const node of opts.preview.querySelectorAll<HTMLElement>('[data-m2-line]')) {
      if (node.parentElement?.closest('md2-resource')) continue;
      if (Number(node.dataset.m2Line) === line0) {
        target = node;
        break;
      }
    }
    if (!target) return;
    setActiveBlock(target);
    if (target.isContentEditable) {
      if (target.textContent === '\u200B') {
        target.textContent = '';
      }
      placeCaret(target, atEnd);
    } else if (target.tagName.toLowerCase() === 'table') {
      const firstCell = target.querySelector<HTMLElement>('th, td');
      if (firstCell) placeCaret(firstCell, atEnd);
    } else {
      target.scrollIntoView({ block: 'nearest' });
    }
  }

  return {
    isEnabled: () => enabled,
    setEnabled: (on: boolean) => {
      if (enabled === on) return;
      if (!on) flush();
      enabled = on;
      opts.toolbarHost.hidden = !on;
      if (!on) {
        activeBlockEl = null;
        activeLine = null;
        closeResMenu();
      }
      decorate();
    },
    decorate,
    focusBlockAtLine,
    flush,
    containsTarget: (target: EventTarget | null) =>
      target instanceof Node && (opts.toolbarHost.contains(target) || (enabled && opts.preview.contains(target))),
  };
}
