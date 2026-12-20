# Markdown2 — File Format Specification

This document summarizes and indexes the **Markdown2 Working Draft 0.2** file format. It serves as the canonical format reference alongside the full specification ([`../idea.md`](../idea.md)), the styling companion spec ([`../style.md`](../style.md)), and the compact authoring cheat sheet ([`../MARKDOWN2.md`](../MARKDOWN2.md)).

---

## 1. Format Identity

| Property                  | Value                                                                    |
| :------------------------ | :----------------------------------------------------------------------- |
| **Format Name**           | Markdown2                                                                |
| **Specification Version** | Working Draft `0.2`                                                      |
| **File Extensions**       | `.md`, `.md2`, `.markdown`                                               |
| **Media Type**            | `text/markdown` (optional parameter: `text/markdown; variant=Markdown2`) |
| **Character Encoding**    | UTF-8 (CRLF and LF line endings parse equivalently)                      |
| **Base Dialect**          | CommonMark 0.31.2 + GFM tables and strikethrough (`~~strike~~`)          |

Every valid CommonMark document is a valid Markdown2 document.

---

## 2. Grammar & Syntax

### 2.1 Resource Block Grammar (EBNF)

```ebnf
resource_block   = [ compat_open ] opener payload closer [ compat_close ] ;

compat_open      = "<!--" eol ;
compat_close     = "-->" eol ;

opener           = prefix "<<<" token *( hws attribute ) *hws eol ;
token            = ( ALPHA | "_" ) *( ALPHA | DIGIT | "_" | "." | "-" ) ;
attribute        = attr_name "=" ( dq_value | sq_value ) ;
attr_name        = ALPHA *( ALPHA | DIGIT | "_" | "-" ) ;
dq_value         = '"' *( CHAR - '"' - CR - LF ) '"' ;
sq_value         = "'" *( CHAR - "'" - CR - LF ) "'" ;

payload          = *( prefix line_bytes eol ) ;
closer           = prefix token *hws ( eol | EOF ) ;

hws              = SP | HTAB ;
eol              = LF | CRLF ;
```

Key syntactic rules:

- **Block start:** `<<<TOKEN` must start at column 0 or at the exact content position inside a list item or block quote (`prefix`). It may interrupt a paragraph.
- **Closer matching:** Exact, case-sensitive match of `TOKEN` after stripping `prefix`, optionally followed by horizontal whitespace (`SP`/`HTAB`). Leading extra whitespace prevents a match.
- **Nested resources:** Must use distinct `TOKEN` values; the outer block ends at the first exact match of its own token.
- **Container continuation:** Inside block quotes or list items, every line of the opener, payload, and closer must carry the container prefix. There is no lazy continuation; a line missing the prefix ends the container and marks the resource `failed` (`unterminated-resource`).
- **Code & HTML blocks:** Resource syntax inside fenced code blocks, indented code blocks, and HTML blocks is plain text (except the dedicated `<!--` / `-->` compatibility wrapper).

### 2.2 Frontmatter Shorthand

A line containing exactly `---` at byte offset `0` of any `text/markdown` document (root or nested) opens a YAML frontmatter block, closed by the next line equal to `---` or `...`.

Frontmatter desugars identically to:

```text
<<<META type="application/yaml" rel="metadata"
...
META
```

- `---` anywhere after byte offset 0 is a standard Markdown thematic break.
- Unterminated frontmatter emits a `failed` metadata node with error `unterminated-frontmatter`.
- YAML is parsed strictly with a safe schema (arbitrary object tags such as `!!python/object` are never instantiated).

### 2.3 Compatibility Wrapper & Fence Aliases

- **HTML comment wrapper:** Surrounding a resource block with `<!--` on the line immediately before the opener and `-->` on the line immediately after the closer hides binary/encrypted payloads in legacy Markdown renderers while Markdown2 strips the wrapper and parses the resource normally.
- **Fence aliases:** Standard fenced code blocks with recognized info strings (`mermaid`, `dot`/`graphviz`, `wavedrom`, `math`, `x3d`, `json`, `csv`/`tsv`, `plotly`, `vega-lite`/`vegalite`, `geojson`, `tartlet`, `datacalc`, `rts`/`observatory`/`r-live`, and programming languages) remain code fences in the AST but can be rendered directly by capable readers while degrading to code blocks elsewhere.

---

## 3. Semantics & Validation Rules

### 3.1 Core Attributes

Attribute names are case-insensitive; duplicate attribute names on the same opener are an error.

