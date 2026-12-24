import {
  appliedSheets,
  applyBatchGrant,
  batchScope,
  ByteQuota,
  collectResources,
  composeCascade,
  createPermissionPolicy,
  DID_YOU_MEAN,
  formatReviewMarkdownSummary,
  GrantSet,
  hasHandler,
  logBlockedFetch,
  logDecodeFailure,
  logHandlerError,
  logLockedKey,
  logUnsupportedResource,
  mergePermissions,
  parseOriginRule,
  readPagePermissions,
  selectionFor,
  typeEssence,
  usesMarkdown2Features,
  type DecodeState,
  type Diagnostic,
  type PermissionPolicy,
  type ResolvedResource,
  type ResourceNode,
  type ReviewAnchor,
  type StyleModel,
  type StyleSelection,
  type StyleGroup,
} from '@markdown2/core';
import { defineHonestPasswordInput, type HonestPasswordInput } from '@cognotik/password-entropy';
import { createBrowserUriPolicy, createRegistry, diagnoseRemoteUri, resolveRemoteUri, type KeyGrant } from './decoders.js';
import { ECDC_BUILTIN_MODELS, getSharedEcdcClient } from './ecdc-assets.js';
import { createEcdcDecoder, ecdcCompressEnvelope, loadBuiltinModel } from './ecdc-client.js';
import { DOCS, REPO } from './docs.js';
import {
  createCodeEditor,
  createSourceEditor,
  type CursorInfo,
  type EmbeddedCodeEditor,
  type EncryptPromptRequest,
  type EncryptPromptResult,
  type SourceEditor,
  type WrapPromptResult,
} from './editor.js';
import {
  downloadBytes,
  fromFile,
  fromLaunchHandle,
  isMd2FileName,
  openDocument,
  saveDocument,
  suggestedSaveName,
  type OpenedDocument,
} from './files.js';
import { installFrameHost } from './frames.js';
import { enhanceTables, resetGridState } from './grid.js';
import { codeFence, createHandlers, remoteNeed, type RemoteNeed } from './handlers.js';
import { describeNode, gatedStages, nextGate, runPipeline, type PipelineResult } from './pipeline.js';
import { docLinkTarget, docNameFor, fetchDocument, resolveDocUrl } from './remote-doc.js';
import {
  installReviewSelectionTrigger,
  paintReviewHighlights,
  scrollPreviewToThread,
} from './review-overlay.js';
import { ReviewManager } from './review-store.js';
import { SAMPLE } from './sample.js';
import { planSave } from './save-plan.js';
import {
  isLiveDomScript,
  parseScriptMetadata,
  STARTER_SCRIPTS,
  type LocalDisplayScript,
} from './scripts-meta.js';
import {
  deleteLocalScript,
  exportScriptsBundleJson,
  importScriptSource,
  installStarterScript,
  listLocalScripts,
  saveLocalScript,
  UserscriptRunner,
  type ScriptRunOutcome,
} from './scripts-runner.js';
import { installTabs, revealTabPanel } from './tabs.js';
import { tokenToHex } from './language.js';
import {
  buildDiagnosticsReport,
  createLogger,
  getLogHistory,
  getLogLevel,
  installGlobalErrorHandlers,
  isLogLevel,
  setLogLevel,
} from './logger.js';
import { applyTheme as applyThemeManifest, defaultTheme, getTheme, themeIds, themes } from './themes.js';
import { applySuggestionToSource, bundleExternalInclusions, upsertReviewBlock } from './transforms.js';
import {
  createWysiwygController,
  type FenceEditRequest,
  type FenceEditResult,
  type LinkPromptRequest,
  type LinkPromptResult,
  type ResourceEditRequest,
  type ResourceEditResult,
  type WysiwygController,
} from './wysiwyg.js';
import { createDriveController, driveAvailable } from './drive/index.js';
import { hasToken } from './drive/auth.js';
import { initWorkspaceLayout, isViewMode, type ViewMode } from './layout.js';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

const editorHost = $('editor-host');
const preview = $('preview');
const wysiwygToolbarHost = $('wysiwyg-toolbar-host');
const wysiwygToggleBtn = $<HTMLButtonElement>('wysiwyg-toggle');
installTabs(preview);
const statusEl = $('status');
const diagList = $('diag-list');
const fileInput = $<HTMLInputElement>('file-input');
const cursorEl = $('cursor');
const wordsEl = $('words');
const saveStateEl = $('save-state');
const docNameEl = $('doc-name');
const diagSummary = $<HTMLButtonElement>('diag-summary');
const dropEl = $('drop');
const settingsBtn = $<HTMLButtonElement>('settings-btn');
const settingsMenu = $('settings-menu');
const aboutBtn = $<HTMLButtonElement>('about-btn');
const aboutMenu = $('about-menu');
const driveMenuWrap = $('drive-menu-wrap');
const driveBtn = $<HTMLButtonElement>('drive-btn');
const driveMenu = $('drive-menu');
const driveBanner = $('drive-banner');
const driveMsg = $('drive-msg');
const driveConnect = $<HTMLButtonElement>('drive-connect');
const driveDismiss = $<HTMLButtonElement>('drive-dismiss');
const aboutDlg = $<HTMLDialogElement>('about-dlg');
const aboutLogLevel = $<HTMLSelectElement>('about-log-level');
const aboutCopyDiag = $<HTMLButtonElement>('about-copy-diag');

const log = createLogger('app');
installGlobalErrorHandlers('global');

const DRAFT_KEY = 'm2.draft';
const ORIGINS_KEY = 'm2.uri-origins';
const STYLE_PREFS_KEY = 'm2.style-prefs';
const USER_CSS_KEY = 'm2.user-css';
const DOC_STYLES_KEY = 'm2.doc-styles';
const THEME_KEY = 'm2.theme';
const USER_SCRIPTS_KEY = 'm2.user-scripts';
const REVIEWER_KEY = 'm2.reviewer';

const MOD = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent) ? '⌘' : 'Ctrl';
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const narrow = window.matchMedia('(max-width: 900px)');

// ---------------------------------------------------------------- state
const ecdcClient = getSharedEcdcClient();
const ecdcDecoder = createEcdcDecoder(ecdcClient, ECDC_BUILTIN_MODELS);
const registry = createRegistry([ecdcDecoder]);
const pagePerms = readPagePermissions();
let origins = loadOrigins();
let permissionPolicy: PermissionPolicy = buildPermissionPolicy();
const handlers = createHandlers({ remoteAllowed, policy: () => permissionPolicy, appOrigin: location.origin });
let grants = new GrantSet(); // in memory only; cleared on tab close
/** Per-resource permission to load embedded pages and charts (§5.5). In memory only. */
let embeds = new GrantSet();
const uriCache = new Map<string, { bytes: Uint8Array; finalUri: string }>();
// Relative `uri` references resolve against the address of a document opened by URL.
const uriPolicy = createBrowserUriPolicy({ policy: () => permissionPolicy, base: () => docUrl, cache: uriCache });
const reviewManager = new ReviewManager();
const userscriptRunner = new UserscriptRunner();
let userScriptsEnabled = localStorage.getItem(USER_SCRIPTS_KEY) !== 'off';
let userScriptStyles: string[] = [];
let lastScriptOutcome: ScriptRunOutcome = { styles: [], errors: [], timings: [] };
let lastDetachedReviewIds = new Set<string>();
let current: PipelineResult | null = null;
let controller: AbortController | null = null;
let seq = 0;
let fileName = 'untitled.md';
let fileHandle: FileSystemFileHandle | undefined;
/** True when the user explicitly chose a non-`.md2` handle while saving Markdown2 content. */
let allowMd2InHandle = false;
/** True while editing an unsaved untitled draft whose extension tracks Markdown2 usage. */
let isUntitled = true;
/** Text as last opened from or saved to a file; null for a local draft. */
let savedText: string | null = null;
/** Where the open document came from, when it was opened through `?url=`. */
let docUrl: URL | null = null;
/** Whether edits are autosaved as the local draft. Off for documents opened by URL. */
let autosave = true;
/** Address of the open document, restored when a Back/Forward navigation is cancelled. */
let currentHref = location.href;

// Styles (style.md §6). Constructable stylesheets are not subject to CSP style-src.
const cascadeSheet = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, cascadeSheet];
let docStyles = localStorage.getItem(DOC_STYLES_KEY) !== 'off';
let overrides = new Map<string, string | boolean>();
const prefs = loadPrefs();
let userCss = localStorage.getItem(USER_CSS_KEY) ?? '';

let statusTimer: ReturnType<typeof setTimeout> | undefined;
function setStatus(s: string, sticky = false): void {
  clearTimeout(statusTimer);
  statusEl.textContent = s;
  statusEl.classList.remove('flash');
  if (s === '') return;
  void statusEl.offsetWidth; // restart the animation
  statusEl.classList.add('flash');
  if (!sticky) {
    statusTimer = setTimeout(() => {
      statusEl.textContent = '';
    }, 6000);
  }
}

function buildPermissionPolicy(): PermissionPolicy {
  return createPermissionPolicy(mergePermissions(pagePerms, { allowOrigins: origins }), {
    selfOrigin: location.origin,
  });
}

function loadOrigins(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(ORIGINS_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
/** Embedded pages and charts load only with a per-resource grant or a user-allowed origin. */
function remoteAllowed(node: ResourceNode | undefined, origin: string): boolean {
  return (node !== undefined && embeds.has(node, 0)) || permissionPolicy.allowsEmbed(origin, node);
}
/** "Always allow this site": adds the origin to the user's list, which Remote… edits. */
function allowOrigin(origin: string): void {
  origins = new Set([...origins, origin]);
  permissionPolicy = buildPermissionPolicy();
  localStorage.setItem(ORIGINS_KEY, JSON.stringify([...origins]));
  setStatus(`Always allowing ${new URL(origin).host}. Manage the list with Remote…`);
}
/** Open a link outside the app, never in place of it. */
function openExternal(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}


function loadPrefs(): { choices: Map<string, string>; toggles: Map<string, boolean> } {
  const out = { choices: new Map<string, string>(), toggles: new Map<string, boolean>() };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STYLE_PREFS_KEY) ?? '{}');
    if (typeof raw !== 'object' || raw === null) return out;
    const r = raw as Record<string, unknown>;
    if (Array.isArray(r.choices)) {
      for (const e of r.choices as unknown[]) {
        if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string') out.choices.set(e[0], e[1]);
      }
    }
    if (Array.isArray(r.toggles)) {
      for (const e of r.toggles as unknown[]) {
        if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'boolean') out.toggles.set(e[0], e[1]);
      }
    }
  } catch {
    // ignore corrupt preferences
  }
  return out;
}

function savePrefs(): void {
  localStorage.setItem(STYLE_PREFS_KEY, JSON.stringify({ choices: [...prefs.choices], toggles: [...prefs.toggles] }));
}

// ---------------------------------------------------------------- workspace: theme, layout, inspector
const storedTheme = localStorage.getItem(THEME_KEY);
let theme: string = storedTheme !== null && themeIds.includes(storedTheme) ? storedTheme : 'auto';

const colorSchemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
let sourceEditor: SourceEditor | null = null;
let wysiwyg: WysiwygController | null = null;
let splitWysiwyg = false;
let cssCodeEditor: EmbeddedCodeEditor | null = null;
let scriptCodeEditor: EmbeddedCodeEditor | null = null;

function resolvedThemeId(): string {
  if (theme !== 'auto') return theme;
  return colorSchemeQuery.matches && getTheme('dark') ? 'dark' : defaultTheme;
}
function isDark(): boolean {
  return getTheme(resolvedThemeId())?.colorScheme === 'dark';
}
function currentThemeLabel(): string {
  const resolved = getTheme(resolvedThemeId());
  return theme === 'auto' ? `Auto (${resolved?.label ?? defaultTheme})` : (resolved?.label ?? theme);
}
function applyTheme(): void {
  applyThemeManifest(theme === 'auto' ? null : theme);
  const resolved = getTheme(resolvedThemeId());
  const dark = resolved?.colorScheme === 'dark';
  document.documentElement.dataset.colorScheme = dark ? 'dark' : 'light';
  const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.content = tokenToHex(resolved?.tokens['--color-header-bg'], '#1c1a24');
  }
  const tid = resolvedThemeId();
  sourceEditor?.setTheme(tid);
  cssCodeEditor?.setTheme(tid);
  scriptCodeEditor?.setTheme(tid);
}
function makeSwatches(colors: readonly string[]): HTMLSpanElement {
  const wrap = el('span', 'theme-swatches');
  wrap.setAttribute('aria-hidden', 'true');
  for (const hex of colors) {
    const dot = el('span', 'theme-swatch');
    dot.style.background = hex;
    wrap.append(dot);
  }
  return wrap;
}
function renderAppearanceThemes(): void {
  const host = $('appearance-themes');
  host.replaceChildren();
  const selectTheme = (id: string): void => {
    theme = id;
    localStorage.setItem(THEME_KEY, theme);
    applyTheme();
    renderAppearanceThemes();
    void refresh();
  };
  const lightSwatches = getTheme(defaultTheme)?.swatches;
  const darkSwatches = getTheme('dark')?.swatches;
  const autoBtn = el('button', 'appearance-theme-btn');
  autoBtn.type = 'button';
  autoBtn.setAttribute('role', 'radio');
  autoBtn.setAttribute('aria-checked', String(theme === 'auto'));
  autoBtn.append(
    makeSwatches([lightSwatches?.canvas ?? '#ebe4d6', darkSwatches?.canvas ?? '#121117', lightSwatches?.brand ?? '#b0802a']),
    el('span', undefined, 'Auto'),
  );
  autoBtn.addEventListener('click', () => selectTheme('auto'));
  host.append(autoBtn);

  for (const t of themes) {
    const btn = el('button', 'appearance-theme-btn');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(theme === t.id));
    btn.append(makeSwatches([t.swatches.canvas, t.swatches.brand, t.swatches.text]), el('span', undefined, t.label));
    btn.addEventListener('click', () => selectTheme(t.id));
    host.append(btn);
  }
}
colorSchemeQuery.addEventListener('change', () => {
  if (theme === 'auto') {
    applyTheme();
    void refresh();
  }
});
installFrameHost(isDark);

