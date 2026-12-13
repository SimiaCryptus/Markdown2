// Google Picker: choose a Markdown / Markdown2 document in Drive. Picking grants drive.file access to that file.
import { API_KEY, APP_ID, PICKER_MIME_TYPES } from './config.js';
import { connect, loadScript } from './auth.js';

interface DocsViewInstance {
  setMimeTypes: (types: string) => DocsViewInstance;
  setMode: (mode: string) => DocsViewInstance;
  setIncludeFolders: (include: boolean) => DocsViewInstance;
  setEnableDrives: (enable: boolean) => DocsViewInstance;
}

interface PickerBuilderInstance {
  setAppId: (id: string) => PickerBuilderInstance;
  setOAuthToken: (token: string) => PickerBuilderInstance;
  setDeveloperKey: (key: string) => PickerBuilderInstance;
  setOrigin: (origin: string) => PickerBuilderInstance;
  setTitle: (title: string) => PickerBuilderInstance;
  addView: (view: DocsViewInstance) => PickerBuilderInstance;
  enableFeature: (feature: string) => PickerBuilderInstance;
  setCallback: (cb: (data: Record<string, unknown>) => void) => PickerBuilderInstance;
  build: () => { setVisible: (visible: boolean) => void };
}

interface GooglePickerNamespace {
  DocsView: new (viewId: string) => DocsViewInstance;
  PickerBuilder: new () => PickerBuilderInstance;
  ViewId: { DOCS: string };
  DocsViewMode: { LIST: string };
  Feature: { SUPPORT_DRIVES: string };
  Response: { ACTION: string; DOCUMENTS: string };
  Action: { PICKED: string; CANCEL: string };
  Document: { ID: string };
}

interface PickerWindow extends Window {
  gapi?: {
    load: (
      name: string,
      opts: {
        callback: () => void;
        onerror: () => void;
        timeout: number;
        ontimeout: () => void;
      },
    ) => void;
  };
  google?: {
    picker?: GooglePickerNamespace;
  };
}

export function pickerConfigured(): boolean {
  return Boolean(API_KEY && APP_ID);
}

export function preloadPicker(): Promise<void> | null {
  return pickerConfigured() ? loadScript('https://apis.google.com/js/api.js').catch(() => {}) : null;
}

export async function pickFile(): Promise<string | null> {
  if (!pickerConfigured()) {
    throw new Error(
      'This build has no Picker configuration (rebuild with GOOGLE_API_KEY and GOOGLE_APP_ID). You can still use Drive’s “Open with ▸ Markdown2”.',
    );
  }
  const token = await connect(); // first: keeps the popup inside the user gesture
  await loadScript('https://apis.google.com/js/api.js');
  const w = window as PickerWindow;
  if (!w.gapi?.load) throw new Error('Google Picker API did not initialize.');
  await new Promise<void>((resolve, reject) => {
    w.gapi?.load('picker', {
      callback: resolve,
      onerror: () => {
        reject(new Error('Could not load Google Picker.'));
      },
      timeout: 15_000,
      ontimeout: () => {
        reject(new Error('Timed out loading Google Picker.'));
      },
    });
  });
  const P = w.google?.picker;
  if (!P) throw new Error('Google Picker did not initialize.');
  return new Promise<string | null>((resolve) => {
    const mine = new P.DocsView(P.ViewId.DOCS)
      .setMimeTypes(PICKER_MIME_TYPES)
      .setMode(P.DocsViewMode.LIST)
      .setIncludeFolders(true);
    const shared = new P.DocsView(P.ViewId.DOCS)
      .setMimeTypes(PICKER_MIME_TYPES)
      .setMode(P.DocsViewMode.LIST)
      .setIncludeFolders(true)
      .setEnableDrives(true);
    new P.PickerBuilder()
      .setAppId(APP_ID)
      .setOAuthToken(token)
      .setDeveloperKey(API_KEY)
      .setOrigin(location.origin)
      .setTitle('Open a Markdown2 document')
      .addView(mine)
      .addView(shared)
      .enableFeature(P.Feature.SUPPORT_DRIVES)
      .setCallback((d) => {
        const action = d[P.Response.ACTION];
        if (action === P.Action.PICKED) {
          const docs = d[P.Response.DOCUMENTS] as Array<Record<string, unknown>> | undefined;
          const id = docs?.[0]?.[P.Document.ID];
          resolve(typeof id === 'string' ? id : null);
        } else if (action === P.Action.CANCEL) {
          resolve(null);
        }
      })
      .build()
      .setVisible(true);
  });
}
