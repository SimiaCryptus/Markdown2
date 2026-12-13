import { parse } from '@markdown2/core';
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { themes, type ThemeDescriptor } from './themes.js';

export const LANGUAGE_ID = 'markdown2';

/** Convert a ThemeCAD CSS `oklch(L% C H)` (or `#rrggbb`) token to `#rrggbb` hex for Monaco. */
export function tokenToHex(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
  const m = /^oklch\(\s*([\d.]+)%?\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(trimmed);
  if (!m) return fallback;
  const rawL = Number(m[1]);
  const L = trimmed.includes('%') ? rawL / 100 : rawL;
  const C = Number(m[2]);
  const H = (Number(m[3]) * Math.PI) / 180;
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);

  // OKLab -> linear sRGB (Björn Ottosson)
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const mm = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = +4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s;

  const toByte = (c: number): string => {
    const clamped = Math.max(0, Math.min(1, c));
    const srgb = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return Math.round(srgb * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${toByte(rLin)}${toByte(gLin)}${toByte(bLin)}`;
}

function mixHex(hexA: string, hexB: string, weightA: number): string {
  const parseRgb = (h: string): [number, number, number] => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const [r1, g1, b1] = parseRgb(hexA);
  const [r2, g2, b2] = parseRgb(hexB);
  const w2 = 1 - weightA;
  const toHex = (n: number): string => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
  return `#${toHex(r1 * weightA + r2 * w2)}${toHex(g1 * weightA + g2 * w2)}${toHex(b1 * weightA + b2 * w2)}`;
}

export function monacoThemeName(themeId: string): string {
  return `m2-${themeId}`;
}

function defineMonacoTheme(monaco: typeof Monaco, t: ThemeDescriptor): void {
  const dark = t.colorScheme === 'dark';
  const tok = (name: string, fb: string): string => tokenToHex(t.tokens[name], fb);

  const bg = tok('--color-surface-1', dark ? '#1b1a22' : '#fbf8f2');
  const gutter = tok('--color-surface-2', dark ? '#22202a' : '#f3eee4');
  const codeBg = tok('--color-code-bg', dark ? '#27242f' : '#f5f0e6');
  const fg = tok('--color-text', dark ? '#e6e0d3' : '#2a2733');
  const muted = tok('--color-text-muted', dark ? '#9c94a5' : '#706979');
  const border = tok('--color-border', dark ? '#2f2c38' : '#e0d7c7');
  const borderStrong = tok('--color-border-strong', dark ? '#443f4f' : '#cbbfa9');
  const brand = tok('--color-brand', dark ? '#d9a84e' : '#b0802a');
  const link = tok('--color-link', dark ? '#57c0ac' : '#0f6b5f');
  const danger = tok('--color-danger', dark ? '#ef7c55' : '#b4441c');
  const heading = tok('--color-warning', dark ? '#e5b75e' : '#8a5d14');

  const selection = mixHex(brand, bg, dark ? 0.24 : 0.22);
  const lineHighlight = `${dark ? codeBg : gutter}${dark ? '99' : '80'}`;
  const payload = mixHex(fg, muted, 0.55);
  const subtle = mixHex(muted, bg, 0.72);

  const strip = (h: string): string => h.slice(1);

  monaco.editor.defineTheme(monacoThemeName(t.id), {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      { token: 'keyword.heading', foreground: strip(heading), fontStyle: 'bold' },
      { token: 'keyword.resource', foreground: strip(link), fontStyle: 'bold' },
      { token: 'type.identifier.resource', foreground: strip(danger), fontStyle: 'bold' },
      { token: 'attribute.name', foreground: strip(link) },
      { token: 'string.attr', foreground: strip(heading) },
      { token: 'variable.payload', foreground: strip(payload) },
      { token: 'comment.wrapper', foreground: strip(subtle), fontStyle: 'italic' },
      { token: 'comment.quote', foreground: strip(muted), fontStyle: 'italic' },
      { token: 'comment.strike', foreground: strip(subtle), fontStyle: 'strikethrough' },
      { token: 'keyword.list', foreground: strip(brand), fontStyle: 'bold' },
      { token: 'keyword.table', foreground: strip(brand) },
      { token: 'meta.separator', foreground: strip(brand) },
      { token: 'strong', fontStyle: 'bold' },
      { token: 'emphasis', fontStyle: 'italic' },
      { token: 'variable.code', foreground: strip(danger) },
      { token: 'string.fence', foreground: strip(link) },
      { token: 'string.link', foreground: strip(link) },
      { token: 'string.link.text', foreground: strip(fg), fontStyle: 'underline' },
    ],
    colors: {
      'editor.background': bg,
      'editor.foreground': fg,
      'editorLineNumber.foreground': subtle,
      'editorLineNumber.activeForeground': fg,
      'editorGutter.background': gutter,
      'editor.lineHighlightBackground': lineHighlight,
      'editor.selectionBackground': selection,
      'editorCursor.foreground': brand,
      'editorIndentGuide.background1': border,
      'editorWidget.background': bg,
      'editorWidget.border': dark ? borderStrong : border,
      'menu.background': dark ? gutter : bg,
      'menu.foreground': fg,
      'menu.selectionBackground': selection,
      'menu.selectionForeground': fg,
      'menu.separatorBackground': border,
      'menu.border': borderStrong,
    },
  });
}

export interface FoldingSpan {
  /** 1-based start line (Monaco convention). */
  start: number;
  /** 1-based end line (Monaco convention). */
  end: number;
  kind?: 'comment' | 'region' | undefined;
}

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]|$)/;

