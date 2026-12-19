import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

/**
 * Load simple KEY=VALUE env files (priority: process.env > apps/pwa/.env > ../../.env > ../../.env.defaults).
 */
function loadDriveEnv(): Record<'GOOGLE_CLIENT_ID' | 'GOOGLE_API_KEY' | 'GOOGLE_APP_ID', string> {
  const out = { GOOGLE_CLIENT_ID: '', GOOGLE_API_KEY: '', GOOGLE_APP_ID: '' };
  const keys = ['GOOGLE_CLIENT_ID', 'GOOGLE_API_KEY', 'GOOGLE_APP_ID'] as const;
  for (const file of [here('../../.env.defaults'), here('../../.env'), here('./.env')]) {
    if (!existsSync(file)) continue;
    for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      if (k !== 'GOOGLE_CLIENT_ID' && k !== 'GOOGLE_API_KEY' && k !== 'GOOGLE_APP_ID') continue;
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      out[k] = v;
    }
  }
  for (const k of keys) {
    if (process.env[k] !== undefined && process.env[k] !== '') {
      out[k] = process.env[k];
    }
  }
  return out;
}

const driveEnv = loadDriveEnv();

/**
 * Tartlet (music sketches) is bundled from the sibling `tartlet/` folder in the
 * same repository, through relative paths: each `@tartlet/<pkg>` resolves to its
 * TypeScript source. No install, publish or workspace link is needed.
 */
const tartletPkgs = here('../../../tartlet/packages/');
const tartletAlias: Record<string, string> = existsSync(tartletPkgs)
  ? Object.fromEntries(
    readdirSync(tartletPkgs)
      .filter((name) => existsSync(`${tartletPkgs}${name}/src/index.ts`))
      .map((name) => [`@tartlet/${name}`, `${tartletPkgs}${name}/src/index.ts`]),
  )
  : {};

/**
 * DataCalculator (live calculators) is bundled the same way, from the sibling
 * `DataCalculator/` folder: `@datacalc/core` resolves to its TypeScript source.
 * It is DOM-free apart from its view layer and fetches nothing.
 */
const datacalcEntry = here('../../../DataCalculator/src/index.ts');
const datacalcAlias: Record<string, string> = existsSync(datacalcEntry) ? { '@datacalc/core': datacalcEntry } : {};

/**
 * RTS / Observatory (live R components via WebR) is bundled from the sibling
 * `RTS/` folder through relative paths: each `@observatory/<pkg>` resolves to
 * its TypeScript source.
 */
const rtsPkgs = here('../../../RTS/packages/');
const rtsAlias: Record<string, string> = existsSync(rtsPkgs)
  ? {
    ...(existsSync(`${rtsPkgs}gcx-adapter/src/demo-source.ts`)
      ? { '@observatory/gcx-adapter/demo': `${rtsPkgs}gcx-adapter/src/demo-source.ts` }
      : {}),
    ...Object.fromEntries(
      readdirSync(rtsPkgs)
        .filter((name) => existsSync(`${rtsPkgs}${name}/src/index.ts`))
        .map((name) => [`@observatory/${name}`, `${rtsPkgs}${name}/src/index.ts`]),
    ),
  }
  : {};

/**
 * entropy-codec (ecdc WASM + pre-trained Markdown models) bundled from the
 * sibling `entropy-codec/` folder.
 */
const ecdcRoot = here('../../../entropy-codec');
const ecdcAlias: Record<string, string> = existsSync(`${ecdcRoot}/web/ecdc.wasm`)
  ? { '@ecdc': ecdcRoot }
  : {};

/**
 * password-entropy (<honest-password-input> Web Component + MDL solver) bundled
 * from the sibling `password-entropy/` folder.
 */
const passwordEntropyEntry = here('../../../password-entropy/src/embed/index.ts');
const passwordEntropyAlias: Record<string, string> = existsSync(passwordEntropyEntry)
  ? { '@cognotik/password-entropy': passwordEntropyEntry }
  : {};

/**
 * interview (Cognotik Interview interactive questionnaires, quizzes, polls, and
 * technical decision matrices) bundled from the sibling `interview/` folder.
 */
const interviewRoot = here('../../../interview');
const interviewAlias: Record<string, string> = existsSync(`${interviewRoot}/src/core/index.js`)
  ? {
      '@cognotik/interview/core': `${interviewRoot}/src/core/index.js`,
      '@cognotik/interview/styles': `${interviewRoot}/styles`,
      '@cognotik/interview': `${interviewRoot}/src/component/cognotik-interview.js`,
    }
  : {};

/**
 * Sandboxed frames have an opaque origin ("null"), so their module scripts are
 * CORS requests. Local servers allow localhost and "null"; production gets the
 * same through a CloudFront response headers policy.
 */
