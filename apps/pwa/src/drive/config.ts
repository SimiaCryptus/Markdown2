// Build-time configuration (injected by vite.config.ts via `define`).
declare const __GOOGLE_CLIENT_ID__: string | undefined;
declare const __GOOGLE_API_KEY__: string | undefined;
declare const __GOOGLE_APP_ID__: string | undefined;

export const CLIENT_ID: string = typeof __GOOGLE_CLIENT_ID__ !== 'undefined' ? __GOOGLE_CLIENT_ID__ : '';
export const API_KEY: string = typeof __GOOGLE_API_KEY__ !== 'undefined' ? __GOOGLE_API_KEY__ : '';
export const APP_ID: string = typeof __GOOGLE_APP_ID__ !== 'undefined' ? __GOOGLE_APP_ID__ : '';

// drive.file: access only to files the user opens/creates with Markdown2 or picks in the Picker.
export const SCOPES = 'https://www.googleapis.com/auth/drive.file';

// Must match the Drive UI integration registered in the Google Cloud Console.
export const DEFAULT_MIME = 'text/markdown';
export const PICKER_MIME_TYPES = [
  'text/markdown',
  'text/x-markdown',
  'text/plain',
  'application/octet-stream',
].join(',');

// Drive needs a real origin (OAuth), so it is automatically inert under file:// or plain remote http://.
export function driveAvailable(): boolean {
  return (
    typeof location !== 'undefined' &&
    (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname))
  );
}