type View = ViewMode;
const isView = isViewMode;

const workspaceLayout = initWorkspaceLayout({
  workspace: $('workspace'),
  splitSplitter: $('splitter-split'),
  inspectorSplitter: $('splitter-inspector'),
  narrowQuery: narrow,
  onLayout: () => {
    sourceEditor?.layout();
  },
});

function syncWysiwygMode(shouldRefresh = false): void {
  const v = document.body.dataset.view;
  const on = v === 'visual' || (v === 'split' && splitWysiwyg);
  const changed = wysiwyg !== null && wysiwyg.isEnabled() !== on;
  wysiwygToggleBtn.setAttribute('aria-pressed', String(on));
  wysiwygToggleBtn.textContent = on ? '✎ Editing' : '✎ Visual edit';
  wysiwyg?.setEnabled(on);
  if (changed && shouldRefresh) {
    void refresh();
  }
}

function setView(v: View, persist = true): void {
  wysiwyg?.flush();
  document.body.dataset.view = v;
  workspaceLayout.setView(v, persist);
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-set-view]')) {
    b.setAttribute('aria-pressed', String(b.dataset.setView === v));
  }
  syncWysiwygMode(true);
  if (v === 'write' || v === 'split') {
    sourceEditor?.layout();
    if (v === 'write') sourceEditor?.focus();
  }
}

function setInspector(open: boolean, remember = true): void {
  document.body.dataset.inspector = open ? 'open' : 'closed';
  $('inspector-toggle').setAttribute('aria-pressed', String(open));
  workspaceLayout.setInspector(open, remember);
}

function resetLayout(): void {
  const defaultInspectorOpen = !narrow.matches;
  workspaceLayout.reset(defaultInspectorOpen);
  document.body.dataset.view = workspaceLayout.state.view;
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-set-view]')) {
    b.setAttribute('aria-pressed', String(b.dataset.setView === workspaceLayout.state.view));
  }
  document.body.dataset.inspector = defaultInspectorOpen ? 'open' : 'closed';
  $('inspector-toggle').setAttribute('aria-pressed', String(defaultInspectorOpen));
  syncWysiwygMode(true);
  sourceEditor?.layout();
  setStatus('Layout reset to default');
}

type Tab = 'diag' | 'res' | 'style' | 'review' | 'scripts';
const TABS: Tab[] = ['diag', 'res', 'style', 'review', 'scripts'];

function selectTab(t: Tab, focus = false): void {
  for (const x of TABS) {
    const tab = $(`tab-${x}`);
    const on = x === t;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`panel-${x}`).hidden = !on;
    if (on && focus) tab.focus();
  }
}

function openInspectorAt(t: Tab): void {
  setInspector(true);
  selectTab(t, true);
}

// ---------------------------------------------------------------- editor: cursor, counts
function getEditorText(): string {
  return sourceEditor?.getValue() ?? '';
}

function updateCursor(info?: CursorInfo): void {
  const cur = info ?? sourceEditor?.getCursorInfo() ?? { line: 0, col: 0, selected: 0 };
  cursorEl.textContent = `Ln ${cur.line + 1}, Col ${cur.col + 1}${cur.selected > 0 ? ` · ${cur.selected} selected` : ''}`;
}

function updateCounts(): void {
  const raw = getEditorText();
  const t = raw.trim();
  const words = t === '' ? 0 : t.split(/\s+/).length;
  wordsEl.textContent = `${words.toLocaleString()} word${words === 1 ? '' : 's'} · ${raw.length.toLocaleString()} chars`;
}

function setDriveBanner(msg: string | null, label?: string, action?: () => void): void {
  if (!msg) {
    driveBanner.hidden = true;
    return;
  }
  driveMsg.textContent = msg;
  driveConnect.hidden = !action;
  if (action) {
    driveConnect.textContent = label ?? 'Connect Google Drive';
    driveConnect.onclick = action;
  }
  driveDismiss.hidden = !action;
  driveDismiss.onclick = () => {
    driveBanner.hidden = true;
  };
  driveBanner.hidden = false;
  if (action) driveConnect.focus();
}

const drive = createDriveController({
  getText: () => getEditorText(),
  getSuggestedName: () => suggestedSaveName(fileName, usesMarkdown2Features(getEditorText())),
  loadDocument: (name, text) => {
    load({ name, text }, { kind: 'drive' });
  },
  onSaved: (text, name) => {
    savedText = text;
    isUntitled = false;
    fileHandle = undefined;
    docUrl = null;
    autosave = true;
    setDocName(name);
    updateSaveState();
  },
  onStateChange: () => {
    updateSaveState();
  },
  announce: (msg, sticky) => {
    setStatus(msg, sticky);
  },
  setBanner: setDriveBanner,
});

function updateSaveState(): void {
  const d = drive.link;
  if (d !== null) {
    if (d.status === 'saving') {
      saveStateEl.dataset.state = 'dirty';
      saveStateEl.textContent = 'Saving to Google Drive…';
    } else if (d.status === 'signin') {
      saveStateEl.dataset.state = 'dirty';
      saveStateEl.textContent = '⚠ Sign-in needed · click Save';
    } else if (d.status === 'readonly') {
      saveStateEl.dataset.state = 'saved';
      saveStateEl.textContent = 'Read-only in Google Drive · Save makes a copy';
    } else if (d.status === 'error') {
      saveStateEl.dataset.state = 'dirty';
      saveStateEl.textContent = `⚠ Drive save failed${d.error ? ` · ${d.error}` : ''}`;
    } else if (d.status === 'dirty' || drive.dirty) {
      saveStateEl.dataset.state = 'dirty';
      saveStateEl.textContent = 'Unsaved changes · Google Drive';
    } else {
      saveStateEl.dataset.state = 'saved';
      saveStateEl.textContent = 'Saved to Google Drive';
    }
    return;
  }
  const value = getEditorText();
  if (docUrl !== null) {
    const dirty = savedText !== value;
    saveStateEl.dataset.state = dirty ? 'dirty' : 'saved';
    saveStateEl.textContent = dirty
      ? `Edited copy from ${docUrl.host} · not autosaved`
      : `Opened from ${docUrl.host} · edits not autosaved`;
    return;
  }
  if (savedText === null) {
    saveStateEl.dataset.state = 'draft';
    saveStateEl.textContent = 'Local draft · autosaved';
  } else if (savedText === value) {
    saveStateEl.dataset.state = 'saved';
    saveStateEl.textContent = 'Saved';
  } else {
    saveStateEl.dataset.state = 'dirty';
    saveStateEl.textContent = 'Unsaved changes · draft autosaved';
  }
}

function setDocName(name: string): void {
  fileName = name;
  docNameEl.textContent = name;
  document.title = `${name} · Markdown2`;
}

function logUnloadedResources(r: PipelineResult): void {
  const handled = handlers.types('view');
  for (const entry of r.resources.values()) {
    const { node, result } = entry;
    if (result.state === 'locked') {
      const gate = gatedStages(node, registry, grants)[0];
      if (gate?.decoder.id === 'uri') {
        const rawUri = new TextDecoder().decode(node.resource.payload).trim();
        const diag = diagnoseRemoteUri(rawUri, docUrl, permissionPolicy);
        logBlockedFetch(permissionPolicy, node, rawUri, diag.url?.origin ?? null, diag.reason);
      } else if (gate !== undefined) {
        logLockedKey(permissionPolicy, node, gate.decoder.id, result.error === 'key-rejected');
      }
    } else if (result.state === 'unsupported') {
      logUnsupportedResource(permissionPolicy, node, 'encoding');
    } else if (result.state === 'failed') {
      logDecodeFailure(permissionPolicy, node, result.error ?? 'decode-error', result.detail);
    } else if (
      result.state === 'decoded' &&
      node.rel !== 'metadata' &&
      node.rel !== 'stylesheet' &&
      node.rel !== 'attachment' &&
      !hasHandler(handled, node.resource.type)
    ) {
      const essence = typeEssence(node.resource.type);
      const suggestion =
        essence !== undefined && Object.hasOwn(DID_YOU_MEAN, essence) ? DID_YOU_MEAN[essence] : undefined;
      logUnsupportedResource(permissionPolicy, node, 'type', suggestion);
    }
  }
}

// ---------------------------------------------------------------- pipeline
async function refresh(): Promise<void> {
  controller?.abort();
  const ctl = new AbortController();
  controller = ctl;
  const mine = ++seq;
  const srcText = getEditorText();
  if (isUntitled) {
    const nextName = suggestedSaveName(fileName, usesMarkdown2Features(srcText));
    if (nextName !== fileName) setDocName(nextName);
  }
  try {
    const r = await runPipeline(srcText, {
      registry,
      grants,
      handlers,
      uriPolicy,
      ...(docUrl ? { baseUri: docUrl.href } : {}),
      resolveKeys: (node, _stage, decoderId) => permissionPolicy.keysFor(node, decoderId),
      onHandlerError: (info) => {
        logHandlerError(permissionPolicy, info);
      },
      codeFence,
      sourceLines: true,
      signal: ctl.signal,
    });
    if (mine !== seq) return; // a newer run superseded this one
    current = r;
    logUnloadedResources(r);
    preview.innerHTML = r.html; // renderHtml escapes everything it emits
    if (!wysiwyg?.isEnabled()) {
      enhanceTables(preview);
    }
    userScriptStyles = [];
    if (userScriptsEnabled) {
      const localScripts = await listLocalScripts();
      const resourceTypes = new Set<string>();
      for (const res of r.resources.values()) {
        if (res.result.state === 'decoded') {
          const ess = typeEssence(res.node.resource.type);
          if (ess) resourceTypes.add(ess);
        }
      }
      lastScriptOutcome = await userscriptRunner.runOnPreview(
        preview,
        localScripts,
        { target: docUrl ? docUrl.href : `local:${fileName}`, resourceTypes },
        { title: fileName, url: docUrl?.href ?? null },
      );
      if (mine !== seq) return;
      userScriptStyles = lastScriptOutcome.styles;
    } else {
      userscriptRunner.runCleanups();
      lastScriptOutcome = { styles: [], errors: [], timings: [] };
    }
    applyStyles();
    renderStylePanel(r.styles);
    renderResourcePanel(r);
    decoratePreview(r);
    wysiwyg?.decorate();
    await reviewManager.syncDocument(getEditorText(), r.reviews);
    if (mine !== seq) return;
    lastDetachedReviewIds = paintReviewHighlights(preview, reviewManager.getAll());
    renderReviewPanel();
    await renderScriptsPanel();
    const extraDiags: Diagnostic[] = lastScriptOutcome.errors.map((e) => ({
      code: 'decode-error',
      message: `Display script "${e.name}" failed: ${e.message}`,
      line: 0,
    }));
    showDiagnostics([...r.diagnostics, ...extraDiags]);
  } catch (e) {
    if (mine === seq) {
      const msg = e instanceof Error ? e.message : String(e);
      permissionPolicy.error(`Render failed: ${msg}`);
      setStatus(`Render failed: ${msg}`, true);
    }
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
function schedule(): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    if (autosave) localStorage.setItem(DRAFT_KEY, getEditorText());
    updateCounts();
    void refresh();
  }, 250);
}
/** Write a pending autosave now, before the editor content is replaced. */
function flushDraft(): void {
  if (timer === undefined) return;
  clearTimeout(timer);
  timer = undefined;
  if (autosave) localStorage.setItem(DRAFT_KEY, getEditorText());
}

// ---------------------------------------------------------------- styles
function currentSelection(model: StyleModel): StyleSelection {
  const sel = selectionFor(model, prefs);
  for (const g of model.groups) {
    const o = overrides.get(g.key);
    if (o === undefined) continue;
    const valid = g.kind === 'toggle' ? typeof o === 'boolean' : g.members.some((m) => m.id === o);
    if (valid) sel.set(g.key, o);
  }
  return sel;
}

function applyStyles(): void {
  document.getElementById('unstyled')?.setAttribute('aria-pressed', String(!docStyles));
  const tag = $('style-state');
  tag.textContent = docStyles ? 'Document styles' : 'Unstyled';
  tag.dataset.off = String(!docStyles);
  if (!current) return;
  const author = docStyles ? appliedSheets(current.styles, currentSelection(current.styles)) : [];
  const quota = new ByteQuota(Math.max(0, current.quota.limit - current.quota.used));
  try {
    const userSheets = [
      ...(userCss.trim() === '' ? [] : [userCss]),
      ...userScriptStyles.filter((s) => s.trim() !== ''),
    ];
    cascadeSheet.replaceSync(composeCascade({ author, user: userSheets, quota }));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    permissionPolicy.warn(`Styles not applied: ${msg}`);
    setStatus(`Styles not applied: ${msg}`, true);
  }
}

function toggleUnstyled(): void {
  docStyles = !docStyles;
  applyStyles();
  if (current) {
    renderStylePanel(current.styles);
    renderInlineStyles(current.styles);
  }
  setStatus(docStyles ? 'Document styles on' : 'Unstyled view');
}

function checkboxRow(text: string, checked: boolean, onChange: (on: boolean) => void): HTMLLabelElement {
  const label = el('label', 'opt');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.addEventListener('change', () => {
    onChange(box.checked);
  });
  label.append(box, el('span', undefined, text));
  return label;
}

