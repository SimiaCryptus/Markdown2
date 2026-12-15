#!/usr/bin/env node
/**
 * Node.js CLI harness for Markdown2: renders a `.md` or `.md2` file into a
 * standalone `.html` file using `@markdown2/core`.
 *
 * Usage:
 *   node bin/md2html.mjs <input.md | input.md2 | -> [output.html | -]
 *   node bin/md2html.mjs --help
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const coreNodeEntry = path.join(rootDir, 'packages', 'core', 'dist', 'node', 'index.js');

if (!existsSync(coreNodeEntry)) {
  process.stderr.write(
    `md2html: @markdown2/core is not built yet (${coreNodeEntry} not found).\n` +
      `Build it first with:\n  cd ${path.join(rootDir, 'packages', 'core')} && npm run build\n`,
  );
  process.exit(2);
}

const { createNodeMd2HtmlIo, runMd2Html } = await import(pathToFileURL(coreNodeEntry).href);
process.exitCode = await runMd2Html(process.argv.slice(2), createNodeMd2HtmlIo());
