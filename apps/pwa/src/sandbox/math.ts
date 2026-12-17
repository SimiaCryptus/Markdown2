import { mathSvgMetrics, mathToSvg } from '../math.js';
import { post, serve } from './frame.js';

function toBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * MathJax (TeX and MathML) in an opaque-origin frame. The resulting SVG is shown
 * through <img>, where nothing in it can run.
 */
serve(async ({ source, lang, dark }, root) => {
  if (dark) document.documentElement.setAttribute('data-dark', '');
  const inline = lang === 'tex-inline';
  const input = lang === 'mathml' ? 'mathml' : 'tex';
  const svg = mathToSvg(source, input, { display: !inline });
  const dataUrl = `data:image/svg+xml;base64,${toBase64(svg)}`;
  if (inline) {
    const metrics = mathSvgMetrics(svg);
    post({ type: 'm2-math-inline', src: dataUrl, alt: source, ...metrics });
    return;
  }
  const img = document.createElement('img');
  img.alt = source;
  img.src = dataUrl;
  root.append(img);
  await new Promise<void>((resolve, reject) => {
    img.onload = () => {
      resolve();
    };
    img.onerror = () => {
      reject(new Error('the formula image could not be displayed'));
    };
  });
});
