/**
 * Tier 2 workspace layout manager for Markdown2 PWA.
 *
 * Manages the draggable & keyboard-accessible splitters between Editor/Preview
 * and the collapsible Inspector drawer, proportional pane clamping, rAF-debounced
 * window resize clamping, and defensive `localStorage` persistence under
 * `markdown2.layout.v1` (while remaining compatible with legacy `m2.view` and
 * `m2.inspector` keys).
 */

export type ViewMode = 'write' | 'split' | 'read' | 'visual';

export const LAYOUT_STORAGE_KEY = 'markdown2.layout.v1';
export const LEGACY_VIEW_KEY = 'm2.view';
export const LEGACY_INSPECTOR_KEY = 'm2.inspector';

/** Default split ratio matching the original `1fr : 1.15fr` grid. */
export const DEFAULT_SPLIT_RATIO = 1 / 2.15;
export const DEFAULT_VIEW: ViewMode = 'split';
export const SPLITTER_SIZE = 6;
export const MIN_PANE_WIDTH = 240;
export const MIN_INSPECTOR_WIDTH = 240;
export const MAX_INSPECTOR_WIDTH = 560;
export const MAX_INSPECTOR_VIEWPORT_RATIO = 0.45;
export const KEY_STEP = 16;
export const KEY_STEP_SHIFT = 64;

export interface LayoutState {
  version: 1;
  view: ViewMode;
  inspectorOpen: boolean;
  /** Editor share of (editor + preview) width in (0, 1); `null` = default `1fr : 1.15fr`. */
  splitRatio: number | null;
  /** Inspector drawer width in px; `null` = responsive default (`clamp(22rem, 26vw, 27rem)`). */
  inspectorWidth: number | null;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface WorkspaceGridMetrics {
  gridTemplateColumns: string;
  showSplitSplitter: boolean;
  showInspectorSplitter: boolean;
  editorWidth: number;
  previewWidth: number;
  inspectorWidth: number;
  inspectorMaxWidth: number;
  splitAvailable: number;
  effectiveSplitRatio: number;
}

export interface WorkspaceLayoutOptions {
  workspace: HTMLElement;
  splitSplitter: HTMLElement;
  inspectorSplitter: HTMLElement;
  narrowQuery: MediaQueryList;
  storage?: StorageLike;
  onLayout?: () => void;
}

export interface WorkspaceLayoutController {
  readonly state: Readonly<LayoutState>;
  setView(view: ViewMode, persist?: boolean): void;
  setInspector(open: boolean, remember?: boolean): void;
  reset(defaultInspectorOpen: boolean): void;
  relayout(): void;
  destroy(): void;
}

export function isViewMode(v: unknown): v is ViewMode {
  return v === 'write' || v === 'split' || v === 'read' || v === 'visual';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), Math.max(lo, hi));
}

function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function safeGet(storage: StorageLike | undefined, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage: StorageLike | undefined, key: string, value: string): void {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Storage unavailable (sandboxed iframe / quota / private mode); degrade silently.
  }
}

function safeRemove(storage: StorageLike | undefined, key: string): void {
  if (!storage || !storage.removeItem) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Loads persisted layout state from `markdown2.layout.v1`, falling back to
 * legacy `m2.view` / `m2.inspector` keys and validating every field defensively.
 */
export function loadLayoutState(
  storage: StorageLike | undefined,
  defaultInspectorOpen: boolean,
): { state: LayoutState; hasExplicitInspector: boolean } {
  let view: ViewMode | null = null;
  let inspectorOpen: boolean | null = null;
  let splitRatio: number | null = null;
  let inspectorWidth: number | null = null;

  const raw = safeGet(storage, LAYOUT_STORAGE_KEY);
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null) {
        const r = parsed as Record<string, unknown>;
        if (isViewMode(r.view)) view = r.view;
        if (typeof r.inspectorOpen === 'boolean') inspectorOpen = r.inspectorOpen;
        const sr = finiteNumber(r.splitRatio);
        if (sr !== null && sr > 0 && sr < 1) splitRatio = sr;
        const iw = finiteNumber(r.inspectorWidth);
        if (iw !== null && iw > 0) inspectorWidth = clamp(Math.round(iw), MIN_INSPECTOR_WIDTH, MAX_INSPECTOR_WIDTH);
      }
    } catch {
      // Clear corrupted state automatically.
      safeRemove(storage, LAYOUT_STORAGE_KEY);
    }
  }

  if (view === null) {
    const legacyView = safeGet(storage, LEGACY_VIEW_KEY);
    if (isViewMode(legacyView)) view = legacyView;
  }

  if (inspectorOpen === null) {
    const legacyInspector = safeGet(storage, LEGACY_INSPECTOR_KEY);
    if (legacyInspector === 'open') inspectorOpen = true;
    else if (legacyInspector === 'closed') inspectorOpen = false;
  }

  return {
    state: {
      version: 1,
      view: view ?? DEFAULT_VIEW,
      inspectorOpen: inspectorOpen ?? defaultInspectorOpen,
      splitRatio,
      inspectorWidth,
    },
    hasExplicitInspector: inspectorOpen !== null,
  };
}

