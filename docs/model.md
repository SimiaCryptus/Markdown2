# Markdown2 — Document, Resource & Sandboxing Model

This document specifies the abstract domain model, execution pipeline, state transitions, capability invariants, and resource limits of **Markdown2** (Working Draft 0.2), independent of any specific programming language, UI chrome, or renderer implementation.

For syntax and grammar details, see [`format.md`](./format.md) and [`../MARKDOWN2.md`](../MARKDOWN2.md). For host integration APIs, see [`embedding.md`](./embedding.md).

---

## 1. Domain Model & Core Entities

Markdown2 models a document as a recursive tree composed of **Markdown prose** (CommonMark 0.31.2 + GFM tables and strikethrough) and one general primitive: an **opaque, typed, encoded Resource**.

### 1.1 Abstract Entities

```text
Document   := Resource(type = "text/markdown", encoding = ["utf-8"], rel = "inline", payload = UTF-8 bytes)
BlockNode  := ProseBlock | ResourceNode
ResourceNode := {
  rel:        RelationToken          // default "inline"
  resource:   Resource
  span:       SourceSpan             // line/byte offsets for diagnostics
}
Resource := {
  type:       MediaType              // authoritative MIME essence + parameters
  encoding:   DecoderName[]          // ordered left-to-right decoding stack; default ["utf-8"]
  payload:    OpaqueBytes            // exact bytes between opener and closer
  attributes: Map<LowercaseName, string>
}
```

### 1.2 Orthogonality of Axes

Every resource separates three independent concerns:

1. **Content Type (`type`)** — _What the fully decoded bytes are._ Authoritative; no content sniffing or extension-based overrides are permitted.
2. **Encoding Stack (`encoding`)** — _How to obtain the typed bytes from the raw payload._ A left-to-right sequence of pure or capability-gated byte transforms (e.g., `base64` → `age` → `gzip`).
3. **Relationship (`rel`)** — _What the resource is to its enclosing parent._ Controls structural role (`inline`, `metadata`, `attachment`, `alternate`, `describedby`, `stylesheet`) without altering decoding or media-type dispatch.

Because a root document is itself a `text/markdown` resource, any nested resource with `type="text/markdown"` is evaluated by the exact same model. Composition and nesting require zero additional syntactic or semantic rules.

---

## 2. Parse Commitment & Fail-Closed Semantics

Resource parsing follows a **strict commitment invariant**:

- Once a block opener matches `<<<TOKEN` followed by space, tab, or end-of-line at a valid block start (column 0 or container content position), the parser **commits** to scanning for the matching closer `TOKEN`.
- While scanning, payload lines are treated as completely opaque bytes: no Markdown constructs, code fences, or inner `<<<` markers are interpreted.
- If the opener attributes are malformed, `type` is missing, EOF is reached without a closer, or an enclosing container (`>` quote or list item) terminates early, the parser **never backtracks** into Markdown prose. It emits a `failed` resource node containing the opaque payload and records a structured diagnostic.

This invariant guarantees that a single typo or truncated transfer can never spill ciphertext, binary blobs, or sensitive data into rendered prose.

---

## 3. Decode & Render Pipeline

Every resource traverses a deterministic, quota-bounded pipeline:

```mermaid
flowchart LR
  P["Raw Payload<br/>(opaque bytes)"] --> D0["Decoder 0<br/>(e.g. uri / base64)"]
  D0 --> D1["Decoder 1<br/>(e.g. age)"]
  D1 --> Dk["Decoder k<br/>(e.g. gzip)"]
  Dk --> B["Typed Bytes<br/>(bounded by ByteQuota)"]
  B --> H{"Handler Lookup<br/>by declared type"}
  H -- "Registered handler" --> S["Isolated Sandbox View"]
  H -- "No handler" --> U["Unsupported Stub<br/>(metadata + Save)"]
  D0 -. "Needs key / network<br/>without grant" .-> L["Locked Stub<br/>(Unlock / Load prompt)"]
  D1 -. "Corrupt / quota /<br/>malformed" .-> F["Failed Stub<br/>(structured diagnostic)"]
```

### 3.1 Resource State Machine

```mermaid
stateDiagram-v2
  [*] --> Parsed: Opener + closer matched
  [*] --> Failed: Malformed opener / missing type / unterminated
  Parsed --> Decoding: Begin decoder stack
  Decoding --> Locked: Capability required (key or network) not granted
  Locked --> Decoding: User or host grants capability for this resource
  Decoding --> Failed: Invalid encoding / corrupt bytes / quota exceeded
  Decoding --> Decoded: All decoders succeeded within quota
  Decoded --> Rendered: Exact type handler succeeded in sandbox
  Decoded --> Unsupported: No handler for declared type
  Decoded --> Failed: Handler rejected bytes (handler-error)
```

### 3.2 Structural Resolution (`rel`)

After decoding/dispatch:

- `inline` (default): rendered in document flow.
- `metadata`: consumed by the document metadata model (YAML frontmatter `---` desugars identically to `type="application/yaml" rel="metadata"`). Never displayed inline.
- `attachment`: presented as a saveable artifact; never executed or rendered inline.
- `alternate`: paired with the immediately preceding sibling resource; at most one sibling in an alternate chain is rendered (falling forward when an earlier sibling is unsupported).
- `describedby`: attached as accessible text description / alt-text to the immediately preceding sibling resource.
- `stylesheet`: scoped document CSS participating in the styling cascade (Section 6).

---

## 4. Capability, Trust & Sandboxing Model

Markdown2 enforces **zero implicit authority**:

1. **Opening grants nothing:** Parsing and rendering a document never initiates network requests, reads local files, or applies cryptographic keys unless a grant is explicitly supplied for that resource or origin.
2. **Per-resource grants without propagation:** Unlocking or fetching a parent resource (e.g., an encrypted `text/markdown` appendix) does **not** automatically unlock or fetch child resources nested inside it. Every nested capability gate is evaluated independently.
3. **Origin & transport constraints:**
   - Remote URIs and embedded frames require `https:` (or explicitly whitelisted origins such as `self` / `localhost` in host policy).
   - Embedded credentials in URIs (`user:pass@host`) are rejected.
   - Cross-origin fetches omit ambient cookies (`credentials: omit`).
4. **AEAD decryption invariant:** Encrypted encodings (such as `age`) must provide authenticated encryption. Supplying a wrong key leaves the resource in the **`locked`** state (allowing retry) rather than corrupting it into `failed` or leaking partial plaintext.
5. **Handler isolation:**
   - Every rich handler executes in an isolated sandbox (opaque-origin iframe or inert image surface) with no DOM access to the host application, sibling resources, or ambient key store.
   - SVG (`image/svg+xml`) and typeset math are rendered as inert images; embedded scripts never execute.
   - Raw HTML in Markdown prose is never passed through unsanitized.
   - Saving a resource to disk never silently assigns an executable or active web extension (`.html`, `.svg`, `.js`, `.exe`, `.bat`) derived from untrusted `type` or `filename` attributes.

---

## 5. Complexity, Determinism & Resource Quotas

### 5.1 Complexity Bounds

- **Parsing:** Single-pass linear time $O(N)$ in input byte length $N$. Because resource scanning never backtracks and checks closers by exact line equality after container-prefix stripping, worst-case parse time remains linear even on adversarial nesting or unterminated blocks.
- **Decoding:** Linear in decoded byte volume, strictly capped by incremental quotas.
- **Determinism:** Given identical input bytes, decoder registry, handler set, and capability grants, parsing and decoding produce a deterministic AST, resource state map, and diagnostic list.

### 5.2 Mandatory Incremental Quotas

To prevent decompression bombs, deeply nested recursion, and memory exhaustion, every implementation must enforce quotas **incrementally** during decoding and traversal:

| Limit                               | Scope                                                                   | Violation Behavior                                                                                     |
| :---------------------------------- | :---------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| **Max decoded bytes** (`ByteQuota`) | Cumulative across all decoder stages in a document                      | Stops the offending decoder immediately; emits `failed` (`limit-exceeded`); sibling resources continue |
| **Max nesting depth**               | Recursive `text/markdown` expansion                                     | Halts recursion at depth bound; emits `failed` (`limit-exceeded`)                                      |
| **Max resource count**              | Total resource nodes per document                                       | Marks excess resources `failed` (`limit-exceeded`)                                                     |
| **Handler-specific bounds**         | e.g., CSV rows/columns (10,000 × 256), Plotly traces/frames (200 / 500) | Emits `handler-error` without crashing the host                                                        |

---

## 6. Scoped Styling Cascade

Document stylesheets (`type="text/css" rel="stylesheet"`) operate under a strict containment model:

- **Scope isolation:** A stylesheet declared inside a nested `text/markdown` resource applies only within that nested document subtree. Document styles can never target reader chrome.
- **Zero exfiltration:** `@import` rules are ignored and remote `url(...)` references are stripped; only safe inline `data:` URLs are retained.
- **Honesty guarantee:** Document CSS cannot hide or obscure `locked` or `failed` resource stubs.
- **Reader supremacy:** User stylesheets ("My styles") and the reader's unstyled mode override document stylesheets. Named style groups (`md2-group`) allow documents to offer mutually exclusive choices (themes) or boolean switches (e.g., summary mode) whose preferences persist by name.

---

## 7. Trade-Offs & Non-Goals

- **No content sniffing:** Rejecting near-miss types like `image/jpg` or `text/json` trades minor author convenience for eliminating MIME-confusion vulnerabilities. Near-misses surface explicit "did you mean?" diagnostics instead of silent coercion.
- **No inline scripting in prose:** Markdown2 intentionally avoids arbitrary inline `<script>` or active HTML execution. Interactivity is delivered through declarative, sandboxed media types (charts, calculators, maps, music, statistical components) with bounded capabilities.
- **No implicit external fetches:** Standard Markdown image syntax `![alt](https://...)` does not silently beacon to remote servers; external resources must be explicitly declared and permitted.
