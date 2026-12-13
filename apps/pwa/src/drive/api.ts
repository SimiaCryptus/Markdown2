// Minimal Google Drive v3 REST client (fetch only, no gapi Drive client).
import { accessToken, clearToken } from './auth.js';

const API = 'https://www.googleapis.com/drive/v3/files';
const UP = 'https://www.googleapis.com/upload/drive/v3/files';
const FIELDS = 'id,name,mimeType,headRevisionId,capabilities(canEdit)';

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType?: string;
  headRevisionId?: string;
  capabilities?: {
    canEdit?: boolean;
  };
}

export interface CreateFileParams {
  name: string;
  parents?: string[];
  mimeType: string;
  text: string;
}

export class AuthError extends Error {
  readonly auth = true;
  constructor(msg = 'Google Drive sign-in needed.') {
    super(msg);
    this.name = 'AuthError';
  }
}

export function isAuthError(err: unknown): err is AuthError {
  return err instanceof AuthError || (typeof err === 'object' && err !== null && 'auth' in err && (err as { auth?: unknown }).auth === true);
}

async function call(url: string, opts: RequestInit = {}): Promise<Response> {
  const t = accessToken();
  if (!t) throw new AuthError();
  const headers: Record<string, string> = {};
  if (opts.headers && !(opts.headers instanceof Headers) && !Array.isArray(opts.headers)) {
    Object.assign(headers, opts.headers);
  }
  headers['authorization'] = `Bearer ${t}`;
  const res = await fetch(url, { ...opts, headers });
  if (res.status === 401) {
    clearToken();
    throw new AuthError('Your Google Drive session expired.');
  }
  if (!res.ok) {
    let msg = '';
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      msg = data.error?.message ?? '';
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(`Google Drive error ${res.status}${msg ? `: ${msg}` : ''}`);
  }
  return res;
}

const q = (): string => `fields=${encodeURIComponent(FIELDS)}&supportsAllDrives=true`;
const fid = (id: string): string => encodeURIComponent(id);

export async function getMeta(id: string): Promise<DriveFileMeta> {
  const res = await call(`${API}/${fid(id)}?${q()}`);
  return (await res.json()) as DriveFileMeta;
}

export async function download(id: string): Promise<string> {
  const res = await call(`${API}/${fid(id)}?alt=media&supportsAllDrives=true`);
  return await res.text();
}

function multipart(meta: Record<string, unknown>, text: string, type: string): { headers: Record<string, string>; body: string } {
  let b: string;
  do {
    b = `md2-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  } while (text.includes(b));
  const body = [
    `--${b}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(meta),
    `--${b}`,
    `Content-Type: ${type}; charset=UTF-8`,
    '',
    text,
    `--${b}--`,
    '',
  ].join('\r\n');
  return { headers: { 'content-type': `multipart/related; boundary=${b}` }, body };
}

export async function createFile({ name, parents, mimeType, text }: CreateFileParams): Promise<DriveFileMeta> {
  const meta: Record<string, unknown> = { name, mimeType };
  if (parents && parents.length > 0) meta['parents'] = parents;
  const res = await call(`${UP}?uploadType=multipart&${q()}`, {
    method: 'POST',
    ...multipart(meta, text, mimeType),
  });
  return (await res.json()) as DriveFileMeta;
}

export async function updateFile(id: string, text: string, mimeType: string): Promise<DriveFileMeta> {
  const res = await call(`${UP}/${fid(id)}?uploadType=media&${q()}`, {
    method: 'PATCH',
    headers: { 'content-type': `${mimeType}; charset=UTF-8` },
    body: text,
  });
  return (await res.json()) as DriveFileMeta;
}
