import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { DemoReport } from "../demoReport";
import { DemoNarrator } from "../narrator";
import { createSplashHelpers } from "./splash";
import { demoClick, demoSelect, demoType, installDemoCursor } from "./uiMotion";

export { demoClick, demoSelect, demoType, installDemoCursor };

const PROJECT_NAME = "Markdown2";
const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
export const DEMO_ROOT = path.join(REPO_ROOT, "demo");
export const SERIES_DIR = path.join(DEMO_ROOT, "series");
const TOKENS_CSS_PATH = path.join(
  REPO_ROOT,
  "apps",
  "pwa",
  "src",
  "tokens.css",
);

const splash = createSplashHelpers({
  brandLabel: "Markdown2 · Reference Reader",
  repoUrl: "https://github.com/SimiaCryptus/Markdown2",
  installCmd: "cd apps/pwa && npm install && npm run dev",
  tokensCssPath: TOKENS_CSS_PATH,
});

export const { showIntroSplash, showOutroSplash } = splash;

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

const VIRTUAL_FILES: Record<string, { contentType: string; body: string }> = {
  "/demo-vault.md": {
    contentType: "text/markdown; charset=utf-8",
    body: DEMO_VAULT_DOC,
  },
};

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

interface StaticServerHandle {
  url: string;
  stop: () => Promise<void>;
}

async function startPwaStaticServer(): Promise<StaticServerHandle> {
  const distDir = path.join(REPO_ROOT, "apps", "pwa", "dist");
  const indexHtml = path.join(distDir, "index.html");
  if (!existsSync(indexHtml)) {
    throw new Error(
      `Built PWA bundle not found at ${indexHtml}. Run "npm run build" in tools/Markdown2/apps/pwa first.`,
    );
  }

  const server: Server = createServer((req, res) => {
    const rawUrl = (req.url ?? "/").split("?")[0] ?? "/";
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawUrl);
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    const virtual = VIRTUAL_FILES[decodedPath];
    if (virtual) {
      res.writeHead(200, {
        "Content-Type": virtual.contentType,
        "Cache-Control": "no-cache",
      });
      res.end(virtual.body);
      return;
    }

    const relPath = decodedPath.replace(/^\/+/, "");
    let filePath = path.resolve(distDir, relPath || "index.html");

    if (!filePath.startsWith(distDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }

    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Not found: ${decodedPath}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
    });
    res.end(readFileSync(filePath));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${addr.port}/`;

  return {
    url,
    stop: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

export interface EpisodeContext {
  slug: string;
  title: string;
  appUrl: string;
  demo: DemoReport;
  narrator: DemoNarrator;
  stopAll: (passed: boolean, rawVideoPath?: string) => Promise<void>;
}

export async function setupEpisode(options: {
  slug: string;
  title: string;
  narrationLines: readonly string[];
}): Promise<EpisodeContext> {
  const episodeDir = path.join(SERIES_DIR, options.slug);
  const demo = new DemoReport({
    demoDir: episodeDir,
    demoRoot: DEMO_ROOT,
    title: options.title,
    projectName: PROJECT_NAME,
    tokensCssPath: TOKENS_CSS_PATH,
  });
  const narrator = new DemoNarrator();

  demo.init();
  // Prerender all TTS clips BEFORE Playwright starts recording video
  await narrator.prerender(options.narrationLines);

  if (process.env.DEMO_THEME?.trim()) {
    demo.setTheme(process.env.DEMO_THEME.trim());
  }

  const server = await startPwaStaticServer();

  return {
    slug: options.slug,
    title: options.title,
    appUrl: server.url,
    demo,
    narrator,
    stopAll: async (passed: boolean, rawVideoPath?: string) => {
      try {
        if (passed && narrator.enabled && rawVideoPath) {
          const composed = narrator.composeVideo(
            rawVideoPath,
            demo.demoDir,
            "video",
          );
          demo.setVideo({
            videoRelPath: path.basename(composed.videoPath),
            srtRelPath: path.basename(composed.srtPath),
            vttRelPath: path.basename(composed.vttPath),
            ttsProvider: composed.provider,
            durationSec: composed.durationSec,
            cueCount: composed.cueCount,
          });
        }
      } finally {
        narrator.cleanup();
        demo.write();
        await server.stop();
      }
    },
  };
}
