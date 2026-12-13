// Google Identity Services token flow. The access token lives in memory only — never persisted.
import { CLIENT_ID, SCOPES } from './config.js';

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  scope?: string;
}

interface TokenClientConfig {
  client_id: string;
  scope: string;
  login_hint?: string;
  callback: (res: TokenResponse) => void;
  error_callback?: (err: { type?: string } | undefined) => void;
}

interface TokenClient {
  requestAccessToken: () => void;
}

interface GoogleOAuth2 {
  initTokenClient: (config: TokenClientConfig) => TokenClient;
  hasGrantedAllScopes: (tokenResponse: TokenResponse, firstScope: string, ...rest: string[]) => boolean;
  revoke: (token: string, done?: () => void) => void;
}

interface GoogleWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: GoogleOAuth2;
    };
  };
}

let token: string | null = null;
let expiry = 0;
let pending: Promise<string> | null = null;
const scripts = new Map<string, Promise<void>>();

export function loadScript(src: string): Promise<void> {
  const existing = scripts.get(src);
  if (existing) return existing;
  const promise = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => {
      resolve();
    };
    s.onerror = () => {
      scripts.delete(src);
      reject(new Error(`Could not load ${new URL(src).host} (offline or blocked?)`));
    };
    document.head.append(s);
  });
  scripts.set(src, promise);
  return promise;
}

export function loadGis(): Promise<void> {
  return loadScript('https://accounts.google.com/gsi/client');
}

export function hasToken(): boolean {
  return token !== null && Date.now() < expiry - 60_000;
}

export function accessToken(): string | null {
  return hasToken() ? token : null;
}

export function clearToken(): void {
  token = null;
  expiry = 0;
}

// Opens Google's consent popup if needed. Call from a user gesture (click / keypress).
export async function connect(hint?: string): Promise<string> {
  if (hasToken() && token !== null) return token;
  if (!CLIENT_ID) {
    throw new Error('This build has no Google client ID (rebuild with GOOGLE_CLIENT_ID).');
  }
  await loadGis();
  if (pending) return pending;
  const oauth = (window as GoogleWindow).google?.accounts?.oauth2;
  if (!oauth) throw new Error('Google Identity Services did not initialize.');
  const run = new Promise<string>((resolve, reject) => {
    const config: TokenClientConfig = {
      client_id: CLIENT_ID,
      scope: SCOPES,
      callback: (res) => {
        if (res.error) {
          reject(new Error(`Google sign-in: ${res.error}`));
          return;
        }
        if (!res.access_token || !oauth.hasGrantedAllScopes(res, SCOPES)) {
          reject(new Error('Google Drive access was not granted.'));
          return;
        }
        token = res.access_token;
        expiry = Date.now() + (Number(res.expires_in) || 3600) * 1000;
        resolve(token);
      },
      error_callback: (e) => {
        reject(
          new Error(
            e?.type === 'popup_closed'
              ? 'The Google sign-in window was closed.'
              : e?.type === 'popup_failed_to_open'
                ? 'The Google sign-in popup was blocked.'
                : `Google sign-in failed${e?.type ? `: ${e.type}` : '.'}`,
          ),
        );
      },
    };
    if (hint) config.login_hint = hint;
    const client = oauth.initTokenClient(config);
    client.requestAccessToken();
  }).finally(() => {
    pending = null;
  });
  pending = run;
  return run;
}

export function signOut(): void {
  const oauth = (window as GoogleWindow).google?.accounts?.oauth2;
  if (token !== null && oauth) {
    oauth.revoke(token, () => {});
  }
  clearToken();
}
