#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { main } from '../node/cli.js';

async function readInput(filePath: string): Promise<string> {
  if (filePath !== '-') return readFile(filePath, 'utf8');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function writeOutput(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  if (dir !== '' && dir !== '.') {
    await mkdir(dir, { recursive: true });
  }
  await writeFile(filePath, content, 'utf8');
}

process.exitCode = await main(process.argv.slice(2), {
  stdout: (s) => {
    process.stdout.write(s);
  },
  stderr: (s) => {
    process.stderr.write(s);
  },
  readFile: readInput,
  writeFile: writeOutput,
});