/** Style controls live in reader chrome, outside the styled surface (§8.3). */
function renderStylePanel(model: StyleModel): void {
  const panel = $('style-controls');
  panel.replaceChildren();
  const sel = currentSelection(model);
  panel.append(
    el('h3', 'panel-sub', 'Reader'),
    checkboxRow('Use document styles', docStyles, (on) => {
      docStyles = on;
      applyStyles();
      if (current) renderInlineStyles(current.styles);
    }),
    checkboxRow('Off by default for every document', localStorage.getItem(DOC_STYLES_KEY) === 'off', (on) => {
      localStorage.setItem(DOC_STYLES_KEY, on ? 'off' : 'on');
    }),
    el('h3', 'panel-sub', 'This document'),
  );
  if (model.groups.length === 0) {
    panel.append(el('p', 'panel-note', 'This document offers no style choices.'));
    return;
  }
  for (const g of model.groups) {
    const prefix = g.scopeLabel === undefined ? '' : `${g.scopeLabel} › `;
    if (g.kind === 'toggle') {
      const unavailable = g.members[0]?.css === null ? ' (unavailable)' : '';
      panel.append(
        checkboxRow(`${prefix}${g.name}${unavailable}`, sel.get(g.key) === true, (on) => {
          setToggle(g, on, 'panel');
        }),
      );
      continue;
    }
    const label = el('label', 'opt');
    label.append(el('span', undefined, `${prefix}${g.name}`));
    const select = el('select');
    for (const m of g.members) {
      const o = el('option', undefined, `${m.title ?? `(untitled ${m.id})`}${m.css === null ? ' (unavailable)' : ''}`);
      o.value = m.id;
      o.selected = sel.get(g.key) === m.id;
      select.append(o);
    }
    select.addEventListener('change', () => {
      setChoice(g, select.value, 'panel');
    });
    label.append(select);
    panel.append(label);
  }
}
// ---------------------------------------------------------------- inline controls in the page
/**
* Inline controls sit next to the resource or stylesheet they act on. They
* live in closed shadow roots, so document styles can hide or move the host
* but cannot relabel or restyle its contents. They never grant anything
* themselves: every grant still goes through a dialog in reader chrome
* (style.md §8.3), and the inspector panels remain the authoritative view.
*/
const inlineSheet = new CSSStyleSheet();
inlineSheet.replaceSync(`
:host { all: initial; display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem 0.6rem;
  font: 600 0.78rem/1.25 var(--sans, system-ui, sans-serif); color: var(--paper-ink, #25222c); }
:host([kind='actions']) { margin-top: 0.65rem; }
:host([kind='style']) { width: fit-content; max-width: 100%; box-sizing: border-box; margin: 0 0 1rem;
  padding: 0.4rem 0.7rem; border: 1px solid var(--rule, #e0d7c7); border-radius: 10px;
  background: var(--surface, #fbf8f2); font-weight: 500; }
button { font: inherit; font-weight: 600; padding: 0.45rem 0.85rem; border-radius: 7px;
  border: 1px solid var(--teal, #0f6b5f); background: var(--teal, #0f6b5f); color: var(--on-teal, #fff); cursor: pointer; }
button:hover { filter: brightness(1.08); }
.k { font-size: 0.62rem; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted, #706979); font-weight: 600; }
label { display: inline-flex; align-items: center; gap: 0.5rem; cursor: pointer; }
input { accent-color: var(--teal, #0f6b5f); width: 1rem; height: 1rem; margin: 0; }
select { font: inherit; padding: 0.3rem 0.45rem; border-radius: 7px; border: 1px solid var(--rule-strong, #cbbfa9);
  background: var(--paper, #fff); color: inherit; }
:is(button, input, select):focus-visible { outline: 2px solid var(--gold, #b0802a); outline-offset: 2px; }
@media print { :host { display: none; } }
`);
function shadowHost(tag: string, kind: 'actions' | 'style'): [HTMLElement, ShadowRoot] {
  const host = document.createElement(tag);
  host.setAttribute('kind', kind);
  const root = host.attachShadow({ mode: 'closed' });
  root.adoptedStyleSheets = [inlineSheet];
  return [host, root];
}
type StyleSource = 'panel' | 'inline';
let inlineStyleSync: (() => void)[] = [];
function setToggle(g: StyleGroup, on: boolean, from: StyleSource): void {
  overrides.set(g.key, on);
  prefs.toggles.set(g.name, on);
  savePrefs();
  styleChanged(from);
}
function setChoice(g: StyleGroup, id: string, from: StyleSource): void {
  overrides.set(g.key, id);
  const m = g.members.find((x) => x.id === id);
  if (m?.title !== undefined) prefs.choices.set(g.name, m.title);
  savePrefs();
  styleChanged(from);
}
/** Apply, then bring the other set of controls up to date without stealing focus. */
function styleChanged(from: StyleSource): void {
  applyStyles();
  if (from === 'inline' && current) renderStylePanel(current.styles);
  for (const sync of inlineStyleSync) sync();
}
/** One control per group, placed where the group's first stylesheet sits in its document. */
function renderInlineStyles(model: StyleModel): void {
  for (const e of preview.querySelectorAll('m2-style-control')) e.remove();
  inlineStyleSync = [];
  if (!docStyles) return; // the controls would do nothing
  for (const g of model.groups) {
    const first = g.members[0];
    if (!first) continue;
    document.getElementById(`m2-${first.id}`)?.before(styleControl(model, g));
  }
}
function styleControl(model: StyleModel, g: StyleGroup): HTMLElement {
  const [host, root] = shadowHost('m2-style-control', 'style');
  const label = el('label');
  const name = el('span', undefined, g.name);
  if (g.kind === 'toggle') {
    const box = el('input');
    box.type = 'checkbox';
    box.disabled = g.members[0]?.css === null;
    const sync = (): void => {
      box.checked = currentSelection(model).get(g.key) === true;
    };
    sync();
    inlineStyleSync.push(sync);
    box.addEventListener('change', () => {
      setToggle(g, box.checked, 'inline');
    });
    label.append(box, name);
  } else {
    const select = el('select');
    for (const m of g.members) {
      const o = el('option', undefined, `${m.title ?? `(untitled ${m.id})`}${m.css === null ? ' (unavailable)' : ''}`);
      o.value = m.id;
      select.append(o);
    }
    const sync = (): void => {
      const v = currentSelection(model).get(g.key);
      if (typeof v === 'string') select.value = v;
    };
    sync();
    inlineStyleSync.push(sync);
    select.addEventListener('change', () => {
      setChoice(g, select.value, 'inline');
    });
    label.append(name, select);
  }
  root.append(el('span', 'k', 'Style'), label);
  return host;
}

function ensureCssEditor(): EmbeddedCodeEditor {
  if (cssCodeEditor === null) {
    cssCodeEditor = createCodeEditor({
      container: $('user-css-editor'),
      language: 'css',
      themeId: resolvedThemeId(),
      value: userCss,
    });
  }
  return cssCodeEditor;
}

function editUserStyles(): void {
  const dialog = $<HTMLDialogElement>('user-css');
  renderAppearanceThemes();
  const docStylesChk = $<HTMLInputElement>('appearance-doc-styles');
  docStylesChk.checked = docStyles;
  docStylesChk.onchange = () => {
    docStyles = docStylesChk.checked;
    localStorage.setItem(DOC_STYLES_KEY, docStyles ? 'on' : 'off');
    applyStyles();
    setStatus(docStyles ? 'Document styles restored' : 'Document styles off (unstyled view)');
  };
  dialog.returnValue = '';
  dialog.addEventListener(
    'close',
    () => {
      if (dialog.returnValue !== 'ok' || !cssCodeEditor) return;
      userCss = cssCodeEditor.getValue();
      localStorage.setItem(USER_CSS_KEY, userCss);
      applyStyles();
      setStatus('Your styles were saved');
    },
    { once: true },
  );
  dialog.showModal();
  const ed = ensureCssEditor();
  ed.setValue(userCss);
  requestAnimationFrame(() => {
    ed.layout();
    ed.focus();
  });
}

// ---------------------------------------------------------------- resource actions
const STATE_LABEL: Record<DecodeState, string> = {
  decoded: 'Decoded',
  locked: 'Locked',
  unsupported: 'Unsupported',
  failed: 'Failed',
};

function addButton(bar: HTMLElement, text: string, label: string, onClick: () => void, primary = false): void {
  const b = el('button', primary ? 'btn primary' : 'btn', text);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  bar.append(b);
}

function emptyState(text: string, code?: string): HTMLLIElement {
  const li = el('li', 'empty', text);
  if (code !== undefined) {
    li.append(el('br'), el('code', undefined, code));
  }
  return li;
}

/** Scroll the preview to a resource and let it glow briefly. */
function revealInPreview(id: string): void {
  if (document.body.dataset.view === 'write') setView('split');
  if (narrow.matches) setInspector(false, false);
  const target = document.getElementById(`m2-${id}`);
  if (!target) return;
  revealTabPanel(target);
  target.scrollIntoView({ block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  glow(target);
}

/** A brief gold glow around an element in the page. */
function glow(target: HTMLElement): void {
  if (reduceMotion.matches) return;
  target.animate(
    [
      { boxShadow: '0 0 0 0 transparent' },
      { boxShadow: '0 0 0 6px color-mix(in oklab, var(--color-brand) 45%, transparent)' },
      { boxShadow: '0 0 0 0 transparent' },
    ],
    { duration: 1400, easing: 'ease-out' },
  );
}

/**
 * Decode states and grant controls are shown in reader chrome, never inside
 * the styled preview, where document CSS could fake or hide them (§8.3).
 */
function renderResourcePanel(r: PipelineResult): void {
  const list = $('res-list');
  list.replaceChildren();
  const count = $('res-count');
  count.textContent = String(r.resources.size);
  const locked = [...r.resources.values()].some((e) => e.result.state === 'locked');
  if (locked) count.dataset.tone = 'bad';
  else delete count.dataset.tone;
  if (r.resources.size === 0) {
    list.append(emptyState('No resources yet. Embed one with', '<<<NAME type="text/plain"'));
    return;
  }
  for (const entry of r.resources.values()) {
    const li = el('li', 'res');
    const label = describeNode(entry.node);
    const { state, error } = entry.result;
    li.dataset.state = state;

    const go = el('button', 'res-name');
    go.type = 'button';
    go.title = 'Show in the page';
    const seal = el('span', 'seal');
    seal.setAttribute('aria-hidden', 'true');
    go.append(seal, el('span', undefined, label));
    go.setAttribute('aria-label', `${label}: ${state}${error === undefined ? '' : ` (${error})`}. Show in the page.`);
    go.addEventListener('click', () => {
      revealInPreview(entry.node.id);
    });

    const meta = el('div', 'res-meta');
    meta.append(el('span', 'chip', STATE_LABEL[state]));
    if (error !== undefined) meta.append(el('span', 'chip err', error));
    const enc = entry.node.resource.encoding.join(' ');
    meta.append(el('span', undefined, `${entry.node.resource.type ?? '(no type)'}${enc === 'utf-8' ? '' : ` · ${enc}`}`));

    const actions = el('div', 'res-actions');
    if (state === 'locked') addButton(actions, 'Unlock…', `Unlock ${label}`, () => void unlock(entry), true);
    const need =
      state === 'decoded' && entry.result.bytes !== undefined
        ? remoteNeed(entry.node.resource.type, entry.result.bytes, location.origin)
        : null;
    if (need !== null && !remoteAllowed(entry.node, need.origin)) {
      meta.append(el('span', 'chip', 'Not loaded'));
      addButton(actions, 'Load…', `Load ${label} from ${need.label}`, () => void allowRemote(entry, need), true);
    }
    if (state === 'decoded') addButton(actions, 'Save', `Save ${label}`, () => save(entry, 'decoded'));
    addButton(actions, 'Save raw', `Save raw payload of ${label}`, () => save(entry, 'raw'));

    li.append(go, meta, actions);
    list.append(li);
  }
}

function save(entry: ResolvedResource, form: 'raw' | 'decoded'): void {
  const plan = planSave(entry, form);
  if (!plan) return;
  let name = plan.name;
  if (
    plan.requested !== undefined &&
    confirm(
      `The document asks to save this as "${plan.requested}".\n\nThat extension may execute or render actively when opened. Use it instead of "${plan.name}"?`,
    )
  ) {
    name = plan.requested;
  }
  downloadBytes(plan.bytes, name);
  setStatus(`Downloaded ${name}`);
}
/** Permission for a view that reaches the network: this resource once, or the whole site from now on. */
async function allowRemote(entry: ResolvedResource, need: RemoteNeed): Promise<void> {
  const label = describeNode(entry.node);
  const choice = await askRemote(
    label,
    need.label,
    new URL(need.origin).host,
    'Its content runs in a sandboxed frame and cannot reach this app.',
  );
  if (choice === null) return;
  if (choice === 'always') allowOrigin(need.origin);
  else embeds.grant(entry.node, 0);
  await refresh();
}

type RemoteChoice = 'once' | 'always';

/** One dialog, in reader chrome, for every remote load. `alwaysHost` null hides "always allow". */
function askRemote(label: string, where: string, alwaysHost: string | null, detail: string): Promise<RemoteChoice | null> {
  const dialog = $<HTMLDialogElement>('remote');
  $('remote-title').textContent = `Load from ${where}?`;
  $('remote-desc').textContent = `“${label}” wants to load content from ${where}. That site will learn that you opened this document. ${detail}`;
  const always = $<HTMLButtonElement>('remote-always');
  always.hidden = alwaysHost === null;
  always.textContent = alwaysHost === null ? 'Always allow this site' : `Always allow ${alwaysHost}`;
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        const v = dialog.returnValue;
        resolve(v === 'once' ? 'once' : v === 'always' && alwaysHost !== null ? 'always' : null);
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
  });
}


