# CLI Reference (`m2` and `md2html`)

`@markdown2/core` ships two Node.js (`>= 20.11`) ESM CLI binaries built from `packages/core/src/bin/`:

- **`m2`** (`dist/bin/m2.js`) — Multi-command parser, resolver, validator, and HTML renderer for Markdown2 documents.
- **`md2html`** (`dist/bin/md2html.js`) — Dedicated Markdown (`.md`) / Markdown2 (`.md2`) to standalone HTML compiler with theme, typography, CSS, and strict diagnostic controls.

## Building & Running Locally

```bash
cd packages/core
npm run build

node dist/bin/m2.js --help
node dist/bin/md2html.js --help
```

When installed as a package (`@markdown2/core`), both `m2` and `md2html` are exposed via `package.json` `"bin"`.

---

## `m2`

### Usage

```text
m2 <command> [options] <file | ->
```

Pass `-` as the input path to read the document from `stdin`.

### Commands

| Command    | Description                                                                                                                                                               |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tree`     | Parse the document without decoding resources and print the normalised parse tree JSON to `stdout`.                                                                       |
| `resolve`  | Parse and decode resources (applying default view handlers) and print the resolved tree JSON to `stdout`.                                                                 |
| `validate` | Parse and resolve the document, print any diagnostics to `stdout` in `<file>:<line>: <code>[ [<nodeId>]]: <message>` format, and exit `1` if any diagnostics are present. |
| `render`   | Parse, resolve, and render HTML (`<md2-document>` fragment by default, or full standalone HTML5 document with `--standalone`) to `stdout` or `-o <file>`.                 |

### Options

| Flag                  | Description                                                                                                                              |
| :-------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| `-o, --output <file>` | Write `render` output to `<file>` instead of `stdout` (creates parent directories as needed; `-` writes to `stdout`).                    |
| `--standalone`        | Wrap `render` output in a full standalone HTML5 document (uses the input filename stem as fallback `<title>` when not reading from `-`). |
| `--allow-remote`      | Allow resolving `https:` URI resources using the SSRF-guarded server URI policy.                                                         |
| `--max-depth <n>`     | Maximum resource nesting depth (positive integer).                                                                                       |
| `--max-resources <n>` | Maximum total resource count (positive integer).                                                                                         |
| `--max-bytes <n>`     | Maximum total decoded byte limit (positive integer).                                                                                     |
| `-h, --help`          | Print usage help to `stdout` and exit `0`.                                                                                               |

### Exit Codes (`m2`)

| Code | Meaning                                                                            |
| :--: | :--------------------------------------------------------------------------------- |
| `0`  | Success (or `validate` found zero diagnostics)                                     |
| `1`  | `validate` reported one or more diagnostics                                        |
| `2`  | Usage error, invalid flag/argument, or file read/write error (written to `stderr`) |

### Examples (`m2`)

```bash
# Inspect the normalised parse tree from a file
m2 tree document.md2

# Validate a document from stdin in CI
cat document.md2 | m2 validate -

# Render a standalone HTML document to disk
m2 render --standalone -o dist/document.html document.md2
```

---

## `md2html`

### Usage

```text
md2html [options] <input.md | input.md2 | -> [output.html | -]
```

When no output path is provided:

- For a file input (`.md`, `.md2`, or `.markdown`), `md2html` writes alongside the input file with a `.html` extension (other extensions append `.html`).
- For `stdin` (`-`), `md2html` writes to `stdout`.

Specify the output path either positionally or via `-o, --output`, not both.

### Options

| Flag                       | Description                                                                                                           |
| :------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| `-o, --output <file \| ->` | Output HTML file path (creates parent directories as needed), or `-` for `stdout`.                                    |
| `--fragment`               | Emit only the `<md2-document>` HTML fragment instead of a full standalone HTML5 document.                             |
| `--title <text>`           | Override the HTML `<title>` element (otherwise uses the input filename stem as fallback).                             |
| `--lang <code>`            | HTML `lang` attribute (default: `en`).                                                                                |
| `--theme <mode>`           | Color theme mode: `auto` \| `light` \| `dark` (default: `auto`).                                                      |
| `--typography <preset>`    | Typography preset: `editorial` \| `technical` \| `compact` \| `academic` \| `none` (also accepts `false` for `none`). |
| `--css <file>`             | Append a custom user CSS file to the document (may be repeated).                                                      |
| `--no-doc-styles`          | Ignore embedded `rel="stylesheet"` document stylesheets.                                                              |
| `--no-scripts`             | Omit the inline interactive `<md2-tabs>` script.                                                                      |
| `--allow-remote`           | Allow resolving `https:` URI resources using the SSRF-guarded server URI policy.                                      |
| `--strict`                 | Exit with status `1` if any diagnostics are reported.                                                                 |
| `-q, --quiet`              | Suppress diagnostic warnings on `stderr`.                                                                             |
| `--max-depth <n>`          | Maximum resource nesting depth (positive integer).                                                                    |
| `--max-resources <n>`      | Maximum total resource count (positive integer).                                                                      |
| `--max-bytes <n>`          | Maximum total decoded byte limit (positive integer).                                                                  |
| `-h, --help`               | Print usage help to `stdout` and exit `0`.                                                                            |

### Stream Separation (`md2html`)

- **`stdout`**: Rendered HTML (when outputting to `-` or reading from `-` with no output file) or `--help`.
- **`stderr`**: Diagnostics (unless `-q, --quiet` is set) and usage/I/O errors.

### Exit Codes (`md2html`)

| Code | Meaning                                                           |
| :--: | :---------------------------------------------------------------- |
| `0`  | Success (including when diagnostics exist without `--strict`)     |
| `1`  | Diagnostics reported while `--strict` is enabled                  |
| `2`  | Usage error, invalid flag/argument, or input/CSS/output I/O error |

### Examples (`md2html`)

```bash
# Compile a .md2 file to sibling .html with editorial typography
md2html --typography editorial --theme auto report.md2

# Render stdin to stdout as a fragment in strict mode
cat notes.md2 | md2html --fragment --strict -

# Render with custom CSS and explicit output path
md2html --title "Architecture" --css custom.css -o out/arch.html arch.md2
```
