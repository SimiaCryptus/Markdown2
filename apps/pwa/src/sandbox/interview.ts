import '@cognotik/interview/styles/themes.css';
import '@cognotik/interview/styles/main.css';
import '@cognotik/interview/styles/interview.css';
import { parseAutoInput } from '@cognotik/interview/core';
import { mountInterview } from '@cognotik/interview';
import { serve } from './frame.js';

/**
 * Cognotik Interview widgets in an opaque-origin sandboxed frame.
 * Accepts both `.interview.md` shorthand and canonical `.interview.json`.
 */
serve(async ({ source, dark }, root) => {
  const theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  const parsed = parseAutoInput(source);
  if (!parsed.valid || !parsed.questionnaire) {
    const msg = parsed.diagnostics.map((d) => `${d.path}: ${d.message}`).join('; ');
    throw new Error(msg || 'Invalid interview specification');
  }
  const handle = mountInterview(root, {
    theme,
    logLevel: 'warn',
  });
  await handle.load(parsed.questionnaire);
});