function askEncrypt(req: EncryptPromptRequest): Promise<EncryptPromptResult | null> {
  defineHonestPasswordInput();
  const dialog = $<HTMLDialogElement>('encrypt-dlg');
  const form = dialog.querySelector('form');
  if (!form) return Promise.resolve(null);
  form.reset();
  $('encrypt-title').textContent = req.compress ? 'Compress & encrypt with age' : 'Encrypt with age';
  $('encrypt-desc').textContent = req.inResource
    ? 'Encrypt this resource block in place.'
    : 'Encrypt the selected text as a Markdown2 resource block.';
  const passphraseWrap = $('encrypt-passphrase-wrap');
  const passphraseEl = $<HonestPasswordInput>('encrypt-passphrase');
  const passphraseErr = $('encrypt-passphrase-err');
  const recipientWrap = $('encrypt-recipient-wrap');
  const keyInput = $<HTMLInputElement>('encrypt-key');
  const okBtn = $<HTMLButtonElement>('encrypt-ok-btn');
  const typeWrap = $('encrypt-type-wrap');
  const typeInput = $<HTMLInputElement>('encrypt-type');
  const titleInput = $<HTMLInputElement>('encrypt-title-input');
  const wrapInput = $<HTMLInputElement>('encrypt-wrap');

  typeWrap.hidden = req.inResource;
  typeInput.value = req.defaultType;
  titleInput.value = req.defaultTitle;
  wrapInput.checked = req.defaultWrapped;
  passphraseEl.value = '';
  passphraseErr.hidden = true;
  passphraseErr.textContent = '';
  passphraseWrap.hidden = false;
  recipientWrap.hidden = true;
  keyInput.required = false;

  const focusPassphrase = (): void => {
    const inner = passphraseEl.shadowRoot?.getElementById('pwdInput');
    if (inner instanceof HTMLElement) inner.focus();
    else passphraseEl.focus();
  };

  const selectedKind = (): 'passphrase' | 'recipient' => {
    const checked = form.querySelector<HTMLInputElement>('input[name="kind"]:checked');
    return checked?.value === 'recipient' ? 'recipient' : 'passphrase';
  };

  const onKindChange = (e: Event): void => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.name !== 'kind') return;
    if (t.value === 'recipient') {
      passphraseWrap.hidden = true;
      passphraseErr.hidden = true;
      recipientWrap.hidden = false;
      keyInput.required = true;
      keyInput.focus();
    } else {
      recipientWrap.hidden = true;
      keyInput.required = false;
      passphraseWrap.hidden = false;
      focusPassphrase();
    }
  };

  const onEntropyChange = (): void => {
    if (passphraseEl.value !== '' && !passphraseErr.hidden) {
      passphraseErr.hidden = true;
    }
  };

  const onPassphraseKeydown = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter') return;
    const target = e.composedPath()[0];
    if (target instanceof HTMLButtonElement) return;
    e.preventDefault();
    form.requestSubmit(okBtn);
  };

  const onSubmit = (e: SubmitEvent): void => {
    const submitter = e.submitter as HTMLButtonElement | null;
    if (submitter && submitter.value !== 'ok') return;
    if (selectedKind() === 'passphrase' && passphraseEl.value === '') {
      e.preventDefault();
      passphraseErr.textContent = 'Enter a passphrase.';
      passphraseErr.hidden = false;
      focusPassphrase();
    }
  };

  form.addEventListener('change', onKindChange);
  form.addEventListener('submit', onSubmit);
  passphraseEl.addEventListener('entropy-change', onEntropyChange);
  passphraseEl.addEventListener('keydown', onPassphraseKeydown);

  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        form.removeEventListener('change', onKindChange);
        form.removeEventListener('submit', onSubmit);
        passphraseEl.removeEventListener('entropy-change', onEntropyChange);
        passphraseEl.removeEventListener('keydown', onPassphraseKeydown);
        const data = new FormData(form);
        const wrapped = wrapInput.checked;
        const kind = data.get('kind') === 'recipient' ? 'recipient' : 'passphrase';
        const passphraseVal = passphraseEl.value;
        passphraseEl.value = ''; // do not leave the key in the DOM
        form.reset(); // do not leave the key in the DOM
        if (dialog.returnValue !== 'ok') {
          resolve(null);
          return;
        }
        const rawKey = data.get('key');
        const value =
          kind === 'recipient'
            ? typeof rawKey === 'string'
              ? rawKey.trim()
              : ''
            : passphraseVal;
        if (value === '') {
          resolve(null);
          return;
        }
        const rawType = data.get('type');
        const rawTitle = data.get('title');
        resolve({
          key: { kind, value },
          type: typeof rawType === 'string' && rawType.trim() !== '' ? rawType.trim() : req.defaultType,
          title: typeof rawTitle === 'string' ? rawTitle.trim() : '',
          wrapped,
        });
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
    focusPassphrase();
  });
}

function askLink(req: LinkPromptRequest): Promise<LinkPromptResult | null> {
  const dialog = $<HTMLDialogElement>('wysiwyg-link-dlg');
  const form = dialog.querySelector('form');
  if (!form) return Promise.resolve(null);
  const textInput = $<HTMLInputElement>('wysiwyg-link-text');
  const hrefInput = $<HTMLInputElement>('wysiwyg-link-href');
  textInput.value = req.text;
  hrefInput.value = req.href;
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        const res =
          dialog.returnValue === 'ok'
            ? { text: textInput.value, href: hrefInput.value.trim() }
            : null;
        form.reset();
        resolve(res);
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
    hrefInput.focus();
    hrefInput.select();
  });
}

function askFenceEdit(req: FenceEditRequest): Promise<FenceEditResult | null> {
  const dialog = $<HTMLDialogElement>('wysiwyg-fence-dlg');
  const form = dialog.querySelector('form');
  if (!form) return Promise.resolve(null);
  $('wysiwyg-fence-title').textContent = req.isNew ? 'Insert code block' : 'Edit code block';
  const langInput = $<HTMLInputElement>('wysiwyg-fence-lang');
  const bodyInput = $<HTMLTextAreaElement>('wysiwyg-fence-body');
  langInput.value = req.lang;
  bodyInput.value = req.body;
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        const res =
          dialog.returnValue === 'ok'
            ? { lang: langInput.value.trim(), body: bodyInput.value }
            : null;
        form.reset();
        resolve(res);
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
    if (req.isNew) langInput.focus();
    else bodyInput.focus();
  });
}

function askResourceEdit(req: ResourceEditRequest): Promise<ResourceEditResult | null> {
  const dialog = $<HTMLDialogElement>('wysiwyg-res-dlg');
  const form = dialog.querySelector('form');
  if (!form) return Promise.resolve(null);
  $('wysiwyg-res-title').textContent = req.isNew ? 'Insert resource block' : 'Edit resource block';
  $('wysiwyg-res-note').textContent = req.encoded
    ? `Encoding: ${req.encoding}. Editing raw encoded payload.`
    : 'Opaque, typed Markdown2 resource block.';
  const typeInput = $<HTMLInputElement>('wysiwyg-res-type');
  const tokenInput = $<HTMLInputElement>('wysiwyg-res-token');
  const titleInput = $<HTMLInputElement>('wysiwyg-res-title-input');
  const relInput = $<HTMLInputElement>('wysiwyg-res-rel');
  const payloadInput = $<HTMLTextAreaElement>('wysiwyg-res-payload');
  const wrapInput = $<HTMLInputElement>('wysiwyg-res-wrapped');

  typeInput.value = req.type;
  tokenInput.value = req.token;
  titleInput.value = req.title;
  relInput.value = req.rel;
  payloadInput.value = req.payload;
  wrapInput.checked = req.wrapped;

  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        const res: ResourceEditResult | null =
          dialog.returnValue === 'ok'
            ? {
                spec: {
                  type: typeInput.value.trim() || 'text/plain',
                  token: tokenInput.value.trim() || 'RES',
                  title: titleInput.value.trim() || undefined,
                  rel: relInput.value.trim() || 'inline',
                  encoding: req.encoding && req.encoding !== 'utf-8' ? req.encoding : undefined,
                  wrapped: wrapInput.checked,
                  payload: payloadInput.value,
                },
              }
            : null;
        form.reset();
        resolve(res);
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
    if (req.isNew) typeInput.focus();
    else payloadInput.focus();
  });
}

function askWrap(): Promise<WrapPromptResult | null> {
  const dialog = $<HTMLDialogElement>('wrap-dlg');
  const form = dialog.querySelector('form');
  if (!form) return Promise.resolve(null);
  form.reset();
  const typeInput = $<HTMLInputElement>('wrap-type');
  const tokenInput = $<HTMLInputElement>('wrap-token');
  const titleInput = $<HTMLInputElement>('wrap-title-input');
  const wrapInput = $<HTMLInputElement>('wrap-compat');
  typeInput.value = 'text/markdown';
  tokenInput.value = 'RES';
  titleInput.value = '';
  wrapInput.checked = false;

  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        const result: WrapPromptResult | null =
          dialog.returnValue === 'ok'
            ? {
                type: typeInput.value.trim() || 'text/markdown',
                token: tokenInput.value.trim() || 'RES',
                title: titleInput.value.trim(),
                wrapped: wrapInput.checked,
              }
            : null;
        form.reset();
        resolve(result);
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
    typeInput.focus();
  });
}

function askKey(description: string): Promise<KeyGrant | null> {
  const dialog = $<HTMLDialogElement>('unlock');
  const form = dialog.querySelector('form');
  if (!form) return Promise.resolve(null);
  $('unlock-desc').textContent = description;
  form.reset();
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        const data = new FormData(form);
        form.reset(); // do not leave the key in the DOM
        if (dialog.returnValue !== 'ok') {
          resolve(null);
          return;
        }
        const kind = data.get('kind') === 'identity' ? 'identity' : 'passphrase';
        const raw = data.get('key');
        const value = typeof raw === 'string' ? (kind === 'identity' ? raw.trim() : raw) : '';
        resolve(value === '' ? null : { kind, value });
      },
      { once: true },
    );
    dialog.returnValue = '';
    dialog.showModal();
  });
}

/** Per-resource unlock (§5.5). Never triggered automatically. */
async function unlock(entry: ResolvedResource): Promise<void> {
  const { node } = entry;
  const gate = nextGate(node, registry, grants);
  if (!gate) return;
  const label = describeNode(node);

  if (gate.decoder.id === 'uri') {
    const uri = new TextDecoder().decode(node.resource.payload).trim();
    const u = resolveRemoteUri(uri, docUrl);
    const choice = await askRemote(
      label,
      u?.host ?? uri,
      u === null ? null : u.host,
      'Whatever it sends is treated as the declared type, nothing else.',
    );
    if (choice === null) return;
    if (choice === 'always' && u !== null) allowOrigin(u.origin);
    else grants.grant(node, gate.stage);
    await refresh();
    return;
  }

  const keyStages = node.resource.encoding
    .map((id, stage) => ({ id, stage }))
    .filter(({ id }) => registry.get(id)?.capability === 'key');
  const layer = keyStages.findIndex((s) => s.stage === gate.stage) + 1;
  const key = await askKey(`${label}: layer ${layer} of ${keyStages.length} (${gate.decoder.id})`);
  if (!key) return;
  grants.grant(node, gate.stage, key);
  await refresh();
  if (current?.resources.get(node.id)?.result.error === 'key-rejected') {
    setStatus(`Key rejected for ${label}`, true);
    return;
  }
  setStatus('');
  await offerBatch(node.id, gate.decoder.id, key);
}

/** Explicit batch grant with its scope shown first; children revealed later are excluded. */
async function offerBatch(exceptId: string, decoderId: string, key: KeyGrant): Promise<void> {
  if (!current) return;
  const nodes = collectResources(current.resolved)
    .filter((e) => e.result.state === 'locked' && e.node.id !== exceptId)
    .map((e) => e.node);
  const scope = batchScope(nodes, decoderId, grants);
  if (scope.length === 0) return;
  const names = [...new Set(scope.map((t) => describeNode(t.node)))];
  if (
    !confirm(
      `Use the same key for ${names.length} other locked resource(s)?\n\n${names.join('\n')}\n\nResources revealed later are not included.`,
    )
  )
    return;
  applyBatchGrant(grants, scope, key);
  await refresh();
}
interface InlineAction {
  text: string;
  label: string;
  run: () => void;
}
/** What a resource's inline button should offer, if anything. */
function inlineActions(entry: ResolvedResource): InlineAction[] {
  const { node, result } = entry;
  const label = describeNode(node);
  if (result.state === 'locked') {
    const gate = gatedStages(node, registry, grants)[0];
    if (gate?.decoder.id === 'uri') {
      const host = resolveRemoteUri(new TextDecoder().decode(node.resource.payload).trim(), docUrl)?.host ?? 'the web';
      return [{ text: `Load from ${host}…`, label: `Load ${label} from ${host}`, run: () => void unlock(entry) }];
    }
    return [{ text: '🔒 Unlock…', label: `Unlock ${label}`, run: () => void unlock(entry) }];
  }
  if (result.state === 'decoded' && result.bytes !== undefined) {
    const need = remoteNeed(node.resource.type, result.bytes, location.origin);
    if (need !== null && !remoteAllowed(node, need.origin)) {
      const host = new URL(need.origin).host;
      return [{ text: `Load from ${host}…`, label: `Load ${label} from ${need.label}`, run: () => void allowRemote(entry, need) }];
    }
  }
  return [];
}
/** Put load/unlock buttons next to each resource, and style controls next to their stylesheets. */
function decoratePreview(r: PipelineResult): void {
  for (const entry of r.resources.values()) {
    const actions = inlineActions(entry);
    if (actions.length === 0) continue;
    const res = document.getElementById(`m2-${entry.node.id}`);
    if (!res || res.dataset.m2Shown !== undefined) continue;
    const slot = res.querySelector(':scope > md2-view .m2-load-slot') ?? res.querySelector(':scope > md2-fallback');
    if (!slot) continue;
    const [host, root] = shadowHost('m2-actions', 'actions');
    for (const a of actions) {
      const b = el('button', undefined, a.text);
      b.type = 'button';
      b.setAttribute('aria-label', a.label);
      b.addEventListener('click', a.run);
      root.append(b);
    }
    slot.append(host);
  }
  renderInlineStyles(r.styles);
}

// ---------------------------------------------------------------- diagnostics
function jumpToLine(line: number): void {
  if (document.body.dataset.view === 'read' || document.body.dataset.view === 'visual') setView('split');
  sourceEditor?.jumpToLine(line, true);
}