/**
 * Compute folding ranges for a Markdown2 document.
 * Covers frontmatter, Markdown2 resource blocks (including `<!-- ... -->` wrappers),
 * fenced code blocks, HTML comments, and Markdown headings.
 */
export function computeFoldingRanges(src: string): FoldingSpan[] {
  const lines = src.split(/\r?\n/);
  const totalLines = lines.length;
  if (totalLines < 2) return [];

  const ranges: FoldingSpan[] = [];
  const doc = parse(src);

  // Track lines occupied by frontmatter / resource blocks so prose scanners skip them.
  const opaqueLines = new Uint8Array(totalLines);

  for (const child of doc.children) {
    if (child.kind !== 'resource') continue;
    const wrapped = child.syntax === 'wrapped';
    const start0 = wrapped && child.startLine > 0 ? child.startLine - 1 : child.startLine;
    const hasCloseComment =
      wrapped && child.endLine + 1 < totalLines && lines[child.endLine + 1]?.trim() === '-->';
    const end0 = hasCloseComment ? child.endLine + 1 : child.endLine;

    for (let k = start0; k <= end0 && k < totalLines; k++) opaqueLines[k] = 1;
    if (end0 > start0) {
      ranges.push({
        start: start0 + 1,
        end: end0 + 1,
        kind: child.syntax === 'frontmatter' ? 'region' : 'region',
      });
    }
  }

  // Scan non-opaque lines for fenced code blocks, HTML comments, and headings.
  const headingStack: { level: number; start0: number }[] = [];
  let fence: { char: string; len: number; start0: number } | null = null;
  let commentStart0: number | null = null;

  const closeHeadings = (upToLevel: number, end0: number): void => {
    while (headingStack.length > 0) {
      const top = headingStack[headingStack.length - 1];
      if (!top || top.level < upToLevel) break;
      headingStack.pop();
      // Trim trailing blank lines from the folded section.
      let last = end0;
      while (last > top.start0 && (lines[last]?.trim() ?? '') === '') last--;
      if (last > top.start0) {
        ranges.push({ start: top.start0 + 1, end: last + 1 });
      }
    }
  };

  for (let i = 0; i < totalLines; i++) {
    if (opaqueLines[i] === 1) continue;
    const line = lines[i] ?? '';

    if (fence !== null) {
      const m = FENCE_CLOSE_RE.exec(line);
      if (m?.[1] && m[1].startsWith(fence.char) && m[1].length >= fence.len) {
        if (i > fence.start0) ranges.push({ start: fence.start0 + 1, end: i + 1, kind: 'region' });
        fence = null;
      }
      continue;
    }

    if (commentStart0 !== null) {
      if (line.includes('-->')) {
        if (i > commentStart0) ranges.push({ start: commentStart0 + 1, end: i + 1, kind: 'comment' });
        commentStart0 = null;
      }
      continue;
    }

    const fm = FENCE_OPEN_RE.exec(line);
    if (fm?.[1]) {
      fence = { char: fm[1].charAt(0), len: fm[1].length, start0: i };
      continue;
    }

    if (line.trimStart().startsWith('<!--') && !line.includes('-->', line.indexOf('<!--') + 4)) {
      commentStart0 = i;
      continue;
    }

    const hm = HEADING_RE.exec(line);
    if (hm?.[1]) {
      const level = hm[1].length;
      closeHeadings(level, i - 1);
      headingStack.push({ level, start0: i });
    }
  }

  closeHeadings(1, totalLines - 1);
  return ranges;
}