/**
 * Persists layout state under `markdown2.layout.v1` and mirrors `view` /
 * `inspectorOpen` into legacy keys for backward compatibility.
 */
export function saveLayoutState(
  storage: StorageLike | undefined,
  state: LayoutState,
  opts?: { rememberInspector?: boolean },
): void {
  const rememberInspector = opts?.rememberInspector ?? true;
  const payload: Record<string, unknown> = {
    version: 1,
    view: state.view,
    splitRatio: state.splitRatio,
    inspectorWidth: state.inspectorWidth,
  };
  if (rememberInspector) {
    payload.inspectorOpen = state.inspectorOpen;
  }
  safeSet(storage, LAYOUT_STORAGE_KEY, JSON.stringify(payload));
  safeSet(storage, LEGACY_VIEW_KEY, state.view);
  if (rememberInspector) {
    safeSet(storage, LEGACY_INSPECTOR_KEY, state.inspectorOpen ? 'open' : 'closed');
  }
}

export function defaultInspectorWidthFor(viewportWidth: number): number {
  // Matches CSS `clamp(22rem, 26vw, 27rem)` at 16px root font-size.
  return clamp(Math.round(viewportWidth * 0.26), 352, 432);
}

export function computeInspectorBounds(
  workspaceWidth: number,
  viewportWidth: number,
  view: ViewMode,
): { min: number; max: number } {
  const effectiveViewport = viewportWidth > 0 ? viewportWidth : workspaceWidth;
  const maxByViewport = Math.min(
    MAX_INSPECTOR_WIDTH,
    Math.floor(effectiveViewport * MAX_INSPECTOR_VIEWPORT_RATIO),
  );
  const minMain = view === 'split' ? MIN_PANE_WIDTH * 2 + SPLITTER_SIZE : MIN_PANE_WIDTH;
  const maxByWorkspace = workspaceWidth > 0 ? workspaceWidth - minMain - SPLITTER_SIZE : MAX_INSPECTOR_WIDTH;
  const max = Math.max(MIN_INSPECTOR_WIDTH, Math.min(maxByViewport, maxByWorkspace));
  return { min: MIN_INSPECTOR_WIDTH, max };
}

export function computeInspectorWidth(
  desired: number | null,
  workspaceWidth: number,
  viewportWidth: number,
  view: ViewMode,
): { width: number; min: number; max: number } {
  const { min, max } = computeInspectorBounds(workspaceWidth, viewportWidth, view);
  const base = desired ?? defaultInspectorWidthFor(viewportWidth > 0 ? viewportWidth : workspaceWidth);
  return { width: Math.round(clamp(base, min, max)), min, max };
}

export function computeSplitWidths(
  ratio: number | null,
  availableWidth: number,
): { editorWidth: number; previewWidth: number; effectiveRatio: number } {
  const r = ratio ?? DEFAULT_SPLIT_RATIO;
  if (availableWidth <= 0) {
    return { editorWidth: 0, previewWidth: 0, effectiveRatio: r };
  }
  let editorWidth: number;
  if (availableWidth <= MIN_PANE_WIDTH * 2) {
    // Narrower than 2 * 240px: clamp proportionally so neither pane collapses or overflows.
    editorWidth = Math.round(availableWidth * clamp(r, 0.25, 0.75));
  } else {
    editorWidth = Math.round(clamp(availableWidth * r, MIN_PANE_WIDTH, availableWidth - MIN_PANE_WIDTH));
  }
  const previewWidth = Math.max(0, availableWidth - editorWidth);
  const effectiveRatio = editorWidth / availableWidth;
  return { editorWidth, previewWidth, effectiveRatio };
}