function showDiagnostics(diags: readonly Diagnostic[]): void {
  diagList.replaceChildren();
  const n = diags.length;
  const count = $('diag-count');
  count.textContent = String(n);
  count.dataset.tone = n > 0 ? 'bad' : 'ok';
  diagSummary.textContent = n === 0 ? '✓ Well-formed' : `${n} diagnostic${n === 1 ? '' : 's'}`;
  diagSummary.dataset.tone = n > 0 ? 'bad' : 'ok';
  if (n === 0) diagList.append(emptyState('No diagnostics. The document is well-formed.'));

  for (const d of diags) {
    // Lines of nested documents are relative to their own payload: no jump.
    const jumpable = d.nodeId === undefined || !d.nodeId.includes('/');
    const li = el('li');
    const line = el('span', 'diag-line', jumpable ? `L${d.line + 1}` : `↳${d.line + 1}`);
    const code = el('span', 'diag-code', d.nodeId === undefined ? d.code : `${d.code} · ${d.nodeId}`);
    const msg = el('span', 'diag-msg', d.message);
    if (jumpable) {
      const b = el('button', 'diag');
      b.type = 'button';
      b.setAttribute('aria-label', `Line ${d.line + 1}: ${d.code}. ${d.message}. Jump to line.`);
      b.addEventListener('click', () => {
        jumpToLine(d.line);
      });
      b.append(line, code, msg);
      li.append(b);
    } else {
      const div = el('div', 'diag static');
      div.title = 'Line numbers inside nested documents are relative to their own payload.';
      div.append(line, code, msg);
      li.append(div);
    }
    diagList.append(li);
  }
  sourceEditor?.setDiagnostics(diags);
}
// ---------------------------------------------------------------- source/page sync (split view)
/** Clicks on these never move the editor: they have their own job. */
const INTERACTIVE =
  'a, button, input, select, textarea, summary, label, iframe, m2-actions, m2-style-control, m2-grid-tools, thead th, .m2-col-resize';
