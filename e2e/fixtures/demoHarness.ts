import { existsSync } from "node:fs";
import path from "node:path";
import {
  createDemoHarness,
  demoClick,
  demoSelect,
  demoType,
  installDemoCursor,
  startStaticServer,
  type EpisodeContext,
} from "@cognotik/e2e-demo-kit";

export {
  demoClick,
  demoSelect,
  demoType,
  installDemoCursor,
  type EpisodeContext,
};

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const DIST_DIR = path.join(REPO_ROOT, "apps", "pwa", "dist");
const TOKENS_CSS_PATH = path.join(
  REPO_ROOT,
  "apps",
  "pwa",
  "src",
  "tokens.css",
);

export const DEMO_VAULT_PASSPHRASE = "demo-secret";

/**
 * Self-contained Markdown2 document served at `/demo-vault.md` for Episode 5.
 * Contains a real age-encrypted nested Markdown2 document (passphrase: "demo-secret"),
 * a remote resource requiring explicit consent, and a malformed resource that fails closed.
 */
const DEMO_VAULT_DOC = `---
title: Trust Boundaries & Encrypted Sections
---
# Release Readiness Briefing

This document travels as a single plain-text Markdown2 file. Anyone can read the executive summary below, while sensitive sections stay sealed until unlocked with the right key.

## 1. Encrypted section (age)

The Q4 launch plan below is encrypted with **age** (\`encoding="base64 age"\`). Its title and size remain visible, while its contents stay locked in memory until you unlock it:

<<<VAULT type="text/markdown" encoding="base64 age" title="Confidential Q4 Launch Plan"
YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IHNjcnlwdCBjQ2tXcmpmOFRHejd3aFFQdEJCUUhnIDE4
CitUOWFVS0g3Y096bWFmNmRzTW9nOUFpS0FwR2VaY1lWcnZkTmJvbkp2ZDAKLS0tIEI1MXhhUzlI
bFY0aUNRYXhsdzg0NGNhME0rM0RoZHV1akt3VFNlM2hDQ1kKVH3+jRh+7arEFu/MzFjoSpuO8+xo
bzPPyO1cDthC4LOhm4ACVZyy0hggn32MKkt7ybczvhltKgCLxxISJPd7W5lVtVYIWH51qgrl/91Z
MyOra1bLwkzuOfNWeunB3lZC0i2lq1f0NXnNlPg+Ru/5NUaq641c7VZ3I60k8EXdU17MK2LpvX/1
RwifYsitTnCtRkKmdhaRSCd2NsKZoKBrq/now+ItSBLZziHPPqRZQc3StuAVEOZ8qixTDn5A1DrW
UBLCx9sCVk5QGA8XSqFUq8f4bU17IAOoCUxHva5R2GCCS7DDx1m/KX128goEK84hLvhngDG3RgXd
nmCSb8byCjvVuwzz25MdbJ3uIu/33G9huV9CX1QBBK+0uWJqkcSWqoga4CZgwCgUMYY4RmaOa9yE
jyYLZ+D0BhSzKfQOF0Qs1YaIK6+uYegFIpoxxAvsNH8+g1/t74ULbQjroIOl8pnybQSWHpyFZYS5
LG8G
VAULT

## 2. Explicit remote consent

A linked resource never fetches automatically. Opening a file grants zero network access until you click **Load…**:

<<<BADGE type="image/svg+xml" encoding="uri" title="Project icon (linked resource)"
/icon.svg
BADGE

## 3. Broken means closed

A resource with an invalid encoding or missing type never spills its raw bytes into the page — it renders as a failed placeholder with a diagnostic:

<<<BROKEN type="text/plain" encoding="base64" title="Corrupted attachment"
%%%not-valid-base64%%%
BROKEN
`;

export const harness = createDemoHarness({
  projectName: "Markdown2",
  brandLabel: "Markdown2 · Reference Reader",
  repoRoot: REPO_ROOT,
  repoUrl: "https://github.com/SimiaCryptus/Markdown2",
  installCmd: "cd apps/pwa && npm install && npm run dev",
  tokensCssPath: TOKENS_CSS_PATH,
  startServer: async () => {
    const indexHtml = path.join(DIST_DIR, "index.html");
    if (!existsSync(indexHtml)) {
      throw new Error(
        `Built PWA bundle not found at ${indexHtml}. Run "npm run build" in tools/Markdown2/apps/pwa first.`,
      );
    }
    return startStaticServer({
      rootDir: DIST_DIR,
      mimeTypes: {
        ".webmanifest": "application/manifest+json; charset=utf-8",
        ".csv": "text/csv; charset=utf-8",
        ".tsv": "text/tab-separated-values; charset=utf-8",
        ".txt": "text/plain; charset=utf-8",
      },
      virtualFiles: {
        "/demo-vault.md": {
          contentType: "text/markdown; charset=utf-8",
          body: DEMO_VAULT_DOC,
        },
      },
    });
  },
});

export const {
  DEMO_ROOT,
  SERIES_DIR,
  setupEpisode,
  defineEpisode,
  showIntroSplash,
  showOutroSplash,
  buildSeriesIndex,
} = harness;