let registered = false;

/**
 * Register the `markdown2` language, Monarch syntax highlighter, folding provider,
 * and Ink & Vellum light/dark themes on the Monaco instance.
 */
export function registerMarkdown2Language(monaco: typeof Monaco): void {
  if (registered) return;
  registered = true;

  monaco.languages.register({
    id: LANGUAGE_ID,
    extensions: ['.md', '.md2', '.markdown'],
    aliases: ['Markdown2', 'markdown2'],
  });

  monaco.languages.setLanguageConfiguration(LANGUAGE_ID, {
    comments: { blockComment: ['<!--', '-->'] },
    brackets: [
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"', notIn: ['string'] },
      { open: "'", close: "'", notIn: ['string'] },
      { open: '`', close: '`' },
    ],
    surroundingPairs: [
      { open: '(', close: ')' },
      { open: '[', close: ']' },
      { open: '`', close: '`' },
      { open: '*', close: '*' },
      { open: '_', close: '_' },
      { open: '"', close: '"' },
    ],
  });

  monaco.languages.setMonarchTokensProvider(LANGUAGE_ID, {
    defaultToken: '',
    tokenPostfix: '.m2',
    control: /[\\`*_[\]{}()#+\-.!]/,
    escapes: /\\(?:@control)/,

    tokenizer: {
      root: [
        // Frontmatter or horizontal rule
        [/^---[ \t]*$/, { token: 'meta.separator', next: '@frontmatter_or_hr' }],

        // Compatibility wrapper lines around resource blocks (kept subtle, doesn't swallow <<<TOKEN)
        [/^[ \t]*<!--[ \t]*$/, 'comment.wrapper'],
        [/^[ \t]*-->[ \t]*$/, 'comment.wrapper'],

        // Markdown2 resource block opener: <<<TOKEN attr="val"
        [
          /^(\s{0,3}(?:> ?)*)(<<<)([A-Za-z_][A-Za-z0-9_-]*)(?=[ \t]|$)/,
          ['white', 'keyword.resource', { token: 'type.identifier.resource', next: '@resource_head.$3' }],
        ],
        [
          /^(\s{0,3}(?:> ?)*)(<<<)([A-Za-z_][A-Za-z0-9_.-]*)(?=[ \t]|$)/,
          ['white', 'keyword.resource', { token: 'type.identifier.resource', next: '@resource_head_generic' }],
        ],

        // Markdown tables
        [/^\s*\|/, '@rematch', '@table_header'],

        // Headings
        [/^(\s{0,3})(#{1,6})([ \t]+.*$)/, ['white', 'keyword.heading', 'keyword.heading']],

        // Thematic breaks
        [/^\s*((\*[ ]?){3,}|(_[ ]?){3,}|(-[ ]?){3,})\s*$/, 'meta.separator'],

        // Blockquotes
        [/^\s*>+/, 'comment.quote'],

        // Lists
        [/^\s*([*+-]|\d{1,9}[.)])\s/, 'keyword.list'],

        // Fenced code blocks (backticks with language -> embedded highlighting)
        [/^\s*(`{3,})\s*([A-Za-z0-9_+#.-]+).*$/, { token: 'string.fence', next: '@codeblock_bt', nextEmbedded: '$2' }],
        [/^\s*(`{3,})\s*$/, { token: 'string.fence', next: '@codeblock_bt_plain' }],
        [/^\s*(~{3,})\s*([A-Za-z0-9_+#.-]+).*$/, { token: 'string.fence', next: '@codeblock_tilde', nextEmbedded: '$2' }],
        [/^\s*(~{3,})\s*$/, { token: 'string.fence', next: '@codeblock_tilde_plain' }],

        // Inline markdown
        { include: '@linecontent' },
      ],

      // If the line after `---` looks like YAML (`key: value`), stay in frontmatter until `---` or `...`
      frontmatter_or_hr: [
        [/^(?:---|\.\.\.)[ \t]*$/, { token: 'meta.separator', next: '@pop' }],
        [/^([A-Za-z0-9_.-]+)(\s*)(:)(.*)$/, ['attribute.name', 'white', 'delimiter', 'string']],
        [/^\s*#.*$/, 'comment'],
        [/^\s*-\s+.*$/, 'string'],
        [/^.*$/, { token: '@rematch', next: '@pop' }],
      ],

      // Attributes on the `<<<TOKEN ...` opener line
      resource_head: [
        [/[ \t]+/, 'white'],
        [/([A-Za-z][A-Za-z0-9_-]*)(=)("[^"]*")/, ['attribute.name', 'delimiter', 'string.attr']],
        [/([A-Za-z][A-Za-z0-9_-]*)(=)('[^']*')/, ['attribute.name', 'delimiter', 'string.attr']],
        [/[^ \t]+/, 'invalid'],
        [/$/, '', '@resource_body.$S2'],
      ],

      resource_body: [
        [/^(\s{0,3}(?:> ?)*)($S2)([ \t]*)$/, ['white', 'type.identifier.resource', { token: 'white', next: '@popall' }]],
        [/.*$/, 'variable.payload'],
      ],

      resource_head_generic: [
        [/[ \t]+/, 'white'],
        [/([A-Za-z][A-Za-z0-9_-]*)(=)("[^"]*")/, ['attribute.name', 'delimiter', 'string.attr']],
        [/([A-Za-z][A-Za-z0-9_-]*)(=)('[^']*')/, ['attribute.name', 'delimiter', 'string.attr']],
        [/[^ \t]+/, 'invalid'],
        [/$/, '', '@pop'],
      ],

      table_header: [{ include: '@table_common' }, [/[^|]+/, 'keyword.table']],
      table_body: [{ include: '@table_common' }, { include: '@linecontent' }],
      table_common: [
        [/\s*[-:]+\s*/, { token: 'keyword.table', switchTo: '@table_body' }],
        [/^\s*\|/, 'keyword.table'],
        [/^\s*[^|]/, '@rematch', '@pop'],
        [/^\s*$/, '@rematch', '@pop'],
        [/\|/, 'keyword.table'],
      ],

      codeblock_bt: [
        [/^\s*`{3,}\s*$/, { token: 'string.fence', next: '@pop', nextEmbedded: '@pop' }],
        [/[^`]+/, 'variable.source'],
        [/`+/, 'variable.source'],
      ],
      codeblock_bt_plain: [
        [/^\s*`{3,}\s*$/, { token: 'string.fence', next: '@pop' }],
        [/.*$/, 'variable.source'],
      ],
      codeblock_tilde: [
        [/^\s*~{3,}\s*$/, { token: 'string.fence', next: '@pop', nextEmbedded: '@pop' }],
        [/[^~]+/, 'variable.source'],
        [/~+/, 'variable.source'],
      ],
      codeblock_tilde_plain: [
        [/^\s*~{3,}\s*$/, { token: 'string.fence', next: '@pop' }],
        [/.*$/, 'variable.source'],
      ],

      linecontent: [
        [/@escapes/, 'string.escape'],
        [/\*\*([^\\*]|@escapes|\*(?!\*))+\*\*/, 'strong'],
        [/__([^\\_]|@escapes|_(?!_))+__/, 'strong'],
        [/~~([^\\~]|@escapes|~(?!~))+~~/, 'comment.strike'],
        [/\*([^\\*]|@escapes)+\*/, 'emphasis'],
        [/\b_([^\\_]|@escapes)+_\b/, 'emphasis'],
        [/`([^\\`]|@escapes)+`/, 'variable.code'],
        [/(!?\[)((?:[^\]\\]|@escapes)*)(\]\([^)]+\))/, ['string.link', 'string.link.text', 'string.link']],
        [/<!--/, 'comment', '@comment'],
      ],

      comment: [
        [/[^<-]+/, 'comment'],
        [/-->/, 'comment', '@pop'],
        [/[<-]/, 'comment'],
      ],
    },
  });

  monaco.languages.registerFoldingRangeProvider(LANGUAGE_ID, {
    provideFoldingRanges(model) {
      return computeFoldingRanges(model.getValue()).map((r) => ({
        start: r.start,
        end: r.end,
        ...(r.kind === 'comment'
          ? { kind: monaco.languages.FoldingRangeKind.Comment }
          : r.kind === 'region'
            ? { kind: monaco.languages.FoldingRangeKind.Region }
            : {}),
      }));
    },
  });

  // Register a Monaco theme for every theme in the ThemeCAD manifest.
  for (const t of themes) {
    defineMonacoTheme(monaco, t);
  }
}
