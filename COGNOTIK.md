# Markdown2

**Markdown that can carry anything, without breaking anything.**

Markdown2 is ordinary Markdown plus one general idea: a document can hold **resources**—self-contained pieces of content that declare what they are, how to unpack them, and how they relate to the document, and that can nest inside one another. With that single addition, one plain-text `.md` file can carry interactive charts, diagrams, sortable data tables, maps, 3D scenes, calculators, music sketches, images, attachments, and encrypted sections—while still reading cleanly in any ordinary Markdown editor.

[Launch Markdown2 ↗](https://md2.cognotik.com/) · [Watch Demo Series ↗](https://tools.cognotik.com/tools/Markdown2/demo/series/) · [Source on GitHub ↗](https://github.com/SimiaCryptus/Markdown2)

---

## Why Markdown2?

Markdown succeeded because it is plain text: you can write it in any editor, email it, version-control it, and read it decades later even without specialized software. Real documents, however, are rarely just prose. They need diagrams, live data tables, interactive charts, screenshots, attached spreadsheets, or confidential appendices. Traditional Markdown leaves every tool to invent its own incompatible dialect, and external image or data links break the moment a file moves.

Instead of adding a dozen bespoke syntaxes, Markdown2 adds **one primitive** and lets every capability fall out of three orthogonal concepts:

| Question                        | Attribute  | Examples                                                                                                             |
| :------------------------------ | :--------- | :------------------------------------------------------------------------------------------------------------------- |
| **What is this?**               | `type`     | An SVG diagram, a CSV table, a Plotly chart, a nested Markdown document                                              |
| **How do I obtain the bytes?**  | `encoding` | Plain UTF-8, `base64`, `gzip` compression, `age` encryption, or a `uri` link                                         |
| **What is it to the document?** | `rel`      | Shown `inline`, document `metadata`, downloadable `attachment`, `alternate`, `describedby` alt-text, or `stylesheet` |

Because a resource can itself be a `text/markdown` document, nesting works automatically with no special rules. A confidential appendix can be an encrypted Markdown document containing its own charts, tables, and further locked sections.

### Safety and Honesty by Design

- **No silent content guessing:** A resource is always handled strictly according to its declared media type.
- **Nothing is silently dropped:** Unsupported, locked, or damaged resources render as informative placeholders showing their title, type, size, and status—never breaking the rest of the document.
- **Opening a document grants nothing:** Reading a file never fetches from the internet, accesses local files, or applies decryption keys automatically. Every capability requires explicit per-resource consent.
- **Fail-closed parsing:** A malformed or truncated block stays closed as a failed placeholder; its raw bytes never spill into surrounding prose.
- **Backwards compatible:** Ordinary CommonMark and GFM documents are valid Markdown2, and bulky binary or encrypted blocks can be wrapped in `<!-- … -->` comments so older Markdown previews hide them cleanly.

---

## Exploring the Reader App

The Markdown2 web app is an installable, offline-capable reader and editor designed for both casual reading and authoring rich technical documents.

### Writing, Splitting, and Reading

- **Three layouts:** Switch seamlessly between **Write** (`Ctrl+1`), **Split** (`Ctrl+2`—live side-by-side editing), and **Read** (`Ctrl+3`—distraction-free page view).
- **Local files & URLs:** Open `.md` files with `Ctrl+O` or drag-and-drop, save with `Ctrl+S`, or load documents from a URL (`?url=`). Local drafts autosave automatically in your browser.
- **Built-in interactive guides:** Open the **About** menu to browse live, editable help documents covering every feature—from tables and diagrams to encryption, calculators, and custom styles.

### Rich Interactive Content Out of the Box

Every visual renderer runs inside an isolated sandbox with no access to your private data or the rest of the page:

- **Live Data Tables:** CSV, TSV, and ordinary Markdown tables gain interactive sorting, filtering, column hiding, and resizing.
- **Diagrams & Math:** Mermaid flowcharts, Graphviz graphs, WaveDrom timing diagrams, and typeset TeX/MathML mathematics.
- **Charts, Maps & 3D:** Interactive Plotly, Vega-Lite, and Google Charts; GeoJSON maps via MapLibre; and interactive X3D/VRML 3D scenes.
- **Live Embedded Tools:** Interactive **DataCalculator** workbooks, **Tartlet** playable music sketches, **WebR / Observatory** statistical components, and syntax-highlighted **Monaco** code views.
- **Document Styling & Tabs:** Authors can bundle scoped CSS themes, summary toggles, and tabbed layouts (`md2-tabs`). Readers always have the final word—toggle all document styles off with `Ctrl+Shift+U` or apply personal CSS via **My styles**.
- **Inspector, Review Notes & Display Scripts:** Press `Ctrl+.` to inspect diagnostics, resource states, document styles, local review annotations, and user-installed display scripts.

### Staying in Control of Keys and Network

- **Unlock…** opens an encrypted section with a passphrase or `age` identity. Keys live strictly in memory for the current tab and can be cleared instantly with **Forget keys**.
- **Load…** fetches a linked external resource once, only when you ask.
- **Remote…** manages your trusted origin allow-list for maps, embedded pages, and remote components. Until permitted, network-dependent resources show useful offline fallbacks (such as a feature list for a map or a data table for a chart).

---

## Who Is It For?

- **Technical writers & engineers:** Author runbooks, architecture docs, and postmortems with inline diagrams, timing charts, and sortable tables in a single version-controlled file.
- **Researchers & analysts:** Share self-contained reports whose charts and tables carry their underlying data so readers can sort, filter, and explore directly.
- **Teams handling sensitive material:** Distribute one file where an executive summary is open to everyone, while financial or legal appendices are encrypted to specific keys.
- **Educators & students:** Combine prose, typeset equations, interactive calculators, diagrams, and 3D models without heavy authoring software.
- **AI-assisted workflows:** Give language models a clean, checkable format for generating rich multi-modal documents that degrade gracefully everywhere.

---

## Privacy & Offline Capability

Markdown2 runs **100% locally in your browser** as an installable Progressive Web App (PWA).

- Your documents, drafts, and encryption keys are never uploaded to any server.
- Decryption keys stay in memory only and never touch browser storage.
- Once loaded, the reader works fully offline for authoring, reading, diagrams, math, tables, calculators, local charts, and encrypted documents. Network access occurs only when you explicitly grant permission for a remote resource or external origin.

---

## Links

- **Launch App:** [md2.cognotik.com](https://md2.cognotik.com/)
- **Interactive Library & Embed Demos:** [md2.cognotik.com/lib/](https://md2.cognotik.com/lib/index.html)
- **Narrated Demo Series:** [tools.cognotik.com/tools/Markdown2/demo/series/](https://tools.cognotik.com/tools/Markdown2/demo/series/)
- **Cognotik Tools Portal:** [tools.cognotik.com](https://tools.cognotik.com)
- **Source Code & Issues:** [github.com/SimiaCryptus/Markdown2](https://github.com/SimiaCryptus/Markdown2)
