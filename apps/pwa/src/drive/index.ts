// Google Drive integration: Drive "Open with" / "New", Picker, autosave back to the Drive file.
import { DEFAULT_MIME, driveAvailable } from './config.js';
import { connect, hasToken, loadGis, signOut } from './auth.js';
import { createFile, download, getMeta, isAuthError, updateFile, type DriveFileMeta } from './api.js';
import { pickFile, preloadPicker } from './picker.js';

export { driveAvailable, DEFAULT_MIME };

export type DriveStatus = '' | 'saved' | 'dirty' | 'saving' | 'signin' | 'readonly' | 'error';

export interface DriveLink {
  fileId: string;
  name: string;
  mimeType: string;
  rev: string | null;
  canEdit: boolean;
  savedSeq: number;
  status: DriveStatus;
  error: string;
}

export interface DriveLaunchState {
  action?: string;
  ids?: string[];
  exportIds?: string[];
  folderId?: string;
  userId?: string;
}

export interface DriveHost {
  getText: () => string;
  getSuggestedName: () => string;
  loadDocument: (name: string, text: string) => void;
  onSaved: (text: string, name: string) => void;
  onStateChange: () => void;
  announce: (msg: string, sticky?: boolean) => void;
  setBanner: (msg: string | null, label?: string, action?: () => void) => void;
  confirm?: (message: string) => boolean;
}

export interface DriveController {
  readonly link: DriveLink | null;
  readonly active: boolean;
  readonly dirty: boolean;
  init: () => boolean;
  notifyEdit: () => void;
  detach: (announceUnlink?: boolean) => void;
  openFromDrive: () => Promise<void>;
  openFile: (id: string, opts?: { discardLocal?: boolean }) => Promise<void>;
  createInDrive: (folderId?: string | null, opts?: { fresh?: boolean }) => Promise<void>;
  saveToDrive: (opts?: { manual?: boolean }) => Promise<void>;
  signOutDrive: () => void;
}

const AUTOSAVE_MS = 2500;

export function parseState(search: string = typeof location !== 'undefined' ? location.search : ''): DriveLaunchState | null {
  const raw = new URLSearchParams(search).get('state');
  if (!raw) return null;
  try {
    const st: unknown = JSON.parse(raw);
    if (!st || typeof st !== 'object' || Array.isArray(st)) return null;
    const obj = st as DriveLaunchState;
    if (obj.action === 'create' || obj.ids?.[0] || obj.exportIds?.[0]) return obj;
    return null;
  } catch {
    return null;
  }
}

