# Markdown2

[![CI](https://github.com/SimiaCryptus/Markdown2/actions/workflows/ci.yml/badge.svg)](https://github.com/SimiaCryptus/Markdown2/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Live App](https://img.shields.io/badge/App-md2.cognotik.com-indigo.svg)](https://md2.cognotik.com/)

**Markdown2** (Working Draft 0.2) extends CommonMark + GFM tables/strikethrough with a single primitive: opaque, typed, encoded resources (`<<<TOKEN ... TOKEN`) that compose and nest cleanly under strict fail-closed and zero-implicit-authority invariants. This repository contains the specification, a DOM-free TypeScript reference core and CLI (`@markdown2/core`), an embeddable browser library (`apps/lib`), and an offline-capable PWA reader/editor (`apps/pwa`).

> Looking for a non-technical overview and feature tour? See [`COGNOTIK.md`](COGNOTIK.md) or try the live app at [md2.cognotik.com](https://md2.cognotik.com/).

---

## Architecture

| Package / App           | Path                               | Responsibility                                                                                                                                                                                                                                                         |
| :---------------------- | :--------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`@markdown2/core`**   | [`packages/core/`](packages/core/) | Zero-dependency, DOM-free TypeScript parser, AST, decoder pipeline, byte quotas, permission policy, styling cascade, conformance fixtures, and `m2` CLI (`m2 validate`, `m2 inspect`, `m2 render`).                                                                    |
| **`@markdown2/pwa`**    | [`apps/pwa/`](apps/pwa/)           | Offline-capable Vite PWA reader & Monaco-based editor with sandboxed iframe renderers (Mermaid, Graphviz, MathJax, Plotly, Vega-Lite, MapLibre, X_ITE, WaveDrom, DataCalculator, Tartlet, WebR), `age` encryption, inspector, review annotations, and display scripts. |
| **`@markdown2/marked`** | [`apps/lib/`](apps/lib/)           | Embeddable browser library (`markdown2.js` ESM + `markdown2.umd.js` UMD) offering a `marked`-compatible API (`marked.parse`), live permission-aware `mount()`, and `<markdown2-view>` Web Component, plus 11 interactive showcase/embed pages.                         |
| **E2E Demo Suite**      | [`e2e/`](e2e/)                     | Playwright narrated demo series (`@cognotik/e2e-demo-kit`) and HyperFrames trailer pipeline in `demo/main-video/`.                                                                                                                                                     |

---

## Quickstart

Requires **Node.js ≥ 20.11** (Node 22 LTS recommended).

```sh
# 1. Core library & CLI (format, lint, typecheck, tests with ≥80% coverage, build)
cd packages/core
npm ci
npm run check

# 2. PWA reader & editor
cd ../../apps/pwa
npm ci
npm run dev        # http://localhost:5173
npm test           # Vitest unit tests
npm run build      # Typecheck + production Vite build

# 3. Embeddable browser library & showcase demos
cd ../lib
npm ci
npm run build      # Produces dist/markdown2.js, dist/markdown2.umd.js, and demo pages
npm run preview    # http://localhost:4174
```

---

## Library & CLI Usage

### CLI (`@markdown2/core`)

```sh
npx m2 validate document.md
```

### Browser Library (`apps/lib`)

```js
import { marked, mount, defaultCss } from 'https://md2.cognotik.com/lib/markdown2.js';

// Synchronous drop-in (safe escaped HTML, no raw HTML passthrough)
container.innerHTML = marked.parse(source);

// Full async pipeline (gzip, granted keys/fetches)
container.innerHTML = await marked.parse(source, { async: true });

// Interactive live view with permission consent controls
const view = mount(container, source, {
  baseUrl: location.href,
  permissions: {
    allowOrigins: ['self'],
    logLevel: 'warn',
  },
});
```

---

## Documentation

| Document                                 | Audience & Scope                                                                                                   |
| :--------------------------------------- | :----------------------------------------------------------------------------------------------------------------- |
| [`docs/model.md`](docs/model.md)         | Formal document model, decode pipeline, state machine, capability/permission invariants, and quotas                |
| [`docs/format.md`](docs/format.md)       | Markdown2 file format specification (grammar, frontmatter, encodings, validation, annotated examples)              |
| [`docs/embedding.md`](docs/embedding.md) | Embedding guide (`@markdown2/core`, `apps/lib` ESM/UMD, `<markdown2-view>`, `marked` API, permissions, live demos) |
| [`docs/drive.md`](docs/drive.md)         | Google Drive integration architecture and Google Cloud app setup guide                                             |
| [`MARKDOWN2.md`](MARKDOWN2.md)           | Compact authoring & syntax reference for humans and AI agents                                                      |
| [`idea.md`](idea.md)                     | Full Markdown2 Working Draft 0.2 specification                                                                     |
| [`style.md`](style.md)                   | Companion specification for scoped document CSS styling                                                            |
| [`COGNOTIK.md`](COGNOTIK.md)             | End-user portal guide (non-developer overview)                                                                     |
| [`CONTRIBUTING.md`](CONTRIBUTING.md)     | Contribution guidelines, spec process, and local checks                                                            |

---

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