/** Source and page are both visible. */
function isSplit(): boolean {
  return document.body.dataset.view === 'split';
}
/** Scroll the page to the visible block that starts closest before `line`. */
function seekPreview(line: number): void {
  let best: HTMLElement | null = null;
  let bestLine = -1;
  for (const node of preview.querySelectorAll<HTMLElement>('[data-m2-line]')) {
    const l = Number(node.dataset.m2Line);
    if (!Number.isFinite(l) || l > line || l < bestLine) continue;
    if (node.getClientRects().length === 0) continue; // hidden, e.g. stylesheets
    best = node; // ties: the later (deeper) element wins
    bestLine = l;
  }
  if (!best) return;
  best.scrollIntoView({ block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  glow(best);
}
/** Put the caret at the start of `line` in the source, without selecting it. */
function seekEditor(line: number): void {
  sourceEditor?.jumpToLine(line, false);
}


// ---------------------------------------------------------------- documents
type DocSource =
  | { kind: 'file' }
  | { kind: 'share' }
  | { kind: 'draft' }
  | { kind: 'drive' }
  | { kind: 'url'; url: URL };

function load(doc: OpenedDocument, source: DocSource = { kind: 'file' }): void {
  if (source.kind !== 'drive' && drive.active) {
    drive.detach(true);
  }
  if (source.kind !== 'url') {
    opening?.abort();
    opening = null;
  }
  flushDraft();
  sourceEditor?.setValue(doc.text);
  isUntitled = source.kind === 'draft';
  setDocName(isUntitled ? suggestedSaveName(doc.name, usesMarkdown2Features(doc.text)) : doc.name);
  fileHandle = doc.handle;
  allowMd2InHandle = false;
  docUrl = source.kind === 'url' ? source.url : null;
  // Documents opened by URL (such as the help pages) never overwrite the local draft.
  autosave = source.kind !== 'url';
  savedText = source.kind === 'file' || source.kind === 'url' || source.kind === 'drive' ? doc.text : null;
  grants = new GrantSet(); // keys never carry over to another document
  embeds = new GrantSet();
  overrides = new Map(); // per-document selections start from defaults and preferences
  resetGridState(); // sort, filter and sizes belong to the previous document
  docStyles = localStorage.getItem(DOC_STYLES_KEY) !== 'off';
  if (source.kind === 'file' || source.kind === 'share' || source.kind === 'drive') {
    try {
      localStorage.setItem(DRAFT_KEY, doc.text);
    } catch {
      // Ignore storage quota errors; the document is still open in the editor.
    }
  }
  if (source.kind !== 'url' && new URLSearchParams(location.search).has('url')) {
    history.replaceState(null, '', location.pathname);
  }
  currentHref = location.href;
  updateCursor();
  updateCounts();
  updateSaveState();
  setStatus(source.kind === 'draft' ? 'Back to your draft' : `Opened ${doc.name}`);
  void refresh();
}

function openDoc(): void {
  void openDocument(fileInput).then((d) => {
    if (d) load(d);
  });
}

async function saveDoc(forceSaveAs = false): Promise<void> {
  if (!forceSaveAs && drive.active) {
    await drive.saveToDrive({ manual: true });
    return;
  }
  const text = getEditorText();
  const usesMd2 = usesMarkdown2Features(text);
  try {
    const outcome = await saveDocument(text, fileName, fileHandle, {
      usesMd2,
      forceSaveAs,
      allowExistingExtension: allowMd2InHandle,
    });
    if (outcome.kind === 'cancelled') {
      setStatus('Save cancelled');
      return;
    }
    if (outcome.kind === 'file') {
      fileHandle = outcome.handle;
      isUntitled = false;
      allowMd2InHandle = usesMd2 && !isMd2FileName(outcome.handle.name);
      setDocName(outcome.handle.name);
    } else {
      isUntitled = /^untitled\.(?:md|md2)$/i.test(outcome.name);
      setDocName(outcome.name);
    }
    if (docUrl !== null) {
      // Saved: from now on this is an ordinary document with an autosaved draft.
      docUrl = null;
      autosave = true;
      localStorage.setItem(DRAFT_KEY, text);
      history.replaceState(null, '', location.pathname);
      currentHref = location.href;
    }
    savedText = text;
    updateSaveState();
    setStatus(outcome.kind === 'file' ? `Saved ${fileName}` : `Downloaded ${fileName}`);
  } catch (e) {
    setStatus(`Save failed: ${e instanceof Error ? e.message : String(e)}`, true);
  }
}

function editPolicy(): void {
  const answer = prompt(
    'Origins allowed to serve remote resources, embedded pages, charts and maps (space separated).\nSupports https://example.com, https://*.example.com, self, *, or explicit http://localhost:PORT.\nFor Google Charts, add https://www.gstatic.com. For maps, add https://tiles.openfreemap.org.\nLeave empty to keep everything remote locked.',
    [...origins].join(' '),
  );
  if (answer === null) return;
  const next = new Set<string>();
  const bad: string[] = [];
  for (const part of answer.split(/\s+/).filter(Boolean)) {
    const parsed = parseOriginRule(part);
    if (parsed.ok) next.add(parsed.normalized);
    else {
      permissionPolicy.warn(parsed.warning);
      bad.push(part);
    }
  }
  if (bad.length > 0) alert(`Ignored: ${bad.join(', ')}`);
  origins = next;
  permissionPolicy = buildPermissionPolicy();
  localStorage.setItem(ORIGINS_KEY, JSON.stringify([...next]));
  setStatus(next.size === 0 ? 'Every remote resource stays locked' : `${next.size} origin rule(s) allowed`);
  void refresh();
}

function openKeys(): void {
  const dialog = $<HTMLDialogElement>('help');
  if (!dialog.open) dialog.showModal();
}

function updateAboutDiagLabel(copied = false): void {
  const count = getLogHistory().length;
  aboutCopyDiag.textContent = copied ? 'Copied diagnostics ✓' : `Copy diagnostics (${count} logs)`;
}

function openAboutDialog(): void {
  aboutLogLevel.value = getLogLevel();
  updateAboutDiagLabel(false);
  aboutDlg.addEventListener(
    'close',
    () => {
      aboutBtn.focus();
    },
    { once: true },
  );
  if (!aboutDlg.open) aboutDlg.showModal();
}

aboutLogLevel.addEventListener('change', () => {
  const next = aboutLogLevel.value;
  if (!isLogLevel(next)) return;
  setLogLevel(next);
  log.info('Log level changed', { level: next });
  updateAboutDiagLabel(false);
});

aboutCopyDiag.addEventListener('click', () => {
  const report = buildDiagnosticsReport({
    theme: resolvedThemeId(),
    view: document.body.dataset['view'] ?? 'split',
    inspector: document.body.dataset['inspector'] ?? 'open',
    fileName,
    driveFile: drive.link?.name ?? null,
    docUrl: docUrl?.href ?? null,
    autosave,
    userScriptsEnabled,
    resources: current?.resources.size ?? 0,
    diagnostics: current?.diagnostics.length ?? 0,
  });
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    void navigator.clipboard
      .writeText(report)
      .then(() => {
        updateAboutDiagLabel(true);
        setStatus('Diagnostics copied to clipboard');
        window.setTimeout(() => updateAboutDiagLabel(false), 3000);
      })
      .catch(() => {
        console.info('[markdown2:diagnostics]\n' + report);
        setStatus('Clipboard unavailable — diagnostics written to console');
      });
  } else {
    console.info('[markdown2:diagnostics]\n' + report);
    setStatus('Clipboard unavailable — diagnostics written to console');
  }
});
// ---------------------------------------------------------------- documents by URL, help menu
type Nav = 'push' | 'replace' | 'none';
/** Unsaved edits to a URL document are not autosaved; ask before discarding them. */
function confirmDiscard(): boolean {
  if (autosave || savedText === null || savedText === getEditorText()) return true;
  return confirm('This document was opened from a URL and your edits are not autosaved. Discard them?');
}
function urlParamFor(u: URL): string {
  const v = u.origin === location.origin ? `${u.pathname}${u.search}` : u.href;
  return encodeURIComponent(v).replace(/%2F/gi, '/').replace(/%3A/gi, ':');
}
let opening: AbortController | null = null;
/**
  * Open a document by URL. Same-origin documents open directly; others ask
  * first. Opening a document never unlocks or fetches anything inside it.
  */
async function openUrl(raw: string, nav: Nav): Promise<boolean> {
  const u = resolveDocUrl(raw, location.href);
  if (u === null) {
    setStatus(`Cannot open "${raw}": use a path on this site or an https: URL`, true);
    return false;
  }
  const same = u.origin === location.origin;
  if (
    !same &&
    !confirm(
      `Open the document at\n${u.href}?\n\nThat server will learn that you opened it. Nothing inside the document is unlocked or fetched.`,
    )
  ) {
    setStatus('Not opened');
    return false;
  }
  opening?.abort();
  const ctl = new AbortController();
  opening = ctl;
  setStatus(`Opening ${same ? u.pathname : u.href}…`, true);
  try {
    const text = await fetchDocument(u, { sameOrigin: same, signal: ctl.signal });
    if (opening !== ctl) return false;
    const target = `${location.pathname}?url=${urlParamFor(u)}`;
    if (nav === 'push') history.pushState(null, '', target);
    else if (nav === 'replace') history.replaceState(null, '', target);
    load({ name: docNameFor(u), text }, { kind: 'url', url: u });
    currentHref = location.href;
    return true;
  } catch (e) {
    if (opening === ctl) {
      const msg = e instanceof Error ? e.message : String(e);
      permissionPolicy.warn(`Could not open document "${u.href}": ${msg}`);
      setStatus(`Could not open ${u.href}: ${msg}`, true);
    }
    return false;
  } finally {
    if (opening === ctl) opening = null;
  }
}
function navigateTo(raw: string): void {
  if (confirmDiscard()) void openUrl(raw, 'push');
}
function openDraft(nav: Nav): void {
  if (nav === 'push') history.pushState(null, '', location.pathname);
  else if (nav === 'replace') history.replaceState(null, '', location.pathname);
  load({ name: 'untitled.md', text: localStorage.getItem(DRAFT_KEY) ?? SAMPLE }, { kind: 'draft' });
}
function promptUrl(): void {
  const raw = prompt('Open a Markdown2 document from a URL.\nA path on this site (/docs/guide.md) or an https: address.', '');
  if (raw !== null && raw.trim() !== '') navigateTo(raw.trim());
}
function menuItem(title: string, sub: string | undefined, onClick: () => void, closeFn: () => void = closeAboutMenu): HTMLButtonElement {
  const b = el('button', 'menu-item');
  b.type = 'button';
  b.tabIndex = -1;
  b.setAttribute('role', 'menuitem');
  b.append(el('span', 'menu-title', title));
  if (sub !== undefined) b.append(el('span', 'menu-sub', sub));
  b.addEventListener('click', () => {
    closeFn();
    onClick();
  });
  return b;
}

function forgetKeys(): void {
  grants = new GrantSet();
  embeds = new GrantSet();
  setStatus('Keys forgotten');
  void refresh();
}

function buildSettingsMenu(): void {
  settingsMenu.replaceChildren(
    el('div', 'menu-head', 'Appearance & Scripts'),
    menuItem(
      'Appearance & Styles…',
      `Theme: ${currentThemeLabel()} · Doc styles ${docStyles ? 'On' : 'Off'} · My styles`,
      editUserStyles,
      closeSettingsMenu,
    ),
    menuItem(
      'Display Scripts…',
      userScriptsEnabled ? 'Manage local Greasemonkey-style scripts' : 'All display scripts currently disabled',
      () => {
        void openScriptsManager();
      },
      closeSettingsMenu,
    ),
  );
  const sep = el('div', 'menu-sep');
  sep.setAttribute('role', 'separator');
  const sepWorkspace = el('div', 'menu-sep');
  sepWorkspace.setAttribute('role', 'separator');
  settingsMenu.append(
    sep,
    el('div', 'menu-head', 'Workspace'),
    menuItem(
      'Reset layout',
      'Restore default split ratio, inspector width, and view mode',
      resetLayout,
      closeSettingsMenu,
    ),
    sepWorkspace,
    el('div', 'menu-head', 'Trust & Privacy'),
    menuItem('Remote origins…', 'Origins allowed to serve remote resources', editPolicy, closeSettingsMenu),
    menuItem('Forget keys', 'Clear every in-memory key and grant', forgetKeys, closeSettingsMenu),
  );
}
function openSettingsMenu(): void {
  closeAboutMenu();
  closeDriveMenu();
  buildSettingsMenu();
  settingsMenu.hidden = false;
  settingsBtn.setAttribute('aria-expanded', 'true');
  settingsMenu.querySelector<HTMLButtonElement>('.menu-item')?.focus();
}
function closeSettingsMenu(focusButton = false): void {
  if (settingsMenu.hidden) return;
  settingsMenu.hidden = true;
  settingsBtn.setAttribute('aria-expanded', 'false');
  if (focusButton) settingsBtn.focus();
}

function buildAboutMenu(): void {
  const here = docUrl !== null && docUrl.origin === location.origin ? docUrl.pathname : null;
  aboutMenu.replaceChildren(
    menuItem('About Markdown2 & Diagnostics…', 'Version, links, log level & bug report export', openAboutDialog),
    el('div', 'menu-sep'),
    el('div', 'menu-head', 'Help & Documentation'),
  );
  aboutMenu.querySelector('.menu-sep')?.setAttribute('role', 'separator');
  for (const d of DOCS) {
    const item = menuItem(d.title, d.summary, () => {
      navigateTo(d.path);
    });
    if (d.path === here) item.setAttribute('aria-current', 'page');
    aboutMenu.append(item);
  }
  const sep = el('div', 'menu-sep');
  sep.setAttribute('role', 'separator');
  aboutMenu.append(sep);
  if (docUrl !== null) {
    aboutMenu.append(
      menuItem('Back to my draft', 'Your autosaved local draft', () => {
        if (confirmDiscard()) openDraft('push');
      }),
    );
  }
  aboutMenu.append(menuItem('Open a URL…', 'A path on this site or an https: address', promptUrl));
  aboutMenu.append(menuItem('Keyboard shortcuts', 'Press ? at any time', openKeys));
  const sep2 = el('div', 'menu-sep');
  sep2.setAttribute('role', 'separator');
  aboutMenu.append(
    sep2,
    el('div', 'menu-head', 'GitHub & Community'),
    menuItem('Markdown2 on GitHub', 'Star the project, read the code, join in', () => {
      openExternal(REPO);
    }),
    menuItem('Report an issue or idea', 'Opens a new issue on GitHub', () => {
      openExternal(`${REPO}/issues/new/choose`);
    }),
    menuItem('Demo Series', 'Interactive narrated walkthroughs', () => {
      openExternal('https://tools.cognotik.com/tools/Markdown2/demo/series/');
    }),
    menuItem('Cognotik Tools Portal', 'Browse all Cognotik web tools', () => {
      openExternal('https://tools.cognotik.com');
    }),
  );
}
function openAboutMenu(): void {
  closeSettingsMenu();
  closeDriveMenu();
  buildAboutMenu();
  aboutMenu.hidden = false;
  aboutBtn.setAttribute('aria-expanded', 'true');
  aboutMenu.querySelector<HTMLButtonElement>('.menu-item')?.focus();
}
function closeAboutMenu(focusButton = false): void {
  if (aboutMenu.hidden) return;
  aboutMenu.hidden = true;
  aboutBtn.setAttribute('aria-expanded', 'false');
  if (focusButton) aboutBtn.focus();
}

function buildDriveMenu(): void {
  const linked = drive.link;
  const items: HTMLElement[] = [
    el('div', 'menu-head', linked ? `Google Drive · ${linked.name}` : 'Google Drive'),
    menuItem(
      'Open from Google Drive…',
      'Pick a .md or .md2 document from My Drive or Shared Drives',
      () => {
        void drive.openFromDrive();
      },
      closeDriveMenu,
    ),
    menuItem(
      linked ? 'Save to Google Drive' : 'Save to Google Drive…',
      linked
        ? linked.canEdit
          ? 'Sync current edits back to Drive now'
          : 'Read-only file — save a copy to your Drive'
        : 'Create a new file in your Google Drive',
      () => {
        void drive.saveToDrive({ manual: true });
      },
      closeDriveMenu,
    ),
    menuItem(
      'New document in Google Drive',
      'Create a fresh empty document in My Drive',
      () => {
        void drive.createInDrive(null, { fresh: true });
      },
      closeDriveMenu,
    ),
  ];
  const sep = el('div', 'menu-sep');
  sep.setAttribute('role', 'separator');
  items.push(
    sep,
    menuItem(
      'Sign out of Google Drive',
      hasToken() ? 'Revoke in-memory token and disconnect' : 'Clear any active Google Drive session',
      () => {
        drive.signOutDrive();
      },
      closeDriveMenu,
    ),
  );
  driveMenu.replaceChildren(...items);
}
function openDriveMenu(): void {
  closeSettingsMenu();
  closeAboutMenu();
  buildDriveMenu();
  driveMenu.hidden = false;
  driveBtn.setAttribute('aria-expanded', 'true');
  driveMenu.querySelector<HTMLButtonElement>('.menu-item')?.focus();
}
function closeDriveMenu(focusButton = false): void {
  if (driveMenu.hidden) return;
  driveMenu.hidden = true;
  driveBtn.setAttribute('aria-expanded', 'false');
  if (focusButton) driveBtn.focus();
}

// ---------------------------------------------------------------- wiring
sourceEditor = createSourceEditor({
  container: editorHost,
  themeId: resolvedThemeId(),
  onChange: () => {
    drive.notifyEdit();
    updateSaveState();
    schedule();
  },
  onCursorChange: (info) => {
    updateCursor(info);
  },
  onLineClick: (line0) => {
    if (isSplit()) seekPreview(line0);
  },
  onStatus: (msg, sticky) => {
    setStatus(msg, sticky);
  },
  askEncrypt,
  askWrap,
  askDecryptKey: askKey,
  ecdcCompress: async (bytes) => {
    const preset = ECDC_BUILTIN_MODELS[0];
    if (!preset) throw new Error('No bundled ecdc model available');
    const modelBytes = await loadBuiltinModel(ECDC_BUILTIN_MODELS, preset.ref);
    if (!modelBytes) throw new Error(`Failed to load ${preset.ref}`);
    return ecdcCompressEnvelope(ecdcClient, preset.ref, modelBytes, bytes);
  },
  ecdcDecode: (bytes) =>
    ecdcDecoder.decode(bytes, {
      quota: new ByteQuota(32 * 1024 * 1024),
      resolveCodec: (ref) => {
        const key = ref.startsWith('res:') ? ref.slice(4) : ref;
        const found = current?.codecs.find((c) => c.token === key || c.nodeId === key);
        return Promise.resolve(found?.bytes);
      },
    }),
});

wysiwyg = createWysiwygController({
  preview,
  toolbarHost: wysiwygToolbarHost,
  getSource: () => getEditorText(),
  onInlineSync: (nextSource, startLine, endLine, replacement) => {
    sourceEditor?.replaceLineRange(startLine, endLine, replacement);
    if (autosave) localStorage.setItem(DRAFT_KEY, nextSource);
    drive.notifyEdit();
    updateCounts();
    updateSaveState();
  },
  onStructuralEdit: async (nextSource, focusLine, caretAtEnd) => {
    sourceEditor?.applyExternalValue(nextSource);
    if (autosave) localStorage.setItem(DRAFT_KEY, nextSource);
    drive.notifyEdit();
    updateCounts();
    updateSaveState();
    await refresh();
    if (focusLine !== undefined) {
      wysiwyg?.focusBlockAtLine(focusLine, caretAtEnd);
    }
  },
  onUndo: () => {
    sourceEditor?.undo();
    void refresh();
  },
  onRedo: () => {
    sourceEditor?.redo();
    void refresh();
  },
  onStatus: (msg, sticky) => {
    setStatus(msg, sticky);
  },
  askLink,
  askFenceEdit,
  askResourceEdit,
});

wysiwygToggleBtn.addEventListener('click', () => {
  const v = document.body.dataset.view;
  if (v === 'read') {
    setView('visual');
  } else if (v === 'visual') {
    setView('read');
  } else if (v === 'split') {
    splitWysiwyg = !splitWysiwyg;
    syncWysiwygMode(true);
    setStatus(splitWysiwyg ? 'Visual editing enabled in page pane' : 'Page pane set to preview');
  }
});

// ---- External inclusions actions (Reload & Bundle) ----
$('reload-ext').addEventListener('click', () => {
  uriCache.clear();
  setStatus('Reloading external inclusions…');
  void refresh();
});
$('bundle-ext').addEventListener('click', () => {
  if (!current) return;
  const { text, bundledCount } = bundleExternalInclusions(getEditorText(), current.resources);
  if (bundledCount === 0) {
    setStatus('No decoded external inclusions to bundle');
    return;
  }
  sourceEditor?.setValue(text);
  schedule();
  setStatus(`Bundled ${bundledCount} external inclusion${bundledCount === 1 ? '' : 's'} inline`);
});

// ---- Document Review Panel & External JSON Import/Export ----
function getReviewerName(): string {
  const saved = localStorage.getItem(REVIEWER_KEY);
  if (saved && saved.trim() !== '') return saved.trim();
  const entered = prompt('Reviewer name:', 'Reviewer')?.trim() || 'Reviewer';
  localStorage.setItem(REVIEWER_KEY, entered);
  return entered;
}

async function promptNewReviewThread(anchor: ReviewAnchor): Promise<void> {
  const body = prompt('Review comment:')?.trim();
  if (!body) return;
  let suggestion: string | undefined;
  if (anchor.quote?.exact) {
    const sug = prompt('Optional suggested replacement (leave blank for comment only):', '');
    if (sug !== null && sug !== '') suggestion = sug;
  }
  const reviewer = getReviewerName();
  await reviewManager.addThread({
    reviewer,
    kind: suggestion !== undefined ? 'suggestion' : 'comment',
    anchor,
    body,
    ...(suggestion !== undefined ? { suggestion } : {}),
  });
  lastDetachedReviewIds = paintReviewHighlights(preview, reviewManager.getAll());
  renderReviewPanel();
  selectTab('review');
  setInspector(true);
  setStatus('Added review note');
}

installReviewSelectionTrigger(preview, (anchor) => {
  void promptNewReviewThread(anchor);
});

function renderReviewPanel(): void {
  const list = $('review-list');
  list.replaceChildren();
  const reviews = reviewManager.getAll();
  const totalThreads = reviews.reduce((acc, r) => acc + r.review.threads.length, 0);
  $('review-count').textContent = String(totalThreads);
  if (reviews.length === 0) {
    list.append(el('p', 'panel-hint', 'No reviews yet. Select text in Page or import a .m2review.json file.'));
    return;
  }
  for (const entry of reviews) {
    const rev = entry.review;
    const card = el('div', 'review-card');
    const head = el('div');
    head.append(el('strong', undefined, rev.reviewer));
    head.append(el('span', 'm2-badge', entry.sourceLabel ? `${entry.source}: ${entry.sourceLabel}` : entry.source));
    head.append(el('span', 'm2-badge', rev.verdict));
    card.append(head);

    for (const th of rev.threads) {
      const thEl = el('div', 'review-card');
      const detached = lastDetachedReviewIds.has(th.id);
      const meta = el('div');
      meta.append(el('span', 'm2-badge', th.status));
      meta.append(el('span', 'm2-badge', th.kind));
      if (detached) meta.append(el('span', 'm2-badge', 'detached'));
      thEl.append(meta);
      if (th.anchor.quote?.exact) {
        const q = el('div', 'review-quote', `“${th.anchor.quote.exact}”`);
        q.style.cursor = 'pointer';
        q.addEventListener('click', () => {
          scrollPreviewToThread(preview, th);
          if (th.anchor.lineStart !== undefined) sourceEditor?.jumpToLine(th.anchor.lineStart, true);
        });
        thEl.append(q);
      }
      for (const c of th.comments) {
        thEl.append(el('div', undefined, `${c.author}: ${c.body}`));
      }
      if (th.suggestion !== undefined) {
        thEl.append(el('pre', undefined, `Suggestion:\n${th.suggestion}`));
      }
      const actions = el('div', 'panel-actions');
      const replyBtn = el('button', 'btn', 'Reply');
      replyBtn.type = 'button';
      replyBtn.addEventListener('click', () => {
        const txt = prompt('Reply:')?.trim();
        if (!txt) return;
        void reviewManager.addReply(rev.reviewId, th.id, getReviewerName(), txt).then(() => renderReviewPanel());
      });
      actions.append(replyBtn);

      const toggleBtn = el('button', 'btn', th.status === 'resolved' ? 'Reopen' : 'Resolve');
      toggleBtn.type = 'button';
      toggleBtn.addEventListener('click', () => {
        const nextStatus = th.status === 'resolved' ? 'open' : 'resolved';
        void reviewManager.setThreadStatus(rev.reviewId, th.id, nextStatus).then(() => {
          lastDetachedReviewIds = paintReviewHighlights(preview, reviewManager.getAll());
          renderReviewPanel();
        });
      });
      actions.append(toggleBtn);

      if (th.suggestion !== undefined) {
        const applyBtn = el('button', 'btn', 'Apply suggestion');
        applyBtn.type = 'button';
        applyBtn.addEventListener('click', () => {
          const updated = applySuggestionToSource(getEditorText(), th.anchor, th.suggestion!);
          if (updated === null) {
            setStatus('Cannot apply suggestion: target quote no longer matches source', true);
            return;
          }
          sourceEditor?.setValue(updated);
          schedule();
          void reviewManager.setThreadStatus(rev.reviewId, th.id, 'resolved').then(() => renderReviewPanel());
          setStatus('Applied review suggestion');
        });
        actions.append(applyBtn);
      }
      thEl.append(actions);
      card.append(thEl);
    }
    list.append(card);
  }
}

async function importReviewFile(file: File): Promise<void> {
  const text = await file.text();
  const { reviews, hashMismatch } = reviewManager.inspectImportJson(text);
  if (
    hashMismatch &&
    !confirm(
      `This review file (${file.name}) was created against a different revision of this document. Import anyway and re-anchor via text quotes?`,
    )
  ) {
    return;
  }
  const n = await reviewManager.commitImportedReviews(reviews, file.name);
  lastDetachedReviewIds = paintReviewHighlights(preview, reviewManager.getAll());
  renderReviewPanel();
  selectTab('review');
  setInspector(true);
  setStatus(`Imported ${n} peer review${n === 1 ? '' : 's'} from ${file.name}`);
}

$('review-new').addEventListener('click', () => {
  void promptNewReviewThread({ nodeId: null });
});
const reviewFileInput = $<HTMLInputElement>('review-file-input');
$('review-import').addEventListener('click', () => {
  reviewFileInput.value = '';
  reviewFileInput.click();
});
reviewFileInput.addEventListener('change', () => {
  const f = reviewFileInput.files?.[0];
  if (f) {
    void importReviewFile(f).catch((e: unknown) => {
      setStatus(`Review import failed: ${e instanceof Error ? e.message : String(e)}`, true);
    });
  }
});
$('review-export').addEventListener('click', () => {
  const all = reviewManager.getAll();
  if (all.length === 0) {
    setStatus('No reviews to save');
    return;
  }
  const { filename, json } = reviewManager.exportJson();
  downloadBytes(new TextEncoder().encode(json), filename);
  setStatus(`Saved ${filename}`);
});
$('review-embed').addEventListener('click', () => {
  const all = reviewManager.getAll();
  if (all.length === 0) {
    setStatus('No reviews to embed');
    return;
  }
  let src = getEditorText();
  for (const entry of all) src = upsertReviewBlock(src, entry.review, true);
  sourceEditor?.setValue(src);
  schedule();
  setStatus(`Embedded ${all.length} review block${all.length === 1 ? '' : 's'} into document`);
});
$('review-summary').addEventListener('click', () => {
  const all = reviewManager.getAll().map((e) => e.review);
  if (all.length === 0) {
    setStatus('No reviews to export');
    return;
  }
  const md = formatReviewMarkdownSummary(all);
  downloadBytes(new TextEncoder().encode(md), 'review-summary.md');
  setStatus('Exported review-summary.md');
});
$('review-clear').addEventListener('click', () => {
  void reviewManager.clearLocalDrafts().then(() => {
    lastDetachedReviewIds = paintReviewHighlights(preview, reviewManager.getAll());
    renderReviewPanel();
    setStatus('Cleared local review drafts for this document');
  });
});

// ---- Local Display Modification Scripts Panel & Full Manager Dialog ----
const scriptsMgrDlg = $<HTMLDialogElement>('scripts-manager-dlg');
const mgrEditorTitle = $('mgr-editor-title');
const mgrMetaPreview = $('mgr-meta-preview');
let editingScriptId: string | null = null;

function ensureScriptEditor(): EmbeddedCodeEditor {
  if (scriptCodeEditor === null) {
    scriptCodeEditor = createCodeEditor({
      container: $('mgr-editor-host'),
      language: 'javascript',
      themeId: resolvedThemeId(),
      value: '',
      onChange: () => updateManagerMetaPreview(),
    });
  }
  return scriptCodeEditor;
}

const NEW_SCRIPT_TEMPLATE = `// ==Markdown2Script==
// @name         My Display Script
// @namespace    local.markdown2
// @version      1.0.0
// @description  Customizes rendered Markdown2 pages
// @match        *
// @grant        M2.addStyle
// ==/Markdown2Script==

function run(doc, M2) {
  // Modify doc (isolated DOM) or call M2.addStyle(css)
}
`;

function toggleUserScripts(): void {
  userScriptsEnabled = !userScriptsEnabled;
  localStorage.setItem(USER_SCRIPTS_KEY, userScriptsEnabled ? 'on' : 'off');
  setStatus(userScriptsEnabled ? 'Local display scripts enabled' : 'All local display scripts disabled');
  void refresh().then(() => {
    if (scriptsMgrDlg.open) void renderScriptsManager();
  });
}

function updateManagerMetaPreview(): void {
  mgrMetaPreview.replaceChildren();
  const src = scriptCodeEditor?.getValue() ?? '';
  if (!src.trim()) return;
  const meta = parseScriptMetadata(src);
  mgrMetaPreview.append(
    el('span', 'm2-badge', isLiveDomScript(meta) ? 'domLive (opt-in)' : 'sandbox'),
    el('span', 'm2-badge', `v${meta.version}`),
    el('span', 'm2-badge', `match: ${meta.matches.join(', ')}`),
  );
  for (const g of meta.grants) {
    if (g !== 'none') mgrMetaPreview.append(el('span', 'm2-badge', g));
  }
  if (meta.unknownGrants.length > 0) {
    mgrMetaPreview.append(el('span', 'm2-badge', `⚠ unknown grant: ${meta.unknownGrants.join(', ')}`));
  }
}

function loadIntoManagerEditor(script: LocalDisplayScript | null): void {
  const ed = ensureScriptEditor();
  if (script) {
    editingScriptId = script.id;
    mgrEditorTitle.textContent = `Editing: ${script.meta.name}`;
    ed.setValue(script.source);
  } else {
    editingScriptId = null;
    mgrEditorTitle.textContent = 'New display script';
    ed.setValue(NEW_SCRIPT_TEMPLATE);
  }
  updateManagerMetaPreview();
  requestAnimationFrame(() => {
    ed.layout();
    ed.focus();
  });
}

async function moveScriptOrder(id: string, delta: -1 | 1): Promise<void> {
  const scripts = await listLocalScripts();
  const idx = scripts.findIndex((s) => s.id === id);
  const swapIdx = idx + delta;
  if (idx < 0 || swapIdx < 0 || swapIdx >= scripts.length) return;
  const a = scripts[idx]!;
  const b = scripts[swapIdx]!;
  const tmp = a.order;
  a.order = b.order;
  b.order = tmp;
  if (a.order === b.order) {
    a.order = swapIdx;
    b.order = idx;
  }
  await saveLocalScript(a);
  await saveLocalScript(b);
  await refresh();
  if (scriptsMgrDlg.open) await renderScriptsManager();
}

async function renderScriptsManager(): Promise<void> {
  const mgrToggle = $('mgr-toggle-all');
  mgrToggle.textContent = userScriptsEnabled ? 'Disable all' : 'Enable all';
  mgrToggle.setAttribute('aria-pressed', String(!userScriptsEnabled));

  const list = $('mgr-list');
  list.replaceChildren();
  const scripts = await listLocalScripts();
  const timingById = new Map(lastScriptOutcome.timings.map((t) => [t.id, t.ms]));
  const errById = new Map(lastScriptOutcome.errors.map((e) => [e.id, e.message]));

  if (scripts.length === 0) {
    list.append(el('p', 'panel-hint', 'No local scripts installed yet. Click "+ New script" or install a starter recipe below.'));
  } else {
    scripts.forEach((s, idx) => {
      const card = el('div', 'script-card');
      const head = el('div');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = s.enabled;
      chk.addEventListener('change', () => {
        void (async () => {
          if (chk.checked && isLiveDomScript(s.meta) && !s.trustedLiveDom) {
            const ok = confirm(
              `Script "${s.meta.name}" requests @grant M2.domLive (live DOM access inside Page). Only enable scripts you trust. Approve?`,
            );
            if (!ok) {
              chk.checked = false;
              return;
            }
            s.trustedLiveDom = true;
          }
          s.enabled = chk.checked;
          await saveLocalScript(s);
          await refresh();
          if (scriptsMgrDlg.open) await renderScriptsManager();
        })();
      });
      head.append(chk, ' ', el('strong', undefined, s.meta.name));
      head.append(el('span', 'm2-badge', isLiveDomScript(s.meta) ? 'domLive' : 'sandbox'));
      head.append(el('span', 'm2-badge', `v${s.meta.version}`));
      const ms = timingById.get(s.id);
      if (ms !== undefined) head.append(el('span', 'm2-badge', `${ms}ms`));
      card.append(head);
      if (s.meta.description) card.append(el('div', 'panel-hint', s.meta.description));
      card.append(el('div', 'panel-hint', `Matches: ${s.meta.matches.join(', ')}`));
      const err = errById.get(s.id);
      if (err) card.append(el('div', 'panel-hint', `Error: ${err}`));

      const actions = el('div', 'panel-actions');
      const editBtn = el('button', 'btn', 'Edit');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => loadIntoManagerEditor(s));
      const upBtn = el('button', 'btn', '↑');
      upBtn.type = 'button';
      upBtn.title = 'Move earlier';
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => void moveScriptOrder(s.id, -1));
      const downBtn = el('button', 'btn', '↓');
      downBtn.type = 'button';
      downBtn.title = 'Move later';
      downBtn.disabled = idx === scripts.length - 1;
      downBtn.addEventListener('click', () => void moveScriptOrder(s.id, 1));
      const delBtn = el('button', 'btn', 'Delete');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        if (!confirm(`Delete local script "${s.meta.name}"?`)) return;
        void deleteLocalScript(s.id).then(async () => {
          if (editingScriptId === s.id) loadIntoManagerEditor(null);
          await refresh();
          if (scriptsMgrDlg.open) await renderScriptsManager();
        });
      });
      actions.append(editBtn, upBtn, downBtn, delBtn);
      card.append(actions);
      list.append(card);
    });
  }

  const starters = $('mgr-starters');
  starters.replaceChildren();
  const installedIds = new Set(scripts.map((s) => s.id));
  for (const tpl of STARTER_SCRIPTS) {
    const meta = parseScriptMetadata(tpl.source);
    const card = el('div', 'script-card');
    const row = el('div');
    row.append(el('strong', undefined, meta.name));
    if (installedIds.has(tpl.id)) row.append(el('span', 'm2-badge', 'installed'));
    card.append(row);
    if (meta.description) card.append(el('div', 'panel-hint', meta.description));
    const btn = el('button', 'btn', installedIds.has(tpl.id) ? 'Reinstall' : '+ Install recipe');
    btn.type = 'button';
    btn.addEventListener('click', () => {
      void installStarterScript(tpl.id).then(async (installed) => {
        setStatus(`Installed starter script: ${meta.name}`);
        await refresh();
        if (scriptsMgrDlg.open) {
          await renderScriptsManager();
          if (installed) loadIntoManagerEditor(installed);
        }
      });
    });
    const btnRow = el('div', 'panel-actions');
    btnRow.append(btn);
    card.append(btnRow);
    starters.append(card);
  }
}

