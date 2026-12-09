/**
 * Greasemonkey-like metadata parser, grant validator, and document matcher for
 * Markdown2 local display modification scripts (`==Markdown2Script==` / `==UserScript==`).
 * Pure TypeScript, DOM-free.
 */

export type ScriptGrant = 'none' | 'M2.addStyle' | 'M2.storage' | 'M2.domLive';
export type ScriptRunAt = 'post-render' | 'pre-style' | 'on-resource';

export const ALLOWED_GRANTS: ReadonlySet<string> = new Set<ScriptGrant>([
  'none',
  'M2.addStyle',
  'M2.storage',
  'M2.domLive',
]);

export interface ScriptMetadata {
  name: string;
  namespace: string;
  version: string;
  description: string;
  author?: string;
  matches: string[];
  excludes: string[];
  requireTypes: string[];
  runAt: ScriptRunAt;
  grants: ScriptGrant[];
  unknownGrants: string[];
}

export interface LocalDisplayScript {
  id: string;
  source: string;
  meta: ScriptMetadata;
  enabled: boolean;
  order: number;
  /** User has explicitly approved `@grant M2.domLive` for this script. */
  trustedLiveDom: boolean;
  updatedAt: string;
  lastError?: string;
}

export interface DocumentMatchContext {
  /** Document URL or `local:<filename>`. */
  target: string;
  /** Lower-cased MIME essences of decoded resources in the document. */
  resourceTypes: ReadonlySet<string>;
  /** Flat key/value frontmatter metadata for `meta:key=val` matching. */
  frontmatter?: Readonly<Record<string, string>>;
}

const HEADER_START_RE = /^\/\/\s*==(Markdown2Script|UserScript)==\s*$/;
const HEADER_END_RE = /^\/\/\s*==\/(Markdown2Script|UserScript)==\s*$/;
const DIRECTIVE_RE = /^\/\/\s*@([A-Za-z0-9_-]+)(?:\s+(.*))?$/;

export function parseScriptMetadata(source: string): ScriptMetadata {
  const lines = source.split(/\r?\n/);
  let inHeader = false;
  const meta: ScriptMetadata = {
    name: 'Untitled Script',
    namespace: 'local.markdown2',
    version: '1.0.0',
    description: '',
    matches: [],
    excludes: [],
    requireTypes: [],
    runAt: 'post-render',
    grants: [],
    unknownGrants: [],
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!inHeader) {
      if (HEADER_START_RE.test(line)) inHeader = true;
      continue;
    }
    if (HEADER_END_RE.test(line)) break;
    const m = DIRECTIVE_RE.exec(line);
    if (!m) continue;
    const key = (m[1] ?? '').toLowerCase();
    const val = (m[2] ?? '').trim();
    if (key === 'name' && val) meta.name = val;
    else if (key === 'namespace' && val) meta.namespace = val;
    else if (key === 'version' && val) meta.version = val;
    else if (key === 'description' && val) meta.description = val;
    else if (key === 'author' && val) meta.author = val;
    else if ((key === 'match' || key === 'include') && val) meta.matches.push(val);
    else if (key === 'exclude' && val) meta.excludes.push(val);
    else if (key === 'require-type' && val) meta.requireTypes.push(val.toLowerCase());
    else if (key === 'run-at' && (val === 'post-render' || val === 'pre-style' || val === 'on-resource')) {
      meta.runAt = val;
    } else if (key === 'grant' && val) {
      if (ALLOWED_GRANTS.has(val)) meta.grants.push(val as ScriptGrant);
      else meta.unknownGrants.push(val);
    }
  }

  if (meta.matches.length === 0) meta.matches.push('*');
  if (meta.grants.length === 0) meta.grants.push('none');
  return meta;
}

function globMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(value);
}

function patternMatches(pattern: string, ctx: DocumentMatchContext): boolean {
  if (pattern.startsWith('meta:')) {
    const expr = pattern.slice(5);
    const eq = expr.indexOf('=');
    if (eq < 0) return false;
    const k = expr.slice(0, eq).trim();
    const expected = expr.slice(eq + 1).trim();
    const actual = ctx.frontmatter?.[k];
    return actual !== undefined && globMatch(expected, actual);
  }
  return globMatch(pattern, ctx.target);
}