export function computeWorkspaceGrid(opts: {
  workspaceWidth: number;
  viewportWidth: number;
  view: ViewMode;
  inspectorOpen: boolean;
  narrow: boolean;
  splitRatio: number | null;
  inspectorWidth: number | null;
}): WorkspaceGridMetrics {
  const { workspaceWidth, viewportWidth, view, inspectorOpen, narrow, splitRatio, inspectorWidth } = opts;
  if (narrow) {
    return {
      gridTemplateColumns: '',
      showSplitSplitter: false,
      showInspectorSplitter: false,
      editorWidth: 0,
      previewWidth: 0,
      inspectorWidth: 0,
      inspectorMaxWidth: MAX_INSPECTOR_WIDTH,
      splitAvailable: 0,
      effectiveSplitRatio: splitRatio ?? DEFAULT_SPLIT_RATIO,
    };
  }

  const showSplitSplitter = view === 'split';
  const showInspectorSplitter = inspectorOpen;
  const insp = inspectorOpen
    ? computeInspectorWidth(inspectorWidth, workspaceWidth, viewportWidth, view)
    : { width: 0, min: MIN_INSPECTOR_WIDTH, max: MAX_INSPECTOR_WIDTH };
  const inspTrack = inspectorOpen ? `${SPLITTER_SIZE}px ${insp.width}px` : '';

  if (view !== 'split') {
    return {
      gridTemplateColumns: inspectorOpen ? `minmax(0, 1fr) ${inspTrack}` : 'minmax(0, 1fr)',
      showSplitSplitter,
      showInspectorSplitter,
      editorWidth: 0,
      previewWidth: 0,
      inspectorWidth: insp.width,
      inspectorMaxWidth: insp.max,
      splitAvailable: 0,
      effectiveSplitRatio: splitRatio ?? DEFAULT_SPLIT_RATIO,
    };
  }

  const splitAvailable =
    workspaceWidth > 0
      ? Math.max(0, workspaceWidth - (inspectorOpen ? insp.width + SPLITTER_SIZE : 0) - SPLITTER_SIZE)
      : 0;

  if (splitAvailable <= 0) {
    const fallbackSplit = `minmax(0, 1fr) ${SPLITTER_SIZE}px minmax(0, 1.15fr)`;
    return {
      gridTemplateColumns: inspectorOpen ? `${fallbackSplit} ${inspTrack}` : fallbackSplit,
      showSplitSplitter,
      showInspectorSplitter,
      editorWidth: 0,
      previewWidth: 0,
      inspectorWidth: insp.width,
      inspectorMaxWidth: insp.max,
      splitAvailable: 0,
      effectiveSplitRatio: splitRatio ?? DEFAULT_SPLIT_RATIO,
    };
  }

  const split = computeSplitWidths(splitRatio, splitAvailable);
  const splitTracks = `${split.editorWidth}px ${SPLITTER_SIZE}px minmax(0, 1fr)`;
  return {
    gridTemplateColumns: inspectorOpen ? `${splitTracks} ${inspTrack}` : splitTracks,
    showSplitSplitter,
    showInspectorSplitter,
    editorWidth: split.editorWidth,
    previewWidth: split.previewWidth,
    inspectorWidth: insp.width,
    inspectorMaxWidth: insp.max,
    splitAvailable,
    effectiveSplitRatio: split.effectiveRatio,
  };
}