async function openScriptsManager(editScript?: LocalDisplayScript | null): Promise<void> {
  await renderScriptsManager();
  if (!scriptsMgrDlg.open) scriptsMgrDlg.showModal();
  if (editScript !== undefined) {
    loadIntoManagerEditor(editScript);
  } else {
    const scripts = await listLocalScripts();
    loadIntoManagerEditor(scripts[0] ?? null);
  }
}

async function renderScriptsPanel(): Promise<void> {
  const list = $('scripts-list');
  list.replaceChildren();
  const toggleBtn = $('scripts-toggle-all');
  toggleBtn.textContent = userScriptsEnabled ? 'Disable all' : 'Enable all';
  toggleBtn.setAttribute('aria-pressed', String(!userScriptsEnabled));

  const scripts = await listLocalScripts();
  $('scripts-count').textContent = String(scripts.filter((s) => s.enabled).length);

  if (scripts.length === 0) {
    list.append(el('p', 'panel-hint', 'No local scripts installed. Open Manage scripts… or install a starter below.'));
  } else {
    const timingById = new Map(lastScriptOutcome.timings.map((t) => [t.id, t.ms]));
    const errById = new Map(lastScriptOutcome.errors.map((e) => [e.id, e.message]));
    for (const s of scripts) {
      const card = el('div', 'script-card');
      const head = el('div');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = s.enabled;
      chk.addEventListener('change', () => {
        void (async () => {
          if (chk.checked && isLiveDomScript(s.meta) && !s.trustedLiveDom) {
            const ok = confirm(
              `Script "${s.meta.name}" requests @grant M2.domLive (live DOM access inside Page). Only enable scripts you trust. Approve?`,
            );
            if (!ok) {
              chk.checked = false;
              return;
            }
            s.trustedLiveDom = true;
          }
          s.enabled = chk.checked;
          await saveLocalScript(s);
          void refresh();
        })();
      });
      head.append(chk, ' ', el('strong', undefined, s.meta.name));
      head.append(el('span', 'm2-badge', isLiveDomScript(s.meta) ? 'domLive' : 'sandbox'));
      const ms = timingById.get(s.id);
      if (ms !== undefined) head.append(el('span', 'm2-badge', `${ms}ms`));
      card.append(head);
      if (s.meta.description) card.append(el('div', 'panel-hint', s.meta.description));
      const err = errById.get(s.id);
      if (err) card.append(el('div', 'panel-hint', `Error: ${err}`));

      const actions = el('div', 'panel-actions');
      const editBtn = el('button', 'btn', 'Edit');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => {
        void openScriptsManager(s);
      });
      const delBtn = el('button', 'btn', 'Delete');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        void deleteLocalScript(s.id).then(() => refresh());
      });
      actions.append(editBtn, delBtn);
      card.append(actions);
      list.append(card);
    }
  }

  const startersEl = $('scripts-starters');
  startersEl.replaceChildren();
  for (const tpl of STARTER_SCRIPTS) {
    const meta = parseScriptMetadata(tpl.source);
    const b = el('button', 'btn', `+ ${meta.name}`);
    b.type = 'button';
    b.addEventListener('click', () => {
      void installStarterScript(tpl.id).then(() => {
        setStatus(`Installed starter script: ${meta.name}`);
        void refresh();
      });
    });
    startersEl.append(b);
  }
}

