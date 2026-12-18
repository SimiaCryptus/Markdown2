#!/usr/bin/env node
/**
 * Fail-at-end monorepo quality gate for Markdown2.
 *
 * Runs @markdown2/core checks plus apps/lib and apps/pwa typecheck & build,
 * prints a summary table, writes reports/check-summary.json, and exits
 * non-zero if any gate fails.
 *
 *   node scripts/check.mjs
 *   node scripts/check.mjs --only core:check,pwa:typecheck
 *   node scripts/check.mjs --skip pwa:build
 *   node scripts/check.mjs --fail-fast
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { values: args } = parseArgs({
  options: {
    only: { type: 'string' },
    skip: { type: 'string' },
    'fail-fast': { type: 'boolean', default: false },
  },
});

const ALL_STEPS = [
  { name: 'core:check', cwd: path.join(root, 'packages', 'core'), cmd: 'npm run check' },
  { name: 'lib:typecheck', cwd: path.join(root, 'apps', 'lib'), cmd: 'npm run typecheck' },
  { name: 'lib:build', cwd: path.join(root, 'apps', 'lib'), cmd: 'npm run build' },
  { name: 'pwa:typecheck', cwd: path.join(root, 'apps', 'pwa'), cmd: 'npm run typecheck' },
  { name: 'pwa:build', cwd: path.join(root, 'apps', 'pwa'), cmd: 'npm run build' },
];

const parseList = (val) =>
  val
    ? val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

const only = parseList(args.only);
const skip = parseList(args.skip);
for (const name of [...only, ...skip]) {
  if (!ALL_STEPS.some((s) => s.name === name)) {
    console.error(`Unknown step "${name}". Known: ${ALL_STEPS.map((s) => s.name).join(', ')}`);
    process.exit(2);
  }
}

const steps = ALL_STEPS.filter(
  (s) => (only.length === 0 || only.includes(s.name)) && !skip.includes(s.name)
);

function runStep(step) {
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(step.cmd, {
      cwd: step.cwd,
      shell: true,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (buf) => process.stdout.write(buf));
    child.stderr.on('data', (buf) => process.stderr.write(buf));
    child.on('close', (code) => {
      resolve({
        name: step.name,
        cwd: path.relative(root, step.cwd) || '.',
        cmd: step.cmd,
        status: code === 0 ? 'pass' : 'fail',
        code: code ?? 1,
        durationMs: Math.round(performance.now() - start),
      });
    });
  });
}

const results = [];
for (const step of steps) {
  console.log(`\n==> [${step.name}] (${path.relative(root, step.cwd)}) ${step.cmd}`);
  const res = await runStep(step);
  results.push(res);
  if (args['fail-fast'] && res.status === 'fail') break;
}

const reportsDir = path.join(root, 'reports');
mkdirSync(reportsDir, { recursive: true });
writeFileSync(
  path.join(reportsDir, 'check-summary.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2) + '\n',
  'utf8'
);

console.log('\n=== Markdown2 Quality Gate Summary ===');
for (const r of results) {
  const badge = r.status === 'pass' ? 'PASS' : 'FAIL';
  const sec = (r.durationMs / 1000).toFixed(2);
  console.log(`  ${badge.padEnd(5)} ${r.name.padEnd(16)} (${sec}s)`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    '## Markdown2 Monorepo Quality Gate',
    '',
    '| Gate | Status | Duration |',
    '| :--- | :---: | ---: |',
    ...results.map(
      (r) =>
        `| \`${r.name}\` | ${r.status === 'pass' ? 'PASS' : 'FAIL'} | ${(r.durationMs / 1000).toFixed(2)}s |`
    ),
    '',
  ];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'), 'utf8');
}

const failed = results.filter((r) => r.status === 'fail');
if (failed.length > 0) {
  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const f of failed) {
      console.log(`::error::Quality gate "${f.name}" failed (exit ${f.code})`);
    }
  }
  process.exit(1);
}
