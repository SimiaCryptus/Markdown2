---
title: Display scripts and custom styles
---

# Display scripts and custom styles

You always have the final word on how Markdown2 looks. Alongside styles that a document offers, you can customize the reader itself with **Appearance & Styles** (color themes, unstyled mode, and your own CSS) and a local collection of **Display Scripts** (Greasemonkey-style scripts that enhance how documents render).

Everything here belongs strictly to your browser. Documents can never install, enable, or read your custom styles or display scripts.

---

## Appearance & Styles

Open **Settings → Appearance & Styles…** (or click **My styles…** in the Inspector's **Styles** tab) to configure all three visual controls in one place:

1. **Color theme**: Choose **Auto** (follows your OS light/dark preference) or pick any built-in theme. Switching themes updates the page, the toolbar, embedded frames, and every Monaco editor immediately.
2. **Document styles**: Uncheck **Enable document-provided styles**—or press `Ctrl+Shift+U` (`⌘+Shift+U` on macOS)—to strip every `rel="stylesheet"` sheet from the open document at once while keeping all prose and structure intact.
3. **My styles (CSS)**: Write your own CSS in an embedded **Monaco CSS editor** with autocomplete, syntax validation, and inline color swatches.

### How `My styles` works

Your stylesheet is placed in the `@layer m2-user` cascade layer, which takes priority over document author styles (`@layer m2-author`) and applies to every document you open.

Inside `My styles`, `:root` matches the top-level `md2-document`. You can target ordinary HTML elements (`h1`–`h6`, `p`, `blockquote`, `pre`, `table`) as well as Markdown2's styling tree:

| Selector                                  | What it matches                                                                         |
| ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `:root`, `md2-document`                   | The rendered document root (and nested Markdown documents)                              |
| `md2-section[level="2"]`                  | The section under a heading of level 1–6                                                |
| `md2-resource`                            | Any embedded resource (attributes: `type`, `essence`, `rel`, `state`, `title`, `class`) |
| `md2-view`                                | The rendered output of a resource handler                                               |
| `md2-fallback`                            | The placeholder shown for locked, unsupported, or failed resources                      |
| `md2-tabs`, `md2-tablist`, `md2-tabpanel` | Tabbed resource groups                                                                  |

### Example `My styles` recipes

```css
/* Wider reading measure and softer body line height */
:root {
  max-width: 78ch;
  line-height: 1.7;
}

/* Subtle accent bar on level-2 headings */
h2 {
  border-bottom: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  padding-bottom: 0.25rem;
}

/* Compact padding for CSV and Markdown tables */
table th,
table td {
  padding: 0.3rem 0.55rem;
}
```

### CSS safety rules

To uphold Markdown2's safety invariants, all CSS passes through the sanitizer before applying:

- `@import`, `@namespace`, `@charset`, and remote `url(https://…)` references are stripped—styles never trigger network requests.
- Reader trust controls (`Unlock…`, `Load…`) live in closed Shadow DOM outside the styled surface, and `locked` / `failed` resource placeholders cannot be hidden.

---

## Local Display Modification Scripts

Display scripts let you build a personal, Greasemonkey-style collection of JavaScript enhancements—such as an automatic Table of Contents, reading-time badges, GitHub-style callouts, or domain-specific formatting—that run locally on documents matching your rules.

Open **Settings → Display Scripts…** (or click **Manage scripts…** in the Inspector's **Scripts** tab) to open the **Display Scripts Manager**:

- **Two-pane workspace**: Manage your installed collection and starter recipes on the left, and edit script source on the right in a **Monaco JavaScript editor** with syntax checking and autocomplete for the `M2` API.
- **Execution order**: Use **↑** and **↓** to control the order in which scripts run.
- **Global kill switch**: Click **Disable all**—or press `Ctrl+Shift+Y` (`⌘+Shift+Y` on macOS)—to turn off all display scripts immediately without deleting them.
- **Import & Export**: Import `.m2script.js`, `.user.js`, or JSON collection bundles (also supported via drag-and-drop onto the app). **Imported scripts always start disabled** so you can inspect their `@match` scope and `@grant` permissions before enabling them. Export your collection anytime with **Export bundle**.
- **Starter recipes**: Install built-in templates (_Auto Table of Contents_, _Reading Time Badge_, _GitHub-Style Callouts_) with one click, then customize them to taste.

### Metadata header (`==Markdown2Script==`)

Every script begins with a Greasemonkey-style metadata block (`==Markdown2Script==` or `==UserScript==`). The Display Scripts Manager parses and displays live badges for your directives as you type.

| Directive             | Description                                                                 | Examples                                                                 |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `@name`               | Display name in the manager and Inspector                                   | `@name Auto Table of Contents`                                           |
| `@namespace`          | Namespace for grouping and `M2.storage` keys                                | `@namespace local.markdown2`                                             |
| `@version`            | Version label                                                               | `@version 1.0.0`                                                         |
| `@description`        | Short summary shown in the script list                                      | `@description Adds a reading-time badge`                                 |
| `@author`             | Optional author name                                                        | `@author Jane`                                                           |
| `@match` / `@include` | Glob pattern(s) deciding which documents run the script (defaults to `*`)   | `*`, `https://docs.example.com/*`, `local:*.md`, `meta:category=runbook` |
| `@exclude`            | Glob pattern(s) that opt documents out                                      | `local:help/*`, `https://docs.example.com/private/*`                     |
| `@require-type`       | Only run when the document has a decoded resource of this MIME type         | `text/csv`, `text/vnd.mermaid`                                           |
| `@run-at`             | Pipeline stage (`post-render` default, `pre-style`, `on-resource`)          | `@run-at post-render`                                                    |
| `@grant`              | Requested capabilities (defaults to `none`; unknown grants block execution) | `none`, `M2.addStyle`, `M2.storage`, `M2.domLive`                        |

### Two-tier security model

Display scripts are isolated from Markdown2's security-sensitive state (in-memory `age` keys, trusted-origin policies, and trust chrome):

#### Tier 1 — Sandboxed transform scripts (default)

Any script without `@grant M2.domLive` runs inside an isolated **`sandbox="allow-scripts"` iframe** with an opaque origin:

- **Zero ambient authority**: No access to `localStorage`, IndexedDB, in-memory keys, parent `window`, or network (`connect-src 'none'`).
- **Tamper-proof resources**: Before your script sees the DOM, every embedded handler `iframe.m2-frame` and every `locked` or `failed` `md2-resource` is replaced with an opaque `<m2-slot>` placeholder and restored intact afterwards.
- **Sanitized output**: Returned HTML is passed through an allowlist sanitizer (stripping `<script>`, inline `on*` handlers, `javascript:` URLs, and frames). Styles passed to `M2.addStyle(css)` are sanitized and merged into `@layer m2-user`.
- **Bounded execution**: A 500 ms timeout automatically terminates and respawns the sandbox if a script hangs.

#### Tier 2 — Live interactive DOM scripts (`@grant M2.domLive`, opt-in)

For interactive widgets that attach live event listeners inside `#preview`:

- Declare `// @grant M2.domLive` in the header.
- When you first enable the script, Markdown2 asks for explicit approval before granting live DOM access.
- Export a default function (`export default function (root, M2) { … }`) and register teardown hooks with `M2.onCleanup(fn)` so listeners and timers are cleaned up before every re-render.
- Add `// @grant M2.storage` to read/write per-script data in IndexedDB via `await M2.storage.get(key)` and `await M2.storage.set(key, value)`.

### Example: Tier 1 sandboxed script

```javascript
// ==Markdown2Script==
// @name         Reading Time Badge
// @namespace    local.markdown2
// @version      1.0.0
// @description  Displays estimated reading time and word count under the first heading
// @match        *
// @grant        M2.addStyle
// ==/Markdown2Script==

function run(doc, M2) {
  const root = doc.querySelector('md2-document');
  if (!root) return;
  const words = (root.textContent || '').trim().split(/\s+/).filter(Boolean).length;
  if (words < 20) return;
  const mins = Math.max(1, Math.round(words / 220));
  M2.addStyle(`
    .m2-us-readtime {
      display: inline-block;
      margin: 0 0 0.75rem;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.78em;
      opacity: 0.78;
      border: 1px solid currentColor;
    }
  `);
  const badge = doc.createElement('div');
  badge.className = 'm2-us-readtime';
  badge.textContent = `${mins} min read · ${words.toLocaleString()} words`;
  const h1 = root.querySelector('h1');
  if (h1 && h1.parentNode) h1.parentNode.insertBefore(badge, h1.nextSibling);
  else root.prepend(badge);
}
```

### Example: Tier 2 interactive script (`@grant M2.domLive`)

```javascript
// ==Markdown2Script==
// @name         Heading Anchor Copy
// @namespace    local.markdown2
// @version      1.0.0
// @description  Clicking any h2 copies its heading text to the clipboard
// @match        *
// @grant        M2.domLive
// ==/Markdown2Script==

export default function (root, M2) {
  const onClick = (e) => {
    const h2 = e.target instanceof Element ? e.target.closest('h2') : null;
    if (h2 && h2.textContent) navigator.clipboard?.writeText(h2.textContent.trim());
  };
  root.addEventListener('click', onClick);
  M2.onCleanup(() => root.removeEventListener('click', onClick));
}
```

### Troubleshooting

- **Script errors never break reading**: If a script throws or times out, the document still renders and the error appears in both the **Diagnostics** tab and the **Scripts** tab alongside execution timing.
- **Quick recovery**: Press `Ctrl+Shift+Y` (`⌘+Shift+Y`) to disable all display scripts, or `Ctrl+Shift+U` (`⌘+Shift+U`) to turn off document styles.

---

## Related

- [Document styles](styles.md): how documents offer their own CSS themes, choices, and switches.
- [Using the app](guide.md): layouts, Inspector tabs, drafts, and saving.
- [Locks, keys and remote resources](trust.md): how Markdown2 isolates untrusted content.
- [Back to the welcome page](index.md): overview of every Markdown2 feature.
