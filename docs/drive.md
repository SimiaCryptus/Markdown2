# Google Drive Integration & Setup Guide

Markdown2 (`apps/pwa`) can open, create, and autosave `.md` and `.md2` documents directly in Google Drive whenever it is served over HTTPS or localhost (including as an installed PWA). Under `file://` or plain remote `http://`, Drive features remain inert. Documents remain plain Markdown / Markdown2 text files; Drive is only where the file lives.

---

## Architecture

The integration is self-contained under `apps/pwa/src/drive/` and compiled into `apps/pwa/dist/` by Vite (`apps/pwa/vite.config.ts`):

| Module                         | Responsibility                                                                                                                                                                                                        |
| :----------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/pwa/src/drive/config.ts` | Reads build-time defines (`__GOOGLE_CLIENT_ID__`, `__GOOGLE_API_KEY__`, `__GOOGLE_APP_ID__`), declares `SCOPES` (`drive.file`), `DEFAULT_MIME` (`text/markdown`), `PICKER_MIME_TYPES`, and checks `driveAvailable()`. |
| `apps/pwa/src/drive/auth.ts`   | Dynamically loads Google Identity Services (`accounts.google.com/gsi/client`), runs the OAuth 2.0 popup token client (`initTokenClient`), keeps the access token in memory only, and revokes it on sign-out.          |
| `apps/pwa/src/drive/api.ts`    | Minimal Drive v3 REST client using `fetch` (no `gapi` Drive client): `getMeta`, `download`, `createFile` (`multipart/related`), and `updateFile` (`uploadType=media`), all with `supportsAllDrives=true`.             |
| `apps/pwa/src/drive/picker.ts` | Dynamically loads `apis.google.com/js/api.js` + `google.picker`, presents **My Drive** and **Shared Drives** views (both with folder navigation enabled), and returns the picked file ID.                             |
| `apps/pwa/src/drive/index.ts`  | Orchestrates Drive launch parameters (`?state=`), opening/creating, debounced autosave, `headRevisionId` conflict checks, read-only copies, unlinking, and the `#drive-banner` UI.                                    |

UI entry points:

- **Banner (`#drive-banner` in `apps/pwa/index.html`)**: prompts for a user gesture before opening Google's OAuth popup (required by browser popup blockers) and surfaces errors with **Retry** and dismiss (`×`) buttons.
- **Drive menu (`#drive-btn` / `#drive-menu`)**: exposes _Open from Google Drive…_, _Save to Google Drive_, _New document in Google Drive_, and _Sign out of Google Drive_ whenever `driveAvailable()` is true.
- **Save & status bar (`apps/pwa/src/main.ts`)**: `Ctrl/Cmd+S` saves back to Google Drive when a Drive document is linked (`Ctrl/Cmd+Shift+S` still saves a local copy), and `#save-state` displays Drive sync state.
- **Service worker (`apps/pwa/public/sw.js`)**: ignores cross-origin Google API hosts and never caches `?state=` Drive launch navigation responses.

---

## How the Integration Behaves

### Availability

Drive features are active automatically whenever the page is served from `https:` or a loopback origin (`localhost`, `127.0.0.1`, `[::1]`) — including when installed as a PWA.

Under `file://` or plain `http://` on a non-loopback host, `driveAvailable()` returns `false`, the Drive menu button stays hidden, and Google scripts are never loaded.

### File Formats & Scope

- **Documents**: saved as `.md` or `.md2` (using `suggestedSaveName`, which switches to `.md2` when Markdown2 features are present) with MIME type `text/markdown`.
- **Picker filter**: accepts `text/markdown`, `text/x-markdown`, `text/plain`, and `application/octet-stream` (so manually uploaded `.md2` files are selectable).
- **OAuth scope**: `https://www.googleapis.com/auth/drive.file` (non-sensitive). Markdown2 can access **only** files you open via Drive's _Open with_, create with Markdown2, or select in the Google Picker.

### Authentication & Token Lifecycle

- Uses Google Identity Services' **Token Model** (`google.accounts.oauth2.initTokenClient`) in a popup.
- The access token is stored **in memory only** — never in `localStorage`, cookies, or saved documents.
- Tokens are treated as expired 60 seconds before `expires_in`. On a `401` response or expiry, the token is cleared, the status bar switches to `⚠ Sign-in needed · click Save`, and the next manual save reconnects.
- Signing out (_Drive ▸ Sign out of Google Drive_) cancels any pending autosave timer, calls `google.accounts.oauth2.revoke()`, and clears the in-memory token.

### Autosave, Conflicts & Unlinking

- **Autosave** triggers **2.5 seconds** after the last edit, and immediately when the tab becomes hidden (`visibilitychange`) if signed in.
- Closing the tab with unsaved edits on an editable Drive file triggers the browser's `beforeunload` confirmation.
- Before uploading, `saveToDrive()` fetches the current metadata:
  - If `capabilities.canEdit` became `false`, Markdown2 marks the file read-only instead of failing repeatedly.
  - If `headRevisionId` changed since the last open/save, Markdown2 prompts whether to overwrite Drive with your version or reload the Drive version.
- Saving a **read-only** Drive file prompts to save a copy to your Drive.
- Opening a local file, URL document, or dropping a file automatically **unlinks** Drive, cancels pending autosaves, and removes `?state=` from the URL.

### Encryption Caveat