| Attribute  | Required | Default  | Semantics                                                                                                                                                                         |
| :--------- | :------- | :------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`     | **Yes**  | _(none)_ | Authoritative media type of the fully decoded bytes. Missing `type` produces a `failed` node (`missing-type`).                                                                    |
| `encoding` | No       | `utf-8`  | Space-separated decoder stack in **decoding order** (left to right). Example: `encoding="base64 age gzip"` (produced by gzip → age → base64). `uri` must appear first if present. |
| `rel`      | No       | `inline` | Relationship to parent: `inline`, `metadata`, `attachment`, `alternate`, `describedby`, `stylesheet`. Unknown values are preserved and treated as `inline`.                       |
| `title`    | No       | _(none)_ | Untrusted human-readable label displayed in locked, failed, and fallback stubs. Never affects decoding or handler dispatch.                                                       |
| `filename` | No       | _(none)_ | Untrusted suggested filename for saving. Active extensions are sanitized.                                                                                                         |

### 3.2 Extension Attributes

Core attribute names contain no hyphen (`-`). Extensions use vendor-namespaced names (never `x-`):

- **Styling & tabs:** `md2-class`, `md2-group`, `md2-default` (`on` | `off`), `md2-tabs` (`<group>` or `true`).
- **Handler options:** `basemap` (`liberty` | `bright` | `positron` for GeoJSON maps), `layout` (`dot`, `neato`, `fdp`, `sfdp`, `circo`, `twopi`, `osage`, `patchwork` for Graphviz), `tartlet-seed` (Tartlet music sketches).

Unknown attributes are preserved in the AST and ignored by consumers that do not recognize them.

### 3.3 Standard Diagnostic Codes

| Code                       | Meaning                                                                                                  |
| :------------------------- | :------------------------------------------------------------------------------------------------------- |
| `unterminated-resource`    | EOF or enclosing container ended before matching `TOKEN`                                                 |
| `unterminated-frontmatter` | Opening `---` at offset 0 was never closed by `---` or `...`                                             |
| `missing-type`             | Resource opener omitted the required `type` attribute                                                    |
| `limit-exceeded`           | Resource exceeded byte quota, nesting depth, or resource count cap                                       |
| `handler-error`            | Handler received decoded bytes but rejected them as invalid (e.g., bad UTF-8, forbidden Vega-Lite `url`) |

Near-miss media types (`image/jpg`, `text/json`, `image/svg`) emit an informational "did you mean?" hint and are never silently coerced.

---

## 4. Versioning & Compatibility

- **Backward compatibility:** Standard CommonMark and GFM prose, lists, tables, and code fences render unchanged. Binary and encrypted blocks wrapped in `<!-- ... -->` stay hidden in legacy viewers.
- **Forward compatibility:** Unknown `rel` tokens degrade to `inline`; unknown attributes are preserved; unknown media types render as informative fallback stubs with metadata and raw download rather than being dropped.
- **Provisional media types:** Non-IANA media types used by reference handlers (e.g., `text/vnd.mermaid`, `text/vnd.graphviz`, `text/vnd.wavedrom`, `application/x-tex`, `application/vnd.plotly.v1+json`, `application/vnd.vegalite.v5+json`, `text/vnd.datacalc`, `text/vnd.tartlet`, `text/vnd.rts`) are documented in [`../MARKDOWN2.md`](../MARKDOWN2.md) §8.

---

## 5. Security & Limits

- **No content sniffing:** Declared `type` always supersedes server `Content-Type` headers, file extensions, and byte signatures.
- **No raw HTML passthrough:** Inline HTML in prose is escaped or suppressed; HTML embeds must be explicit resources.
- **No implicit network or key use:** `encoding="uri"` and network-dependent handlers stay locked until explicitly granted. Standard Markdown `![alt](url)` image links are not fetched automatically.
- **Mandatory bounds:** Decoded byte quotas, nesting depth limits, resource counts, and per-handler caps (e.g., 10,000 × 256 CSV cells) are enforced incrementally.
- **Safe exports:** Downloading a resource never assigns executable extensions (`.html`, `.svg`, `.js`, `.exe`, `.bat`) without explicit confirmation.

---

## 6. Complete Annotated Examples

### 6.1 Minimal Valid Document

```markdown
# Status Update

<<<METRICS type="application/json" title="Build metrics"
{"tests": 142, "passed": 142, "durationMs": 410}
METRICS
```

### 6.2 Full-Featured Multi-Resource Document

```markdown
---
title: Quarterly Operations Report
author: Engineering
---

<!--
<<<STYLE type="text/css" rel="stylesheet" md2-group="View" title="Compact" md2-default="off"
md2-document { --md2-line-height: 1.35; }
STYLE
-->

# Quarterly Operations Report

## Architecture

<<<FLOW type="text/vnd.mermaid" title="Request pipeline"
flowchart LR
Client --> Gateway --> Worker
FLOW
<<<FLOW_ALT type="text/plain" rel="describedby"
Flowchart showing Client sending requests through Gateway to Worker.
FLOW_ALT

## Regional Metrics (Linked CSV)

<<<REGIONS type="text/csv" encoding="uri" title="Q4 regional breakdown"
data/q4-regions.csv
REGIONS

## Interactive Estimator

<<<EST type="text/vnd.datacalc" title="Capacity estimator"
input requestsPerSec: number = 250 { min: 10, max: 10000 }
input costPerMillion: number = 1.25
monthlyCost = (requestsPerSec * 2592000 / 1000000) * costPerMillion
EST

## Confidential Appendix

<!--
<<<APPENDIX type="text/markdown" encoding="base64 age" title="Finance appendix (encrypted)"
YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IHNjcnlwdCAuLi4K
APPENDIX
-->
```

Validate any Markdown2 file from the command line with:

```sh
m2 validate report.md
```
