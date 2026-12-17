import type { LiteElement } from 'mathjax-full/js/adaptors/lite/Element.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { MathML } from 'mathjax-full/js/input/mathml.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { SVG } from 'mathjax-full/js/output/svg.js';

/**
 * MathJax without a DOM: TeX or MathML in, standalone SVG out. Only the `base`
 * and `ams` TeX packages are loaded (no \require, no \def). The SVG is shown
 * through <img>, where nothing in it can run.
 */
const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

type Doc = ReturnType<typeof mathjax.document>;
let texDoc: Doc | undefined;
let mmlDoc: Doc | undefined;

export interface MathSvgMetrics {
  width?: string;
  height?: string;
  verticalAlign?: string;
}

const EX_LEN = /^-?\d+(?:\.\d+)?ex$/;

/**
 * Extract `width`, `height`, and `vertical-align` (in `ex` units) from a
 * MathJax `<svg>` root tag so inline `<img>` formulas scale with surrounding
 * text and align cleanly to the text baseline.
 */
export function mathSvgMetrics(svg: string): MathSvgMetrics {
  const end = svg.indexOf('>');
  if (end === -1) return {};
  const tag = svg.slice(0, end + 1);
  const out: MathSvgMetrics = {};
  const w = /\bwidth="([^"]+)"/.exec(tag)?.[1];
  if (w !== undefined && EX_LEN.test(w)) out.width = w;
  const h = /\bheight="([^"]+)"/.exec(tag)?.[1];
  if (h !== undefined && EX_LEN.test(h)) out.height = h;
  const va = /\bvertical-align:\s*([^;"\s]+)/.exec(tag)?.[1];
  if (va !== undefined && EX_LEN.test(va)) out.verticalAlign = va;
  return out;
}

export function mathToSvg(source: string, input: 'tex' | 'mathml', options: { display?: boolean } = {}): string {
  const doc =
    input === 'tex'
      ? (texDoc ??= mathjax.document('', {
          InputJax: new TeX({ packages: ['base', 'ams'] }),
          OutputJax: new SVG({ fontCache: 'none' }),
        }))
      : (mmlDoc ??= mathjax.document('', { InputJax: new MathML(), OutputJax: new SVG({ fontCache: 'none' }) }));
  const node = doc.convert(source, { display: options.display ?? true }) as LiteElement;
  const svg = adaptor.innerHTML(node);
  if (!svg.startsWith('<svg')) throw new Error('MathJax produced no SVG');
  return svg.includes('xmlns="http://www.w3.org/2000/svg"')
    ? svg
    : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
}