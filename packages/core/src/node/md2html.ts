import { mkdir, readFile as fsReadFile, writeFile as fsWriteFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { renderHtmlDocument, type DocumentTheme } from '../document.js';
import { defaultHandlers } from '../handlers.js';
import { parse } from '../parser.js';
import { renderHtml } from '../render.js';
import { resolveDocument } from '../runtime.js';
import type { TypographyPresetName } from '../style.js';
import type { Diagnostic, Limits } from '../types.js';
import { createServerUriPolicy } from './uri-policy.js';

/** I/O seam so `md2html` can be tested without touching the real process or filesystem. */
export interface Md2HtmlIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  /** `-` means standard input. */
  readFile: (filePath: string) => Promise<string>;
  writeFile: (filePath: string, content: string) => Promise<void>;
}

export const MD2HTML_USAGE = `Usage: md2html [options] <input.md | input.md2 | -> [output.html | -]

Render a Markdown (.md) or Markdown2 (.md2) file into a standalone HTML file.

When no output path is given:
  - file input writes alongside the input with a .html extension
  - stdin (-) writes to stdout

Options:
  -o, --output <file | ->   Output HTML path (use "-" for stdout).
  --fragment                Emit only the <md2-document> HTML fragment.
  --title <text>            Override the HTML document <title>.
  --lang <code>             HTML lang attribute (default: en).
  --theme <mode>            Color theme: auto | light | dark (default: auto).
  --typography <preset>     Typography: editorial | technical | compact | academic | none.
  --css <file>              Append a custom user CSS file (may be repeated).
  --no-doc-styles           Ignore embedded rel="stylesheet" document stylesheets.
  --no-scripts              Omit the inline interactive <md2-tabs> script.
  --allow-remote            Resolve https: uri resources (SSRF-guarded).
  --strict                  Exit with status 1 if any diagnostics are reported.
  -q, --quiet               Suppress diagnostic warnings on stderr.
  --max-depth <n>           Nesting depth limit.
  --max-resources <n>       Resource count limit.
  --max-bytes <n>           Total decoded byte limit.
  -h, --help                Show this help.
`;

class UsageError extends Error {}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const THEMES = new Set<DocumentTheme>(['auto', 'light', 'dark']);
const TYPOGRAPHY_PRESETS = new Set<TypographyPresetName>(['editorial', 'technical', 'compact', 'academic']);

function positiveInt(raw: string | undefined, flag: string): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(raw)) throw new UsageError(`--${flag} expects a positive integer`);
  return Number(raw);
}

/** Derive the default `.html` output path from an input `.md`/`.md2`/`.markdown` path. */
export function defaultHtmlOutputPath(inputPath: string): string {
  if (inputPath === '-') return '-';
  const parsed = path.parse(inputPath);
  const lowerExt = parsed.ext.toLowerCase();
  if (lowerExt === '.md' || lowerExt === '.md2' || lowerExt === '.markdown') {
    return path.join(parsed.dir, `${parsed.name}.html`);
  }
  return `${inputPath}.html`;
}

function fallbackTitleFor(inputPath: string): string | undefined {
  if (inputPath === '-') return undefined;
  const stem = path.parse(inputPath).name;
  return stem === '' ? undefined : stem;
}

interface ParsedMd2HtmlOptions {
  input: string;
  output: string;
  fragment: boolean;
  title?: string;
  lang: string;
  theme: DocumentTheme;
  typography: boolean | TypographyPresetName;
  cssFiles: string[];
  includeDocumentStyles: boolean;
  includeScripts: boolean;
  allowRemote: boolean;
  strict: boolean;
  quiet: boolean;
  limits: Partial<Limits>;
}