$('scripts-manage').addEventListener('click', () => void openScriptsManager());
$('scripts-toggle-all').addEventListener('click', toggleUserScripts);
$('scripts-new').addEventListener('click', () => void openScriptsManager(null));
$('mgr-toggle-all').addEventListener('click', toggleUserScripts);
$('mgr-new').addEventListener('click', () => loadIntoManagerEditor(null));
$('mgr-close').addEventListener('click', () => scriptsMgrDlg.close());
$('mgr-editor-cancel').addEventListener('click', () => {
  void listLocalScripts().then((scripts) => {
    const cur = editingScriptId ? scripts.find((s) => s.id === editingScriptId) ?? null : null;
    loadIntoManagerEditor(cur);
  });
});
$('mgr-editor-save').addEventListener('click', () => {
  const src = scriptCodeEditor?.getValue() ?? '';
  if (!src.trim()) return;
  void (async () => {
    const existing = await listLocalScripts();
    const prev = editingScriptId ? existing.find((x) => x.id === editingScriptId) : undefined;
    const script: LocalDisplayScript = prev
      ? { ...prev, source: src }
      : {
          id: `us-${Math.random().toString(36).slice(2, 10)}`,
          source: src,
          meta: parseScriptMetadata(src),
          enabled: true,
          order: existing.length,
          trustedLiveDom: false,
          updatedAt: new Date().toISOString(),
        };
    await saveLocalScript(script);
    editingScriptId = script.id;
    setStatus(`Saved script "${script.meta.name}"`);
    await refresh();
    await renderScriptsManager();
  })();
});
const scriptFileInput = $<HTMLInputElement>('script-file-input');
$('mgr-import').addEventListener('click', () => {
  scriptFileInput.value = '';
  scriptFileInput.click();
});
scriptFileInput.addEventListener('change', () => {
  const f = scriptFileInput.files?.[0];
  if (!f) return;
  void f
    .text()
    .then((t) => importScriptSource(t))
    .then(async (list) => {
      setStatus(`Imported ${list.length} script(s) (disabled by default — review and enable in Display Scripts)`);
      await refresh();
      if (scriptsMgrDlg.open) await renderScriptsManager();
      else await openScriptsManager(list[0] ?? null);
    })
    .catch((e: unknown) => {
      setStatus(`Script import failed: ${e instanceof Error ? e.message : String(e)}`, true);
    });
});
$('mgr-export').addEventListener('click', () => {
  void exportScriptsBundleJson().then((json) => {
    downloadBytes(new TextEncoder().encode(json), 'markdown2-scripts.json');
    setStatus('Exported local scripts bundle');
  });
});

$('open').addEventListener('click', openDoc);
$('save-doc').addEventListener('click', () => void saveDoc());
$('user-styles').addEventListener('click', editUserStyles);
$('inspector-toggle').addEventListener('click', () => {
  setInspector(document.body.dataset.inspector !== 'open');
});

function wireMenuKeyboard(menu: HTMLElement, closeFn: (focusButton?: boolean) => void): void {
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('.menu-item')];
    if (items.length === 0) return;
    const at = items.findIndex((b) => b === document.activeElement);
    let next: number;
    if (e.key === 'ArrowDown') next = (at + 1) % items.length;
    else if (e.key === 'ArrowUp') next = at <= 0 ? items.length - 1 : at - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'Escape') {
      e.preventDefault();
      closeFn(true);
      return;
    } else if (e.key === 'Tab') {
      closeFn();
      return;
    } else return;
    e.preventDefault();
    items[next]?.focus();
  });
}

settingsBtn.addEventListener('click', () => {
  if (settingsMenu.hidden) openSettingsMenu();
  else closeSettingsMenu();
});
wireMenuKeyboard(settingsMenu, closeSettingsMenu);

aboutBtn.addEventListener('click', () => {
  if (aboutMenu.hidden) openAboutMenu();
  else closeAboutMenu();
});
wireMenuKeyboard(aboutMenu, closeAboutMenu);

if (driveAvailable()) {
  driveMenuWrap.hidden = false;
}
driveBtn.addEventListener('click', () => {
  if (driveMenu.hidden) openDriveMenu();
  else closeDriveMenu();
});
wireMenuKeyboard(driveMenu, closeDriveMenu);

document.addEventListener('pointerdown', (e) => {
  const t = e.target;
  if (!(t instanceof Node)) return;
  if (!aboutMenu.hidden && !aboutMenu.contains(t) && !aboutBtn.contains(t)) closeAboutMenu();
  if (!settingsMenu.hidden && !settingsMenu.contains(t) && !settingsBtn.contains(t)) closeSettingsMenu();
  if (!driveMenu.hidden && !driveMenu.contains(t) && !driveBtn.contains(t)) closeDriveMenu();
});
diagSummary.addEventListener('click', () => {
  openInspectorAt('diag');
});
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-set-view]')) {
  b.addEventListener('click', () => {
    if (isView(b.dataset.setView)) setView(b.dataset.setView);
  });
}
for (const x of TABS) {
  $(`tab-${x}`).addEventListener('click', () => {
    selectTab(x);
  });
}
$('inspector')
  .querySelector('[role="tablist"]')
  ?.addEventListener('keydown', (e) => {
    const ke = e as KeyboardEvent;
    const at = TABS.findIndex((x) => $(`tab-${x}`).getAttribute('aria-selected') === 'true');
    let next = at;
    if (ke.key === 'ArrowRight') next = (at + 1) % TABS.length;
    else if (ke.key === 'ArrowLeft') next = (at - 1 + TABS.length) % TABS.length;
    else if (ke.key === 'Home') next = 0;
    else if (ke.key === 'End') next = TABS.length - 1;
    else return;
    ke.preventDefault();
    const t = TABS[next];
    if (t) selectTab(t, true);
  });

const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLInputElement ||
  t instanceof HTMLTextAreaElement ||
  t instanceof HTMLSelectElement ||
  (t instanceof HTMLElement && t.isContentEditable) ||
  (sourceEditor?.containsTarget(t) ?? false) ||
  (wysiwyg?.containsTarget(t) ?? false);

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape' && !settingsMenu.hidden) {
    closeSettingsMenu(true);
    return;
  }
  if (e.key === 'Escape' && !aboutMenu.hidden) {
    closeAboutMenu(true);
    return;
  }
  if (e.key === 'Escape' && !driveMenu.hidden) {
    closeDriveMenu(true);
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && e.shiftKey && !e.altKey && key === 's') {
    e.preventDefault();
    void saveDoc(true);
    return;
  }
  if (mod && e.shiftKey && !e.altKey && key === 'u') {
    e.preventDefault();
    toggleUnstyled();
    return;
  }
  if (mod && e.shiftKey && !e.altKey && key === 'y') {
    e.preventDefault();
    toggleUserScripts();
    return;
  }
  if (mod && !e.shiftKey && !e.altKey) {
    const views: Record<string, View> = { '1': 'write', '2': 'split', '3': 'read', '4': 'visual' };
    const v = Object.hasOwn(views, key) ? views[key] : undefined;
    if (v) {
      e.preventDefault();
      setView(v);
      return;
    }
    if (key === 's') {
      e.preventDefault();
      void saveDoc();
    } else if (key === 'o') {
      e.preventDefault();
      openDoc();
    } else if (key === '.') {
      e.preventDefault();
      setInspector(document.body.dataset.inspector !== 'open');
    }
    return;
  }
  if (e.key === '?' && !isTyping(e.target)) {
    e.preventDefault();
    openKeys();
  }
});

// Drag and drop, with an overlay that says what will happen. Drags that start
// inside the app (an image, a link, text in the page) never drop back into it:
// the browser would otherwise open the dragged image as a document, or navigate
// a frame to it, with no way back.
let dragDepth = 0;
let dragSource: 'outside' | 'editor' | 'app' = 'outside';
const hasFiles = (e: DragEvent): boolean => e.dataTransfer?.types.includes('Files') ?? false;
document.addEventListener('dragstart', (e) => {
  dragSource = sourceEditor?.containsTarget(e.target) ? 'editor' : 'app';
  document.body.dataset.dragging = ''; // frames ignore the pointer while dragging
});
document.addEventListener('dragend', () => {
  dragSource = 'outside';
  delete document.body.dataset.dragging;
});
document.addEventListener('dragenter', (e) => {
  if (dragSource !== 'outside' || !hasFiles(e)) return;
  dragDepth++;
  dropEl.hidden = false;
});
document.addEventListener('dragleave', (e) => {
  if (dragSource !== 'outside' || !hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropEl.hidden = true;
});
document.addEventListener('dragover', (e) => {
  if (dragSource === 'app') {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; // no drop target anywhere
    return;
  }
  // Text dragged within or into the editor is ordinary editing.
  if (dragSource === 'editor' || (sourceEditor?.containsTarget(e.target) && !hasFiles(e))) return;
  e.preventDefault();
});
document.addEventListener('drop', (e) => {
  const fromApp = dragSource !== 'outside';
  if (sourceEditor?.containsTarget(e.target) && !hasFiles(e) && dragSource !== 'app') return;
  e.preventDefault();
  dragDepth = 0;
  dropEl.hidden = true;
  if (fromApp) return;
  const f = e.dataTransfer?.files[0];
  if (f) {
    if (f.name.endsWith('.m2review.json')) {
      void importReviewFile(f).catch((err: unknown) => {
        setStatus(`Review import failed: ${err instanceof Error ? err.message : String(err)}`, true);
      });
    } else if (f.name.endsWith('.m2script.js') || f.name.endsWith('.user.js')) {
      void f
        .text()
        .then((t) => importScriptSource(t))
        .then((list) => {
          setStatus(`Imported ${list.length} script(s) (disabled by default — enable in Scripts tab)`);
          selectTab('scripts');
          setInspector(true);
          void refresh();
        });
    } else {
      void fromFile(f).then((d) => load(d));
    }
  }
});

let launched = false;

window.launchQueue?.setConsumer((params) => {
  const h = params.files?.[0];
  if (!h || h.kind !== 'file') return;
  launched = true;
  void fromLaunchHandle(h).then(
    (d) => {
      if (d) load(d);
    },
    (e: unknown) => {
      setStatus(`Could not open ${h.name}: ${e instanceof Error ? e.message : String(e)}`, true);
    },
  );
});
// Links between documents opened by URL stay in the app; Back and Forward work.
preview.addEventListener('click', (e) => {
  if (wysiwyg?.isEnabled()) {
    // In Visual edit mode, plain clicks edit link text; Ctrl/Cmd-click still opens the link.
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (a instanceof HTMLAnchorElement) {
      if (!e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        return;
      }
    }
    return;
  }
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
  if (!(a instanceof HTMLAnchorElement)) return;
  const target = docLinkTarget(a.getAttribute('href') ?? '', docUrl, location.href);
  if (target === null) {
    // Links to other sites open in a new tab, so the app and its draft stay put.
    let u: URL | null = null;
    try {
      u = new URL(a.getAttribute('href') ?? '', docUrl ?? location.href);
    } catch {
      u = null;
    }
    if (u && (u.protocol === 'https:' || u.protocol === 'http:') && u.origin !== location.origin) {
      e.preventDefault();
      openExternal(u.href);
    }
    return;
  }
  e.preventDefault();
  navigateTo(target);
});
// Split view: a click in the page shows the matching place in the source.
preview.addEventListener('click', (e) => {
  if (!isSplit() || wysiwyg?.isEnabled() || e.button !== 0) return;
  if (!(window.getSelection()?.isCollapsed ?? true)) return; // the user is selecting text
  const t = e.target instanceof Element ? e.target : null;
  if (!t || t.closest(INTERACTIVE)) return;
  const block = t.closest<HTMLElement>('[data-m2-line]');
  if (!block || !preview.contains(block)) return;
  const line = Number(block.dataset.m2Line);
  if (Number.isFinite(line)) seekEditor(line);
});
window.addEventListener('popstate', () => {
  if (!confirmDiscard()) {
    history.pushState(null, '', currentHref);
    return;
  }
  const p = new URLSearchParams(location.search).get('url');
  if (p !== null && p !== '') void openUrl(p, 'none');
  else openDraft('none');
});

// ---------------------------------------------------------------- start
for (const b of document.querySelectorAll<HTMLElement>('[data-tip]')) {
  const sc = b.dataset.shortcut;
  const tip = b.dataset.tip ?? '';
  b.title = sc === undefined ? tip : `${tip} (${sc.replace('Mod', MOD)})`;
}
for (const k of document.querySelectorAll('.kbd-mod')) k.textContent = MOD;

applyTheme();
setView(workspaceLayout.state.view, false);
setInspector(workspaceLayout.state.inspectorOpen, false);
selectTab('diag');

// Share target (GET), `?url=` and initial content.
const params = new URLSearchParams(location.search);
const shared = params.get('text');
const urlParam = params.get('url');

function startDraft(): void {
  const initialText = localStorage.getItem(DRAFT_KEY) ?? SAMPLE;
  sourceEditor?.setValue(initialText);
  isUntitled = true;
  allowMd2InHandle = false;
  setDocName(suggestedSaveName('untitled.md', usesMarkdown2Features(initialText)));
  updateCursor();
  updateCounts();
  updateSaveState();
  void refresh();
}
if (shared !== null) {
  history.replaceState(null, '', location.pathname);
  const sharedName = suggestedSaveName(`${params.get('title') ?? 'shared'}.md`, usesMarkdown2Features(shared));
  load({ name: sharedName, text: shared }, { kind: 'share' });
} else if (urlParam !== null && urlParam !== '') {
  setDocName(fileName);
  void openUrl(urlParam, 'replace').then((ok) => {
    if (ok || launched) return;
    history.replaceState(null, '', location.pathname);
    currentHref = location.href;
    startDraft();
  });
} else {
  startDraft();
}
drive.init();

// Offline support and update prompt.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  let updating = false;
  const updateBtn = $('update');
  void navigator.serviceWorker.register('/sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          updateBtn.hidden = false;
          updateBtn.onclick = () => {
            updating = true;
            w.postMessage('skip-waiting');
          };
        }
      });
    });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updating) location.reload();
  });
}