export function initWorkspaceLayout(opts: WorkspaceLayoutOptions): WorkspaceLayoutController {
  const { workspace, splitSplitter, inspectorSplitter, narrowQuery, onLayout } = opts;
  const storage = opts.storage ?? window.localStorage;

  const loaded = loadLayoutState(storage, !narrowQuery.matches);
  const state: LayoutState = { ...loaded.state };
  let rememberInspector = loaded.hasExplicitInspector;
  let lastMetrics: WorkspaceGridMetrics = computeWorkspaceGrid({
    workspaceWidth: workspace.clientWidth,
    viewportWidth: window.innerWidth,
    view: state.view,
    inspectorOpen: state.inspectorOpen,
    narrow: narrowQuery.matches,
    splitRatio: state.splitRatio,
    inspectorWidth: state.inspectorWidth,
  });

  let layoutNotifyFrame = 0;
  function scheduleNotify(): void {
    if (!onLayout) return;
    cancelAnimationFrame(layoutNotifyFrame);
    layoutNotifyFrame = requestAnimationFrame(() => {
      layoutNotifyFrame = 0;
      onLayout();
    });
  }

  function applyLayout(): void {
    const metrics = computeWorkspaceGrid({
      workspaceWidth: workspace.clientWidth,
      viewportWidth: window.innerWidth,
      view: state.view,
      inspectorOpen: state.inspectorOpen,
      narrow: narrowQuery.matches,
      splitRatio: state.splitRatio,
      inspectorWidth: state.inspectorWidth,
    });
    lastMetrics = metrics;

    splitSplitter.hidden = !metrics.showSplitSplitter;
    inspectorSplitter.hidden = !metrics.showInspectorSplitter;
    workspace.style.gridTemplateColumns = metrics.gridTemplateColumns;

    if (metrics.showSplitSplitter && metrics.splitAvailable > 0) {
      const minPct = Math.min(50, Math.round((MIN_PANE_WIDTH / metrics.splitAvailable) * 100));
      const maxPct = Math.max(50, 100 - minPct);
      splitSplitter.setAttribute('aria-valuemin', String(minPct));
      splitSplitter.setAttribute('aria-valuemax', String(maxPct));
      splitSplitter.setAttribute('aria-valuenow', String(Math.round(metrics.effectiveSplitRatio * 100)));
    }
    if (metrics.showInspectorSplitter) {
      inspectorSplitter.setAttribute('aria-valuemin', String(MIN_INSPECTOR_WIDTH));
      inspectorSplitter.setAttribute('aria-valuemax', String(metrics.inspectorMaxWidth));
      inspectorSplitter.setAttribute('aria-valuenow', String(metrics.inspectorWidth));
    }

    scheduleNotify();
  }

  function persist(): void {
    saveLayoutState(storage, state, { rememberInspector });
  }

  // ---- Split (Editor / Preview) splitter interactions
  const onSplitPointerDown = (e: PointerEvent): void => {
    if (narrowQuery.matches || state.view !== 'split' || e.button !== 0) return;
    e.preventDefault();
    splitSplitter.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startEditorW = lastMetrics.editorWidth;
    splitSplitter.classList.add('is-active');
    document.body.classList.add('is-resizing');

    const onMove = (ev: PointerEvent): void => {
      const avail = lastMetrics.splitAvailable;
      if (avail <= 0) return;
      const nextEditorW = startEditorW + (ev.clientX - startX);
      const clamped = computeSplitWidths(nextEditorW / avail, avail);
      state.splitRatio = clamped.effectiveRatio;
      applyLayout();
    };
    const onEnd = (): void => {
      splitSplitter.removeEventListener('pointermove', onMove);
      splitSplitter.removeEventListener('pointerup', onEnd);
      splitSplitter.removeEventListener('pointercancel', onEnd);
      splitSplitter.classList.remove('is-active');
      document.body.classList.remove('is-resizing');
      persist();
    };
    splitSplitter.addEventListener('pointermove', onMove);
    splitSplitter.addEventListener('pointerup', onEnd);
    splitSplitter.addEventListener('pointercancel', onEnd);
  };

  const onSplitKeyDown = (e: KeyboardEvent): void => {
    if (narrowQuery.matches || state.view !== 'split') return;
    const avail = lastMetrics.splitAvailable;
    if (avail <= 0) return;
    const step = e.shiftKey ? KEY_STEP_SHIFT : KEY_STEP;
    let targetWidth: number;
    if (e.key === 'ArrowLeft') targetWidth = lastMetrics.editorWidth - step;
    else if (e.key === 'ArrowRight') targetWidth = lastMetrics.editorWidth + step;
    else if (e.key === 'Home') targetWidth = MIN_PANE_WIDTH;
    else if (e.key === 'End') targetWidth = avail - MIN_PANE_WIDTH;
    else return;

    e.preventDefault();
    const clamped = computeSplitWidths(targetWidth / avail, avail);
    state.splitRatio = clamped.effectiveRatio;
    applyLayout();
    persist();
  };

  const onSplitDblClick = (): void => {
    if (narrowQuery.matches || state.view !== 'split') return;
    state.splitRatio = null;
    applyLayout();
    persist();
  };

  // ---- Inspector splitter interactions
  const onInspectorPointerDown = (e: PointerEvent): void => {
    if (narrowQuery.matches || !state.inspectorOpen || e.button !== 0) return;
    e.preventDefault();
    inspectorSplitter.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = lastMetrics.inspectorWidth;
    inspectorSplitter.classList.add('is-active');
    document.body.classList.add('is-resizing');

    const onMove = (ev: PointerEvent): void => {
      // Dragging left increases inspector width; dragging right decreases it.
      const desired = startWidth + (startX - ev.clientX);
      const clamped = computeInspectorWidth(desired, workspace.clientWidth, window.innerWidth, state.view);
      state.inspectorWidth = clamped.width;
      applyLayout();
    };
    const onEnd = (): void => {
      inspectorSplitter.removeEventListener('pointermove', onMove);
      inspectorSplitter.removeEventListener('pointerup', onEnd);
      inspectorSplitter.removeEventListener('pointercancel', onEnd);
      inspectorSplitter.classList.remove('is-active');
      document.body.classList.remove('is-resizing');
      persist();
    };
    inspectorSplitter.addEventListener('pointermove', onMove);
    inspectorSplitter.addEventListener('pointerup', onEnd);
    inspectorSplitter.addEventListener('pointercancel', onEnd);
  };

  const onInspectorKeyDown = (e: KeyboardEvent): void => {
    if (narrowQuery.matches || !state.inspectorOpen) return;
    const step = e.shiftKey ? KEY_STEP_SHIFT : KEY_STEP;
    let desired: number;
    if (e.key === 'ArrowLeft') desired = lastMetrics.inspectorWidth + step;
    else if (e.key === 'ArrowRight') desired = lastMetrics.inspectorWidth - step;
    else if (e.key === 'Home') desired = MIN_INSPECTOR_WIDTH;
    else if (e.key === 'End') desired = lastMetrics.inspectorMaxWidth;
    else return;

    e.preventDefault();
    const clamped = computeInspectorWidth(desired, workspace.clientWidth, window.innerWidth, state.view);
    state.inspectorWidth = clamped.width;
    applyLayout();
    persist();
  };

  const onInspectorDblClick = (): void => {
    if (narrowQuery.matches || !state.inspectorOpen) return;
    state.inspectorWidth = null;
    applyLayout();
    persist();
  };

  splitSplitter.addEventListener('pointerdown', onSplitPointerDown);
  splitSplitter.addEventListener('keydown', onSplitKeyDown);
  splitSplitter.addEventListener('dblclick', onSplitDblClick);

  inspectorSplitter.addEventListener('pointerdown', onInspectorPointerDown);
  inspectorSplitter.addEventListener('keydown', onInspectorKeyDown);
  inspectorSplitter.addEventListener('dblclick', onInspectorDblClick);

  // ---- rAF-debounced window resize clamping + breakpoint transitions
  let resizeFrame = 0;
  const onWindowResize = (): void => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      applyLayout();
    });
  };
  const onNarrowChange = (): void => {
    applyLayout();
  };

  window.addEventListener('resize', onWindowResize);
  narrowQuery.addEventListener('change', onNarrowChange);

  // Initial layout pass (plus post-frame pass once fonts/chrome settle).
  applyLayout();
  requestAnimationFrame(applyLayout);

  return {
    get state(): Readonly<LayoutState> {
      return state;
    },
    setView(view: ViewMode, shouldPersist = true): void {
      state.view = view;
      applyLayout();
      if (shouldPersist) persist();
    },
    setInspector(open: boolean, remember = true): void {
      state.inspectorOpen = open;
      if (remember) rememberInspector = true;
      applyLayout();
      if (remember) persist();
    },
    reset(defaultInspectorOpen: boolean): void {
      state.view = DEFAULT_VIEW;
      state.inspectorOpen = defaultInspectorOpen;
      state.splitRatio = null;
      state.inspectorWidth = null;
      rememberInspector = false;
      safeRemove(storage, LAYOUT_STORAGE_KEY);
      safeRemove(storage, LEGACY_VIEW_KEY);
      safeRemove(storage, LEGACY_INSPECTOR_KEY);
      applyLayout();
    },
    relayout(): void {
      applyLayout();
    },
    destroy(): void {
      cancelAnimationFrame(resizeFrame);
      cancelAnimationFrame(layoutNotifyFrame);
      window.removeEventListener('resize', onWindowResize);
      narrowQuery.removeEventListener('change', onNarrowChange);
      splitSplitter.removeEventListener('pointerdown', onSplitPointerDown);
      splitSplitter.removeEventListener('keydown', onSplitKeyDown);
      splitSplitter.removeEventListener('dblclick', onSplitDblClick);
      inspectorSplitter.removeEventListener('pointerdown', onInspectorPointerDown);
      inspectorSplitter.removeEventListener('keydown', onInspectorKeyDown);
      inspectorSplitter.removeEventListener('dblclick', onInspectorDblClick);
    },
  };
}