function parseMd2HtmlArgs(argv: readonly string[]): ParsedMd2HtmlOptions | 'help' {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      output: { type: 'string', short: 'o' },
      fragment: { type: 'boolean' },
      title: { type: 'string' },
      lang: { type: 'string' },
      theme: { type: 'string' },
      typography: { type: 'string' },
      css: { type: 'string', multiple: true },
      'no-doc-styles': { type: 'boolean' },
      'no-scripts': { type: 'boolean' },
      'allow-remote': { type: 'boolean' },
      strict: { type: 'boolean' },
      quiet: { type: 'boolean', short: 'q' },
      'max-depth': { type: 'string' },
      'max-resources': { type: 'string' },
      'max-bytes': { type: 'string' },
    },
  });

  if (values.help) return 'help';
  if (positionals.length < 1 || positionals.length > 2) {
    throw new UsageError('expected <input> and optional [output]');
  }
  const input = positionals[0];
  if (input === undefined) throw new UsageError('expected an input file');
  const positionalOutput = positionals[1];
  if (positionalOutput !== undefined && values.output !== undefined) {
    throw new UsageError('specify output either positionally or with --output, not both');
  }
  const output = values.output ?? positionalOutput ?? defaultHtmlOutputPath(input);

  const rawTheme = values.theme ?? 'auto';
  if (!THEMES.has(rawTheme as DocumentTheme)) {
    throw new UsageError(`--theme must be one of: auto, light, dark (got "${rawTheme}")`);
  }
  const theme = rawTheme as DocumentTheme;

  let typography: boolean | TypographyPresetName = true;
  if (values.typography !== undefined) {
    if (values.typography === 'none' || values.typography === 'false') {
      typography = false;
    } else if (TYPOGRAPHY_PRESETS.has(values.typography as TypographyPresetName)) {
      typography = values.typography as TypographyPresetName;
    } else {
      throw new UsageError(
        `--typography must be one of: editorial, technical, compact, academic, none (got "${values.typography}")`,
      );
    }
  }

  const limits: Partial<Limits> = {};
  const depth = positiveInt(values['max-depth'], 'max-depth');
  const resources = positiveInt(values['max-resources'], 'max-resources');
  const bytes = positiveInt(values['max-bytes'], 'max-bytes');
  if (depth !== undefined) limits.maxDepth = depth;
  if (resources !== undefined) limits.maxResources = resources;
  if (bytes !== undefined) limits.maxDecodedBytes = bytes;

  return {
    input,
    output,
    fragment: values.fragment === true,
    ...(values.title !== undefined ? { title: values.title } : {}),
    lang: values.lang ?? 'en',
    theme,
    typography,
    cssFiles: values.css ?? [],
    includeDocumentStyles: values['no-doc-styles'] !== true,
    includeScripts: values['no-scripts'] !== true,
    allowRemote: values['allow-remote'] === true,
    strict: values.strict === true,
    quiet: values.quiet === true,
    limits,
  };
}

/**
 * Run the `md2html` CLI harness.
 * Returns the process exit status: 0 ok, 1 diagnostics (with `--strict`), 2 usage or I/O error.
 */
export async function runMd2Html(argv: readonly string[], io: Md2HtmlIo): Promise<number> {
  let opts: ParsedMd2HtmlOptions | 'help';
  try {
    opts = parseMd2HtmlArgs(argv);
  } catch (e) {
    io.stderr(`md2html: ${message(e)}\n\n${MD2HTML_USAGE}`);
    return 2;
  }
  if (opts === 'help') {
    io.stdout(MD2HTML_USAGE);
    return 0;
  }

  let src: string;
  try {
    src = await io.readFile(opts.input);
  } catch (e) {
    io.stderr(`md2html: cannot read ${opts.input}: ${message(e)}\n`);
    return 2;
  }

  const userCss: string[] = [];
  for (const cssPath of opts.cssFiles) {
    try {
      userCss.push(await io.readFile(cssPath));
    } catch (e) {
      io.stderr(`md2html: cannot read CSS ${cssPath}: ${message(e)}\n`);
      return 2;
    }
  }

  const doc = parse(src, { limits: opts.limits });
  const handlers = defaultHandlers();
  const diagnostics: Diagnostic[] = [...doc.diagnostics];
  const resolved = await resolveDocument(doc, {
    limits: opts.limits,
    diagnostics,
    handledTypes: handlers.types('view'),
    ...(opts.allowRemote ? { uriPolicy: createServerUriPolicy() } : {}),
  });

  if (!opts.quiet) {
    for (const d of diagnostics) {
      const where = d.nodeId === undefined ? '' : ` [${d.nodeId}]`;
      io.stderr(`${opts.input}:${d.line + 1}: ${d.code}${where}: ${d.message}\n`);
    }
  }

  const fallbackTitle = fallbackTitleFor(opts.input);
  const html = opts.fragment
    ? `${await renderHtml(resolved, { handlers })}\n`
    : await renderHtmlDocument(resolved, {
        handlers,
        ...(opts.title !== undefined ? { title: opts.title } : {}),
        ...(fallbackTitle !== undefined ? { fallbackTitle } : {}),
        lang: opts.lang,
        theme: opts.theme,
        typography: opts.typography,
        includeDocumentStyles: opts.includeDocumentStyles,
        includeScripts: opts.includeScripts,
        ...(userCss.length > 0 ? { userCss } : {}),
      });

  if (opts.output === '-') {
    io.stdout(html);
  } else {
    try {
      await io.writeFile(opts.output, html);
    } catch (e) {
      io.stderr(`md2html: cannot write ${opts.output}: ${message(e)}\n`);
      return 2;
    }
  }

  return opts.strict && diagnostics.length > 0 ? 1 : 0;
}

/** Default Node.js process I/O implementation for `runMd2Html`. */
export function createNodeMd2HtmlIo(): Md2HtmlIo {
  return {
    stdout: (s) => {
      process.stdout.write(s);
    },
    stderr: (s) => {
      process.stderr.write(s);
    },
    readFile: async (filePath) => {
      if (filePath !== '-') return fsReadFile(filePath, 'utf8');
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks).toString('utf8');
    },
    writeFile: async (filePath, content) => {
      const dir = path.dirname(filePath);
      if (dir !== '' && dir !== '.') {
        await mkdir(dir, { recursive: true });
      }
      await fsWriteFile(filePath, content, 'utf8');
    },
  };
}