export function createDriveController(host: DriveHost): DriveController {
  let current: DriveLink | null = null;
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> | null = null;

  const askConfirm = (msg: string): boolean => (host.confirm ? host.confirm(msg) : confirm(msg));
  const isDirty = (): boolean => current !== null && current.savedSeq !== seq;

  function setStatus(s: DriveStatus, err = ''): void {
    if (current) {
      current.status = s;
      current.error = err;
    }
    host.onStateChange();
  }

  function fail(err: unknown, retry: () => void): void {
    const message = err instanceof Error ? err.message : String(err);
    if (isAuthError(err)) {
      host.setBanner(message, 'Connect Google Drive', () => {
        void connect()
          .then(() => retry())
          .catch((x: unknown) => {
            fail(x, retry);
          });
      });
    } else {
      host.setBanner(`⚠ ${message}`, 'Retry', retry);
    }
    host.announce(`⚠ ${message}`, true);
  }

  function scheduleAutosave(): void {
    clearTimeout(timer);
    timer = undefined;
    if (isDirty() && current?.canEdit) {
      timer = setTimeout(() => {
        timer = undefined;
        void saveToDrive();
      }, AUTOSAVE_MS);
    }
  }

  function attach(meta: DriveFileMeta, savedAt: number): void {
    current = {
      fileId: meta.id,
      name: meta.name,
      mimeType: meta.mimeType || DEFAULT_MIME,
      rev: meta.headRevisionId ?? null,
      canEdit: meta.capabilities?.canEdit !== false,
      savedSeq: savedAt,
      status: '',
      error: '',
    };
    if (typeof location !== 'undefined' && typeof history !== 'undefined') {
      const nextUrl =
        location.pathname + '?state=' + encodeURIComponent(JSON.stringify({ action: 'open', ids: [meta.id] }));
      history.replaceState(null, '', nextUrl);
    }
    setStatus(!current.canEdit ? 'readonly' : isDirty() ? 'dirty' : 'saved');
    scheduleAutosave();
  }

  function detach(announceUnlink = false): void {
    clearTimeout(timer);
    timer = undefined;
    const wasLinked = current !== null;
    current = null;
    if (typeof location !== 'undefined' && typeof history !== 'undefined') {
      const params = new URLSearchParams(location.search);
      if (params.has('state')) {
        params.delete('state');
        const qs = params.toString();
        history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
      }
    }
    host.onStateChange();
    if (wasLinked && announceUnlink) {
      host.announce('This document is no longer linked to Google Drive.');
    }
  }

  async function openFile(id: string, { discardLocal = false } = {}): Promise<void> {
    if (!discardLocal && current?.canEdit && isDirty()) {
      await saveToDrive();
    }
    host.setBanner('Opening from Google Drive…');
    let meta: DriveFileMeta;
    let text: string;
    try {
      [meta, text] = await Promise.all([getMeta(id), download(id)]);
    } catch (e) {
      fail(e, () => {
        void openFile(id, { discardLocal });
      });
      return;
    }
    detach(false);
    host.loadDocument(meta.name, text);
    host.setBanner(null);
    attach(meta, seq);
    host.announce(`Opened “${meta.name}” from Google Drive.`);
  }

  async function openFromDrive(): Promise<void> {
    try {
      const id = await pickFile();
      if (id) await openFile(id);
    } catch (e) {
      fail(e, () => {
        void openFromDrive();
      });
    }
  }

  async function createInDrive(folderId: string | null = null, { fresh = false } = {}): Promise<void> {
    try {
      await connect();
    } catch (e) {
      fail(e, () => {
        void createInDrive(folderId, { fresh });
      });
      return;
    }
    if (current?.canEdit && isDirty()) {
      await saveToDrive();
    }
    detach(false);
    if (fresh) {
      host.loadDocument('untitled.md', '');
    }
    const at = seq;
    const text = host.getText();
    const name = host.getSuggestedName();
    host.setBanner('Creating document in Google Drive…');
    try {
      const createParams = folderId
        ? { name, parents: [folderId], mimeType: DEFAULT_MIME, text }
        : { name, mimeType: DEFAULT_MIME, text };
      const meta = await createFile(createParams);
      host.setBanner(null);
      host.onSaved(text, meta.name);
      attach(meta, at);
      host.announce(`Saved as “${meta.name}” in Google Drive.`);
    } catch (e) {
      fail(e, () => {
        void createInDrive(folderId, { fresh: false });
      });
    }
  }

  async function doSave(D: DriveLink, manual: boolean): Promise<void> {
    setStatus('saving');
    try {
      const meta = await getMeta(D.fileId);
      if (current !== D) return;
      if (meta.capabilities?.canEdit === false) {
        D.canEdit = false;
        setStatus('readonly');
        if (manual) host.announce(`“${meta.name}” is now read-only in Google Drive.`);
        return;
      }
      if (D.rev && meta.headRevisionId && meta.headRevisionId !== D.rev) {
        if (
          !askConfirm(
            `“${meta.name}” was changed in Google Drive since you opened it.\n\nOK: overwrite it with your version.\nCancel: load the Drive version.`,
          )
        ) {
          D.savedSeq = seq;
          await openFile(D.fileId, { discardLocal: true });
          return;
        }
      }
      const at = seq;
      const text = host.getText();
      const res = await updateFile(D.fileId, text, D.mimeType || DEFAULT_MIME);
      if (current !== D) return;
      D.rev = res.headRevisionId ?? D.rev;
      D.name = res.name || D.name;
      D.savedSeq = at;
      host.onSaved(text, D.name);
      setStatus(isDirty() ? 'dirty' : 'saved');
      if (manual) host.announce('Saved to Google Drive.');
      scheduleAutosave();
    } catch (e) {
      if (current !== D) return;
      const msg = e instanceof Error ? e.message : String(e);
      setStatus(isAuthError(e) ? 'signin' : 'error', msg);
      if (manual) host.announce(`⚠ ${msg}`, true);
    }
  }

  async function saveToDrive({ manual = false } = {}): Promise<void> {
    const D = current;
    if (!D) {
      if (manual) await createInDrive(null);
      return;
    }
    if (!D.canEdit) {
      if (manual && askConfirm(`You can't edit “${D.name}”. Save a copy to your Drive?`)) {
        await createInDrive(null);
      }
      return;
    }
    if (saving) {
      await saving;
      if (isDirty() || manual) await saveToDrive({ manual });
      return;
    }
    if (!manual && !isDirty()) return;
    clearTimeout(timer);
    timer = undefined;
    if (!hasToken()) {
      if (!manual) {
        setStatus('signin');
        return;
      }
      try {
        await connect();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        host.announce(`⚠ ${msg}`, true);
        setStatus('signin', msg);
        return;
      }
    }
    const run = doSave(D, manual).finally(() => {
      saving = null;
    });
    saving = run;
    await run;
  }

  function signOutDrive(): void {
    clearTimeout(timer);
    timer = undefined;
    signOut();
    if (current) setStatus('signin');
    host.announce('Signed out of Google Drive.');
  }

  async function handleState(st: DriveLaunchState): Promise<void> {
    try {
      await connect(st.userId);
    } catch (e) {
      fail(e, () => {
        void handleState(st);
      });
      return;
    }
    if (st.action === 'create') {
      await createInDrive(st.folderId ?? null, { fresh: true });
      return;
    }
    const id = st.ids?.[0] ?? st.exportIds?.[0];
    if (id) {
      await openFile(id);
      return;
    }
    host.setBanner(null);
  }

  function notifyEdit(): void {
    seq++;
    if (!current) return;
    if (current.canEdit && current.status !== 'saving') {
      current.status = 'dirty';
      host.onStateChange();
    }
    scheduleAutosave();
  }

  function init(): boolean {
    if (!driveAvailable()) return false;
    loadGis().catch(() => {});
    preloadPicker();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && isDirty() && hasToken()) {
          void saveToDrive();
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', (e) => {
        if (isDirty() && current?.canEdit) {
          e.preventDefault();
          e.returnValue = '';
        }
      });
    }

    const st = parseState();
    if (st) {
      host.setBanner(
        st.action === 'create'
          ? 'Google Drive asked Markdown2 to create a new document. Connect to continue.'
          : 'Google Drive asked Markdown2 to open a document. Connect to load it (browsers need a click before the Google sign-in window).',
        'Connect Google Drive',
        () => {
          void handleState(st);
        },
      );
      return true;
    }
    return false;
  }

  return {
    get link() {
      return current;
    },
    get active() {
      return current !== null;
    },
    get dirty() {
      return isDirty();
    },
    init,
    notifyEdit,
    detach,
    openFromDrive,
    openFile,
    createInDrive,
    saveToDrive,
    signOutDrive,
  };
}
