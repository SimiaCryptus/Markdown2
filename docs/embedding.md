# Markdown2 — Embedding & Library Integration Guide

Markdown2 ships two complementary reusable packages alongside the standalone PWA reader:

1. **`@markdown2/core`** (`packages/core/`) — Zero-dependency, DOM-free TypeScript parser, AST, decoder pipeline, byte quotas, permission policy, and Node CLI (`m2`).
2. **`@markdown2/marked` / `markdown2.js`** (`apps/lib/`) — Browser-ready embeddable library distributed as both an **ES module** (`markdown2.js`) and a **classic UMD bundle** (`markdown2.umd.js`), providing a drop-in `marked`-compatible API, a permission-aware live `mount()` view, and a `<markdown2-view>` Web Component.

> **Live Embedding Demos:** See [`apps/lib/public/embed.html`](../apps/lib/public/embed.html) (hosted at [md2.cognotik.com/lib/embed.html](https://md2.cognotik.com/lib/embed.html)) and the full 11-page showcase at [md2.cognotik.com/lib/index.html](https://md2.cognotik.com/lib/index.html).

---

## 1. Integration Modes

### 1.1 Custom Element (`<markdown2-view>`)

Drop Markdown2 directly into any HTML page with declarative permission attributes:

```html
<script type="module">
  import { defineElement } from 'https://md2.cognotik.com/lib/markdown2.js';
  defineElement(); // idempotent: safe to call multiple times
</script>

<markdown2-view
  allow-origins="self https://www.openstreetmap.org"
  allow-fetch="https://cdn.example.com"
>
  <script type="text/markdown">
    # Embedded Document

    <<<DATA type="application/json" title="Config"
    {"mode": "embedded", "safe": true}
    DATA
  </script>
</markdown2-view>
```

### 1.2 Programmatic Live View (`mount()`)

Use `mount(container, source, options)` for interactive documents with per-resource consent prompts (Unlock, Load, Remote), live tabs, and reactive updates:

```js
import { mount, defaultCss } from 'https://md2.cognotik.com/lib/markdown2.js';

// Optional default stylesheet for the Markdown2 styling tree
const sheet = new CSSStyleSheet();
sheet.replaceSync(defaultCss);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

const view = mount(document.querySelector('#doc'), source, {
  baseUrl: location.href,
  permissions: {
    allowOrigins: ['self', 'https://*.example.com'],
    allowFetch: ['https://cdn.example.com'],
    allowEmbed: ['https://www.openstreetmap.org'],
    logLevel: 'warn',
  },
  onChange: (state) => {
    console.info('Resources:', state.resources.length, 'Diagnostics:', state.diagnostics.length);
  },
});

// Later: update source or clean up all listeners & sandbox frames
await view.update(nextSource);
view.destroy();
```

### 1.3 Drop-in `marked`-Compatible API

`markdown2.js` exports the familiar `marked` surface (`marked`, `marked.parse`, `parseInline`, `Marked`, `Lexer`, `Parser`, `use`, `setOptions`, `walkTokens`, `hooks`, `defaults`, `getDefaults`):

```js
import { marked } from 'https://md2.cognotik.com/lib/markdown2.js';

// Synchronous drop-in (raw HTML is never passed through — safe for innerHTML)
el.innerHTML = marked.parse(source);

// Asynchronous full pipeline (supports gzip, granted keys, and allowed URI fetches)
el.innerHTML = await marked.parse(source, {
  async: true,
  baseUrl: location.href,
  permissions: { allowOrigins: ['self'] },
});
```

**Differences from `marked`:**

- Tokens are Markdown2 tokens (`ProseToken` and `ResourceToken`).
- `renderer`, `tokenizer`, and `extensions` are accepted for compatibility and ignored; extend rendering via `handlers` keyed by declared media type.
- Synchronous `marked.parse()` marks async-only decoders (`gzip`, `age`, `uri`) as `requires-async` placeholders.
- Rendering never grants implicit permissions; locked resources remain locked until granted.

### 1.4 Classic UMD `<script>` (No Bundler / No ESM)

```html
<script src="https://md2.cognotik.com/lib/markdown2.umd.js"></script>
<script>
  document.getElementById('out').innerHTML = window.markdown2.marked.parse('# Hello Markdown2');
</script>
```

### 1.5 Headless / Node / Bundler Core (`@markdown2/core`)

```ts
import { parseDocument, runPipeline } from '@markdown2/core';

const doc = parseDocument(source);
// Inspect AST, diagnostics, and resource metadata without any DOM dependency
```

---

## 2. Options, Attributes & `<meta>` Configuration

Permissions and runtime options can be supplied at three levels (explicit JS options take precedence over element attributes, which layer over page-level `<meta>` defaults):

| JS Option (`MountOptions` / `MarkedOptions`) | `<markdown2-view>` Attribute | `<meta name="markdown2-permissions">` Directive | Default           | Effect                                                                                              |
| :------------------------------------------- | :--------------------------- | :---------------------------------------------- | :---------------- | :-------------------------------------------------------------------------------------------------- |
| `baseUrl`                                    | `base-url`                   | _(n/a)_                                         | `undefined`       | Base URL for resolving relative `encoding="uri"` resources                                          |
| `permissions.allowOrigins`                   | `allow-origins`              | `allow-origins <rules>`                         | `[]`              | Space-separated allowed origins (supports `self`, `https://*.example.com`, `http://localhost:PORT`) |
| `permissions.allowFetch`                     | `allow-fetch`                | `allow-fetch <rules>`                           | `[]`              | Origins permitted for `encoding="uri"` fetches                                                      |
| `permissions.allowEmbed`                     | `allow-embed`                | `allow-embed <rules>`                           | `[]`              | Origins permitted for embedded frames / network handlers                                            |
| `permissions.keys`                           | _(JS only)_                  | _(n/a)_                                         | `[]`              | Pre-supplied decryption keys (`{ kind: 'passphrase' \| 'identity', value }`)                        |
| `permissions.logLevel`                       | `log-level`                  | `log-level <level>`                             | `'warn'`          | Diagnostic verbosity: `'warn'`, `'debug'`, or `'silent'`                                            |
| `handlers`                                   | _(JS only)_                  | _(n/a)_                                         | built-in handlers | Custom media-type handlers (`Record<string, Md2Handler>`)                                           |
| `consent`                                    | _(JS only)_                  | _(n/a)_                                         | `defaultConsent`  | Custom async handler for interactive Unlock / Load / Remote prompts                                 |
| `onChange`                                   | _(JS only)_                  | _(n/a)_                                         | `undefined`       | Callback receiving `ViewState` after render/unlock/load transitions                                 |
| `onDiagnostics`                              | _(JS only)_                  | _(n/a)_                                         | `undefined`       | Callback receiving parse/decode diagnostics                                                         |

Example page-level `<meta>` tag:

```html
<meta
  name="markdown2-permissions"
  content="allow-origins self https://example.com; allow-embed https://www.openstreetmap.org; log-level warn"
/>
```

---

## 3. Lifecycle, Styling & Multi-Instance Isolation

- **Multi-instance safety:** Multiple `mount()` instances and `<markdown2-view>` elements on the same page maintain independent `GrantSet`s, byte quotas, and sandbox frame hosts with zero shared mutable state.
- **Cleanup:** Always call `view.destroy()` when removing a mounted container (handled automatically by `<markdown2-view>`'s `disconnectedCallback()`).
- **Styling & theme sync:** Import `defaultCss` or `themeCss` for base styling of `md2-document`, `md2-resource`, `md2-fallback`, and `md2-tabs`. Host pages can synchronize light/dark themes via CSS custom properties (`--md2-*`) or `data-theme` attributes.
- **Tabs & frames:** `mount()` automatically wires `installTabs()` and `installFrameHost()`.

---

## 4. Security, Permissions & CSP Compatibility

- **Fail closed by default:** Embedding a document never executes scripts, never fetches external origins, and never uses keys unless explicitly whitelisted or granted by the user.
- **Actionable diagnostics:** When a resource is blocked (origin not allowed, missing `baseUrl`, plain `http:`, locked key, `requires-async`, or handler error), `[Markdown2]` logs an actionable warning stating what failed, why, and the exact option/attribute needed to permit it. Set `logLevel: 'silent'` to suppress console output.
- **Strict CSP compatible:** `markdown2.js` requires no `unsafe-eval` and no `unsafe-inline` scripts. See the `<meta http-equiv="Content-Security-Policy">` header in [`apps/lib/public/embed.html`](../apps/lib/public/embed.html) for a working strict CSP policy.

---

## 5. Bundle Layout & Asset Loading

Building `apps/lib` (`npm run build`) emits `apps/lib/dist/` (deployed to `https://md2.cognotik.com/lib/`):

| Artifact                      | Format                   | Notes                                                                                                          |
| :---------------------------- | :----------------------- | :------------------------------------------------------------------------------------------------------------- |
| `markdown2.js`                | ES Module                | Code-split; `age-encryption` and sandbox frames load lazily only when used                                     |
| `markdown2.umd.js`            | UMD (`window.markdown2`) | Single-file drop-in for classic `<script>` tags                                                                |
| `chunks/*.js`                 | Lazy ESM chunks          | Loaded relative to `markdown2.js` on demand                                                                    |
| `embed.html`, `index.html`, … | Static demo pages        | 11 interactive examples covering embedding, diagrams, math, charts, maps, 3D, calculators, music, and security |

Cross-origin ES module imports from `https://md2.cognotik.com/lib/*` are served with `Access-Control-Allow-Origin` headers via CloudFront.