const cors = { origin: [/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/, 'null'] };

/**
 * The app consumes @markdown2/core from source. Core is DOM-free ESM, so no
 * separate build or workspace link is needed for this barebones milestone.
 */
const logoPath = here('../../logo.svg');

/**
 * Serve and emit the single source-of-truth root logo.svg at /logo.svg so it
 * is never duplicated inside apps/pwa/public/.
 */
const rootLogoPlugin: Plugin = {
  name: 'markdown2-root-logo',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url === '/logo.svg') {
        res.setHeader('Content-Type', 'image/svg+xml');
        res.end(readFileSync(logoPath));
        return;
      }
      next();
    });
  },
  configurePreviewServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url === '/logo.svg') {
        res.setHeader('Content-Type', 'image/svg+xml');
        res.end(readFileSync(logoPath));
        return;
      }
      next();
    });
  },
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'logo.svg', source: readFileSync(logoPath) });
  },
};

const OPTIONAL_SIBLING_RE =
  /^@(?:tartlet|datacalc|observatory|ecdc|cognotik\/password-entropy|cognotik\/interview)(?:\/|$)/;

/**
 * Fallback virtual stubs when sibling repositories (tartlet, DataCalculator,
 * RTS, entropy-codec, password-entropy, interview) are not checked out beside
 * Markdown2, allowing standalone CI builds and tests to succeed cleanly.
 */
const optionalSiblingsPlugin: Plugin = {
  name: 'markdown2-optional-siblings',
  resolveId(id) {
    if (!OPTIONAL_SIBLING_RE.test(id)) return null;
    if (id.endsWith('.css')) return `\0stub-css:${id}`;
    if (id.includes('?url')) return `\0stub-url:${id}`;
    return `\0stub-mod:${id}`;
  },
  load(id) {
    if (id.startsWith('\0stub-css:')) return '';
    if (id.startsWith('\0stub-url:')) return 'export default "";';
    if (id.startsWith('\0stub-mod:')) {
      const mod = id.slice('\0stub-mod:'.length);
      return [
        `const unavailable = () => { throw new Error(${JSON.stringify(`Optional sibling module "${mod}" is not bundled in standalone build`)}); };`,
        'export const check = unavailable;',
        'export const load = unavailable;',
        'export const mount = unavailable;',
        'export const formatValue = unavailable;',
        'export const defaultFormat = unavailable;',
        'export const defineTartletPlayer = () => {};',
        'export const defineHonestPasswordInput = () => {};',
        'export const mountREmbed = unavailable;',
        'export const parseAutoInput = unavailable;',
        'export const mountInterview = unavailable;',
        'export default {};',
      ].join('\n');
    }
    return null;
  },
};

export default defineConfig({
  plugins: [rootLogoPlugin, optionalSiblingsPlugin],
  define: process.env['VITEST']
    ? {}
    : {
        __GOOGLE_CLIENT_ID__: JSON.stringify(driveEnv.GOOGLE_CLIENT_ID),
        __GOOGLE_API_KEY__: JSON.stringify(driveEnv.GOOGLE_API_KEY),
        __GOOGLE_APP_ID__: JSON.stringify(driveEnv.GOOGLE_APP_ID),
      },
  resolve: {
    alias: {
      '@markdown2/core': here('../../packages/core/src/index.ts'),
      webr: here('./node_modules/webr/dist/webr.mjs'),
      ...tartletAlias,
      ...datacalcAlias,
      ...rtsAlias,
      ...ecdcAlias,
      ...passwordEntropyAlias,
      ...interviewAlias,
    },
  },
  optimizeDeps: {
    exclude: ['webr'],
  },
  // Markdown2 root plus the repository root, which holds tartlet/ and DataCalculator/.
  server: { fs: { allow: ['../..', '../../..'] }, cors },
  preview: { cors },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 8000,
    rollupOptions: {
      input: {
        main: here('./index.html'),
        code: here('./sandbox/code.html'),
        mermaid: here('./sandbox/mermaid.html'),
        graphviz: here('./sandbox/graphviz.html'),
        math: here('./sandbox/math.html'),
        gchart: here('./sandbox/gchart.html'),
        x3d: here('./sandbox/x3d.html'),
        map: here('./sandbox/map.html'),
        plotly: here('./sandbox/plotly.html'),
        vega: here('./sandbox/vega.html'),
        tartlet: here('./sandbox/tartlet.html'),
        datacalc: here('./sandbox/datacalc.html'),
        interview: here('./sandbox/interview.html'),
        rts: here('./sandbox/rts.html'),
        userscript: here('./sandbox/userscript.html'),
      },
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});