`age`-encrypted resource blocks are uploaded to Drive as ciphertext; passphrases, secret keys, and decrypted plaintext never leave memory. Keep in mind that Google Drive retains **revision history**, so earlier unencrypted revisions of a file remain accessible in Drive until pruned.

---

## Setup Guide (Separate Google Cloud App)

Create a dedicated Google Cloud project for Markdown2 (`md2.cognotik.com`). You need three values:

| Environment Variable |       Required?       | Purpose                                                                               |
| :------------------- | :-------------------: | :------------------------------------------------------------------------------------ |
| `GOOGLE_CLIENT_ID`   | **Yes** (for sign-in) | OAuth 2.0 Web Client ID for Google Identity Services.                                 |
| `GOOGLE_API_KEY`     | Optional (for Picker) | Browser API key for _Open from Google Drive…_ (Google Picker).                        |
| `GOOGLE_APP_ID`      | Optional (for Picker) | Numeric Google Cloud **Project Number** (grants `drive.file` access to picked files). |

> **Note:** If `GOOGLE_API_KEY` or `GOOGLE_APP_ID` is omitted, the in-app Picker is disabled, but Drive's _Open with ▸ Markdown2_ and _New ▸ More ▸ Markdown2_ still work.

### 1. Create a Google Cloud Project

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a new project (e.g. `Markdown2`).
2. On the **Dashboard / Project Info** card, copy the **Project number** (all digits). This is your **`GOOGLE_APP_ID`**.

### 2. Enable Required APIs

Go to **APIs & Services ▸ Library** and enable:

1. **Google Drive API**
2. **Google Picker API**

### 3. Configure the OAuth Consent Screen

Go to **Google Auth Platform ▸ Branding / Audience / Data Access** (or **APIs & Services ▸ OAuth consent screen**):

1. Choose **External** (or **Internal** for a Google Workspace organization).
2. Fill in the app details:
   - **App name**: `Markdown2`
   - **Application home page**: `https://md2.cognotik.com/`
   - **Privacy policy**: `https://md2.cognotik.com/privacy.html`
   - **Terms of service**: `https://md2.cognotik.com/terms.html`
   - **App logo**: upload `apps/pwa/public/icon-128.png`.
3. Under **Data Access / Scopes**, add:
   - `https://www.googleapis.com/auth/drive.file`
4. While in **Testing** mode, add your Google account(s) under **Test users**. When ready for public users, publish the app.

### 4. Create an OAuth 2.0 Client ID (`GOOGLE_CLIENT_ID`)

Go to **APIs & Services ▸ Credentials ▸ + Create Credentials ▸ OAuth client ID**:

1. Application type: **Web application**.
2. Name: `Markdown2 Web Client`.
3. Under **Authorized JavaScript origins**, add every origin where `apps/pwa` will be served (no trailing slashes):
   - Production: `https://md2.cognotik.com`
   - Local development: `http://localhost:5173` (Vite dev) and `http://localhost:4173` (Vite preview)
4. Leave **Authorized redirect URIs** empty (GIS uses the popup Token Model).
5. Copy the **Client ID** as **`GOOGLE_CLIENT_ID`**.

### 5. Create an API Key for Google Picker (`GOOGLE_API_KEY`)

Go to **APIs & Services ▸ Credentials ▸ + Create Credentials ▸ API key**:

1. Copy the key as **`GOOGLE_API_KEY`**.
2. Click **Edit API key** and restrict it:
   - **Application restrictions**: _Websites (HTTP referrers)_ — allow `https://md2.cognotik.com/*`, `http://localhost:5173/*`, and `http://localhost:4173/*`.
   - **API restrictions**: _Restrict key_ — select **Google Picker API** (and **Google Drive API** if desired).

### 6. Configure Google Drive UI Integration (Optional — "Open with" & "New")

To appear in Google Drive's **Open with ▸ Markdown2** and **New ▸ More ▸ Markdown2** menus:

1. Go to **APIs & Services ▸ Enabled APIs & services ▸ Google Drive API ▸ Drive UI Integration** tab.
2. Fill in:
   - **Application Name**: `Markdown2`
   - **Open URL**: `https://md2.cognotik.com/`
   - **Default MIME Types**: `text/markdown`
   - **Secondary MIME Types**: `text/x-markdown`, `text/plain`
   - **Default File Extensions**: `md2`, `md`
   - **Secondary File Extensions**: `markdown`
   - **Creating files**: check _Allow users to create new documents using this application_ and set **New URL** to `https://md2.cognotik.com/`.
   - **Application Icons**: upload `apps/pwa/public/icon-16.png`, `favicon-32.png`, `icon-64.png`, and `icon-128.png`.
3. Save the configuration.

### 7. Build & Test Locally

Public defaults live in [`.env.defaults`](../.env.defaults) and are loaded automatically by `apps/pwa/vite.config.ts` and `deploy.sh` (priority: `process.env` > `apps/pwa/.env` > `.env` > `.env.defaults`):

```bash
cd apps/pwa
GOOGLE_CLIENT_ID="your-client-id.apps.googleusercontent.com" \
GOOGLE_API_KEY="your-picker-api-key" \
GOOGLE_APP_ID="123456789012" \
npm run dev
```

Or put those values into `.env` (gitignored) or `.env.defaults` once your Google Cloud app is created, then run:

```bash
./deploy.sh
```
