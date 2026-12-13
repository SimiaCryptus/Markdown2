import { usesMarkdown2Features } from '@markdown2/core';

export interface OpenedDocument {
  name: string;
  text: string;
  handle?: FileSystemFileHandle;
}

const OPEN_TYPES: FilePickerAcceptType[] = [
  { description: 'Markdown / Markdown2', accept: { 'text/markdown': ['.md', '.md2', '.markdown'] } },
];

const MD_SAVE_TYPES: FilePickerAcceptType[] = [
  { description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'] } },
  { description: 'Markdown2', accept: { 'text/markdown': ['.md2'] } },
];

const MD2_SAVE_TYPES: FilePickerAcceptType[] = [
  { description: 'Markdown2', accept: { 'text/markdown': ['.md2'] } },
  { description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'] } },
];

export function isMd2FileName(name: string): boolean {
  return /\.md2$/i.test(name);
}

/**
 * Compute the suggested save filename for a document.
 *
 * - When `usesMd2` is true, `.md`/`.markdown` becomes `.md2` (and names without
 *   a `.md2` extension get `.md2` appended).
 * - When `usesMd2` is false, `untitled.md2` reverts to `untitled.md`, while
 *   explicitly named files keep their existing name.
 */
export function suggestedSaveName(currentName: string, usesMd2: boolean): string {
  const trimmed = currentName.trim();
  if (trimmed === '') return usesMd2 ? 'untitled.md2' : 'untitled.md';
  if (usesMd2) {
    if (isMd2FileName(trimmed)) return trimmed;
    if (/\.(?:md|markdown)$/i.test(trimmed)) return trimmed.replace(/\.(?:md|markdown)$/i, '.md2');
    return `${trimmed}.md2`;
  }
  if (/^untitled\.md2$/i.test(trimmed)) return 'untitled.md';
  return trimmed;
}

export function saveFileTypes(usesMd2: boolean): FilePickerAcceptType[] {
  return usesMd2 ? MD2_SAVE_TYPES : MD_SAVE_TYPES;
}

const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

export async function fromHandle(handle: FileSystemFileHandle): Promise<OpenedDocument> {
  const file = await handle.getFile();
  return { name: file.name, text: await file.text(), handle };
}

type PermissionHandle = FileSystemFileHandle & {
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
};

/**
 * Open a handle received from `window.launchQueue`.
 * Retries once via `requestPermission` if the browser initially rejects with `NotAllowedError`.
 */
export async function fromLaunchHandle(handle: FileSystemHandle): Promise<OpenedDocument | null> {
  if (handle.kind !== 'file') return null;
  const fh = handle as PermissionHandle;
  try {
    return await fromHandle(fh);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotAllowedError' && typeof fh.requestPermission === 'function') {
      const state = await fh.requestPermission({ mode: 'read' });
      if (state === 'granted') return await fromHandle(fh);
    }
    throw e;
  }
}

export async function fromFile(file: File): Promise<OpenedDocument> {
  return { name: file.name, text: await file.text() };
}

/** File System Access API when available, else a plain file input. */
export async function openDocument(input: HTMLInputElement): Promise<OpenedDocument | null> {
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await window.showOpenFilePicker({ types: OPEN_TYPES });
      return handle ? await fromHandle(handle) : null;
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  return new Promise((resolve) => {
    input.value = '';
    input.onchange = () => {
      const f = input.files?.[0];
      if (f) void fromFile(f).then(resolve);
      else resolve(null);
    };
    input.oncancel = () => {
      resolve(null);
    };
    input.click();
  });
}

export interface SaveOptions {
  /** Whether the document uses Markdown2 features. Computed from `text` if omitted. */
  usesMd2?: boolean;
  /** Always prompt for a destination instead of overwriting `handle`. */
  forceSaveAs?: boolean;
  /** Allow saving Markdown2 content directly to an existing non-`.md2` handle. */
  allowExistingExtension?: boolean;
}

export type SaveOutcome =
  | { kind: 'file'; handle: FileSystemFileHandle }
  | { kind: 'download'; name: string }
  | { kind: 'cancelled' };

/** Save the document source. Reports where it went, or that the user cancelled. */
export async function saveDocument(
  text: string,
  name: string,
  handle?: FileSystemFileHandle,
  options: SaveOptions = {},
): Promise<SaveOutcome> {
  const usesMd2 = options.usesMd2 ?? usesMarkdown2Features(text);
  const targetName = suggestedSaveName(name, usesMd2);
  const canReuseHandle =
    handle !== undefined &&
    !options.forceSaveAs &&
    (!usesMd2 || isMd2FileName(handle.name) || options.allowExistingExtension === true);
  let h = canReuseHandle ? handle : undefined;
  if (!h && window.showSaveFilePicker) {
    try {
      h = await window.showSaveFilePicker({ suggestedName: targetName, types: saveFileTypes(usesMd2) });
    } catch (e) {
      if (isAbort(e)) return { kind: 'cancelled' };
      throw e;
    }
  }
  if (h) {
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
    return { kind: 'file', handle: h };
  }
  downloadBytes(new TextEncoder().encode(text), targetName);
  return { kind: 'download', name: targetName };
}

/**
 * Download bytes. Always `application/octet-stream`, so the browser never
 * renders a resource based on its untrusted declared type.
 */
export function downloadBytes(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}