/** Return true if a script's `@match`, `@exclude`, and `@require-type` match `ctx`. */
export function scriptMatchesDocument(meta: ScriptMetadata, ctx: DocumentMatchContext): boolean {
  if (meta.unknownGrants.length > 0) return false;
  if (!meta.matches.some((p) => patternMatches(p, ctx))) return false;
  if (meta.excludes.some((p) => patternMatches(p, ctx))) return false;
  if (meta.requireTypes.length > 0) {
    for (const req of meta.requireTypes) {
      if (!ctx.resourceTypes.has(req)) return false;
    }
  }
  return true;
}

export function isLiveDomScript(meta: ScriptMetadata): boolean {
  return meta.grants.includes('M2.domLive');
}

export const STARTER_SCRIPTS: readonly { id: string; source: string }[] = [
  {
    id: 'starter-auto-toc',
    source: `// ==Markdown2Script==
// @name         Auto Table of Contents
// @namespace    local.markdown2.starters
// @version      1.0.0
// @description  Inserts a compact Table of Contents at the top when a document has 3+ headings
// @match        *
// @grant        M2.addStyle
// ==/Markdown2Script==

function run(doc, M2) {
  const headings = [...doc.querySelectorAll('h2, h3')];
  if (headings.length < 3) return;
  M2.addStyle(\`
    .m2-us-toc {
      margin: 0 0 1.25rem;
      padding: 0.75rem 1rem;
      border-left: 3px solid var(--m2-accent, #7c5cff);
      background: rgba(124, 92, 255, 0.06);
      border-radius: 6px;
      font-size: 0.9em;
    }
    .m2-us-toc summary { font-weight: 600; cursor: pointer; }
    .m2-us-toc ul { margin: 0.4rem 0 0; padding-left: 1.1rem; }
  \`);
  const root = doc.querySelector('md2-document');
  if (!root) return;
  const details = doc.createElement('details');
  details.className = 'm2-us-toc';
  details.open = true;
  const summary = doc.createElement('summary');
  summary.textContent = 'Contents';
  const ul = doc.createElement('ul');
  for (const h of headings) {
    const li = doc.createElement('li');
    li.textContent = h.textContent || '';
    if (h.tagName === 'H3') li.style.marginLeft = '0.9rem';
    ul.appendChild(li);
  }
  details.append(summary, ul);
  root.prepend(details);
}
`,
  },
  {
    id: 'starter-reading-time',
    source: `// ==Markdown2Script==
// @name         Reading Time Badge
// @namespace    local.markdown2.starters
// @version      1.0.0
// @description  Displays estimated reading time and word count under the first heading
// @match        *
// @grant        M2.addStyle
// ==/Markdown2Script==

function run(doc, M2) {
  const root = doc.querySelector('md2-document');
  if (!root) return;
  const words = (root.textContent || '').trim().split(/\\s+/).filter(Boolean).length;
  if (words < 20) return;
  const mins = Math.max(1, Math.round(words / 220));
  M2.addStyle(\`
    .m2-us-readtime {
      display: inline-block;
      margin: 0 0 0.75rem;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.78em;
      opacity: 0.78;
      border: 1px solid currentColor;
    }
  \`);
  const badge = doc.createElement('div');
  badge.className = 'm2-us-readtime';
  badge.textContent = \`\${mins} min read · \${words.toLocaleString()} words\`;
  const h1 = root.querySelector('h1');
  if (h1 && h1.parentNode) h1.parentNode.insertBefore(badge, h1.nextSibling);
  else root.prepend(badge);
}
`,
  },
  {
    id: 'starter-callouts',
    source: `// ==Markdown2Script==
// @name         GitHub-Style Callouts
// @namespace    local.markdown2.starters
// @version      1.0.0
// @description  Enhances blockquotes starting with [!NOTE], [!TIP], [!WARNING], [!IMPORTANT]
// @match        *
// @grant        M2.addStyle
// ==/Markdown2Script==

function run(doc, M2) {
  M2.addStyle(\`
    blockquote.m2-callout { border-left-width: 4px; padding: 0.6rem 0.9rem; border-radius: 6px; }
    blockquote.m2-callout-tip { border-left-color: #2da44e; }
    blockquote.m2-callout-warning { border-left-color: #d29922; }
    blockquote.m2-callout-important { border-left-color: #8250df; }
    blockquote.m2-callout-note { border-left-color: #0969da; }
  \`);
  for (const bq of doc.querySelectorAll('blockquote')) {
    const firstP = bq.querySelector('p');
    if (!firstP) continue;
    const m = /^\\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\\]\\s*/i.exec(firstP.textContent || '');
    if (!m) continue;
    const kind = m[1].toLowerCase();
    bq.classList.add('m2-callout', 'm2-callout-' + kind);
  }
}
`,
  },
];
