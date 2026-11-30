import { mountREmbed, type EmbedRunMode } from '@observatory/embed';
import { serve } from './frame.js';

interface RtsFrameOptions {
  title?: string;
  mode?: EmbedRunMode;
  start?: string;
  showCode?: boolean;
  editable?: boolean;
  allowNetwork?: boolean;
}

function parseOptions(lang: string | undefined): RtsFrameOptions {
  if (lang === undefined || lang === '') return {};
  try {
    const parsed: unknown = JSON.parse(lang);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const r = parsed as Record<string, unknown>;
    const out: RtsFrameOptions = {};
    if (typeof r.title === 'string') out.title = r.title;
    if (r.mode === 'manual' || r.mode === 'auto') out.mode = r.mode;
    if (typeof r.start === 'string') out.start = r.start;
    if (typeof r.showCode === 'boolean') out.showCode = r.showCode;
    if (typeof r.editable === 'boolean') out.editable = r.editable;
    if (typeof r.allowNetwork === 'boolean') out.allowNetwork = r.allowNetwork;
    return out;
  } catch {
    return {};
  }
}

/**
 * Live R / Observatory (RTS) components in an opaque-origin frame.
 * Runs in WebR (PostMessage channel) with demo, synthetic, and live HTTPS
 * Observatory sources (`register_metric()`, DBnomics, OWID, etc.).
 */
serve(({ source, lang, dark }, root) => {
  const opts = parseOptions(lang);
  mountREmbed(root, {
    code: source,
    title: opts.title,
    mode: opts.mode ?? 'auto',
    theme: dark ? 'dark' : 'light',
    start: opts.start,
    showCode: opts.showCode,
    editable: opts.editable ?? true,
    allowNetwork: opts.allowNetwork ?? true,
  });
  return Promise.resolve();
});
