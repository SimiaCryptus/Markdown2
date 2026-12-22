import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  GrantSet,
  appliedSheets,
  composeCascade,
  createPermissionPolicy,
  defaultHandlers,
  parse,
  type ResourceNode,
} from '@markdown2/core';
import { Encrypter } from 'age-encryption';
import { describe, expect, it, vi } from 'vitest';
import { createBrowserUriPolicy, createRegistry, type FetchLike } from '../src/decoders.js';
import { fromLaunchHandle, saveDocument, saveFileTypes, suggestedSaveName } from '../src/files.js';
import { nextGate, runPipeline } from '../src/pipeline.js';
import { SAMPLE } from '../src/sample.js';
import { planSave } from '../src/save-plan.js';

const b64 = (u: Uint8Array): string => btoa(String.fromCharCode(...u));
const handlers = defaultHandlers();

async function encrypt(text: string, passphrase: string): Promise<Uint8Array> {
  const e = new Encrypter();
  e.setScryptWorkFactor(10); // keep the test fast
  e.setPassphrase(passphrase);
  return e.encrypt(text);
}

describe('sample document', () => {
  it('renders the default sample cleanly without warnings', async () => {
    const r = await runPipeline(SAMPLE, { registry: createRegistry(), grants: new GrantSet(), handlers });
    expect(r.html).toContain('Markdown2 is Markdown with typed, opaque resources');
    expect([...r.resources.values()].every((e) => e.result.state === 'decoded')).toBe(true);
  });

  it('renders a locked remote image and a type hint for near-miss MIME types', async () => {
    const fixture = [
      '<<<REMOTE type="image/png" encoding="uri" title="Remote image"',
      'https://example.org/logo.png',
      'REMOTE',
      '',
      '<<<PHOTO type="image/jpg"',
      'not really a photo',
      'PHOTO',
    ].join('\n');
    const r = await runPipeline(fixture, { registry: createRegistry(), grants: new GrantSet(), handlers });
    expect(r.html).toContain('Did you mean');
    expect([...r.resources.values()].some((e) => e.result.state === 'locked')).toBe(true);
  });
});

describe('age unlock flow', () => {
  it('stays locked without a key, rejects a wrong key, decodes with the right one', async () => {
    const ct = await encrypt('hello secret', 'pw');
    const src = `<<<V type="text/plain" encoding="base64 age" title="Vault"\n${b64(ct)}\nV\n`;
    const registry = createRegistry();
    const grants = new GrantSet();
    const node = parse(src).children[0] as ResourceNode;

    let r = await runPipeline(src, { registry, grants, handlers });
    expect(r.resources.get('0')?.result.state).toBe('locked');
    expect(r.html).not.toContain('hello secret');

    const gate = nextGate(node, registry, grants);
    expect(gate?.stage).toBe(1);
    grants.grant(node, 1, { kind: 'passphrase', value: 'wrong' });
    r = await runPipeline(src, { registry, grants, handlers });
    expect(r.resources.get('0')?.result).toMatchObject({ state: 'locked', error: 'key-rejected' });

    expect(nextGate(node, registry, grants)?.stage).toBe(1); // rejected grant was revoked
    grants.grant(node, 1, { kind: 'passphrase', value: 'pw' });
    r = await runPipeline(src, { registry, grants, handlers });
    expect(r.resources.get('0')?.result.state).toBe('decoded');
    expect(r.html).toContain('hello secret');
  });
});

describe('browser uri policy', () => {
  const src = '<<<U type="image/png" encoding="uri"\nhttps://example.org/x.png\nU\n';
  const fakeFetch = (body: string) =>
    vi.fn<FetchLike>(() => Promise.resolve(new Response(body, { headers: { 'content-type': 'text/html' } })));

  it('is locked by default and never fetches', async () => {
    const f = fakeFetch('<b>x</b>');
    const uriPolicy = createBrowserUriPolicy({ origins: () => new Set(), fetch: f });
    const r = await runPipeline(src, { registry: createRegistry(), grants: new GrantSet(), handlers, uriPolicy });
    expect(r.resources.get('0')?.result.state).toBe('locked');
    expect(f).not.toHaveBeenCalled();
  });

  it('fetches for allowed origins and ignores Content-Type', async () => {
    const uriPolicy = createBrowserUriPolicy({ origins: () => new Set(['https://example.org']), fetch: fakeFetch('<b>x</b>') });
    const r = await runPipeline(src, { registry: createRegistry(), grants: new GrantSet(), handlers, uriPolicy });
    expect(r.resources.get('0')?.result.state).toBe('decoded');
    expect(r.html).toContain('data:image/png;base64,');
    expect(r.html).not.toContain('<b>');
  });

  it('fetches for a per-resource grant; relative references fail', async () => {
    const uriPolicy = createBrowserUriPolicy({ origins: () => new Set(), fetch: fakeFetch('x') });
    const grants = new GrantSet();
    grants.grant(parse(src).children[0] as ResourceNode, 0);
    let r = await runPipeline(src, { registry: createRegistry(), grants, handlers, uriPolicy });
    expect(r.resources.get('0')?.result.state).toBe('decoded');

    const rel = '<<<U type="image/png" encoding="uri"\nlogo.png\nU\n';
    const g2 = new GrantSet();
    g2.grant(parse(rel).children[0] as ResourceNode, 0);
    r = await runPipeline(rel, { registry: createRegistry(), grants: g2, handlers, uriPolicy });
    expect(r.resources.get('0')?.result.state).toBe('failed');
  });

  it('caps the body while streaming', async () => {
    const uriPolicy = createBrowserUriPolicy({
      origins: () => new Set(['https://example.org']),
      fetch: fakeFetch('x'.repeat(4096)),
      maxBytes: 1024,
    });
    const r = await runPipeline(src, { registry: createRegistry(), grants: new GrantSet(), handlers, uriPolicy });
    expect(r.resources.get('0')?.result).toMatchObject({ state: 'failed', error: 'limit-exceeded' });
  });

  it('supports PermissionPolicy wildcards, explicit http://localhost, and informative network errors', async () => {
    const policy = createPermissionPolicy({
      allowOrigins: ['https://*.example.org', 'http://localhost:4321'],
      logLevel: 'silent',
    });
    const okFetch = fakeFetch('ok-bytes');
    const uriPolicy = createBrowserUriPolicy({ policy: () => policy, fetch: okFetch });

    const localSrc = '<<<U type="text/plain" encoding="uri"\nhttp://localhost:4321/data.txt\nU\n';
    const r1 = await runPipeline(localSrc, { registry: createRegistry(), grants: new GrantSet(), handlers, uriPolicy });
    expect(r1.resources.get('0')?.result.state).toBe('decoded');

    const failFetch = vi.fn<FetchLike>(() => Promise.reject(new TypeError('Failed to fetch')));
    const failPolicy = createBrowserUriPolicy({ policy: () => policy, fetch: failFetch });
    const subSrc = '<<<U type="text/plain" encoding="uri"\nhttps://cdn.example.org/x.txt\nU\n';
    const r2 = await runPipeline(subSrc, { registry: createRegistry(), grants: new GrantSet(), handlers, uriPolicy: failPolicy });
    expect(r2.resources.get('0')?.result.state).toBe('failed');
    expect(r2.resources.get('0')?.result.detail).toContain('CORS');
    expect(r2.diagnostics[0]?.message).toContain('Content-Security-Policy');
  });
});

describe('save plan (§6.2, H.4)', () => {
  it('never defaults to an active extension', async () => {
    const src = '<<<H type="text/html" filename="page.html"\n<b>x</b>\nH\n';
    const r = await runPipeline(src, { registry: createRegistry(), grants: new GrantSet(), handlers });
    const entry = r.resources.get('0');
    if (!entry) throw new Error('missing resource');
    expect(planSave(entry, 'decoded')).toMatchObject({ name: 'page.bin', requested: 'page.html' });
    expect(planSave(entry, 'raw')).toMatchObject({ name: 'page.txt' });
  });
  it('locked resources cannot be saved decoded', async () => {
    const src = '<<<U type="image/png" encoding="uri"\nhttps://example.org/x\nU\n';
    const r = await runPipeline(src, { registry: createRegistry(), grants: new GrantSet(), handlers });
    const entry = r.resources.get('0');
    if (!entry) throw new Error('missing resource');
    expect(planSave(entry, 'decoded')).toBeNull();
    expect(planSave(entry, 'raw')?.bytes.length).toBeGreaterThan(0);
  });
});
describe('document stylesheets (style.md)', () => {
  it('are collected, offered as a toggle and scoped to the document', async () => {
    const src = '<<<S type="text/css" rel="stylesheet" md2-group="Theme" title="Dark"\n:root{color:#ddd}\nS\n# Hi\n';
    const r = await runPipeline(src, { registry: createRegistry(), grants: new GrantSet(), handlers });
    expect(r.styles.groups[0]).toMatchObject({ name: 'Theme', kind: 'toggle' });
    expect(r.html).not.toContain('#ddd');
    const css = composeCascade({ author: appliedSheets(r.styles, new Map()) });
    expect(css).toContain('@scope (md2-document[data-m2-root]) {\n:scope{color:#ddd}\n}');
  });
});

describe('launchQueue file handling', () => {
  it('opens a file handle directly when readable', async () => {
    const handle = {
      kind: 'file',
      name: 'notes.md',
      getFile: async () => new File(['# Hello'], 'notes.md', { type: 'text/markdown' }),
    } as unknown as FileSystemFileHandle;

    const doc = await fromLaunchHandle(handle);
    expect(doc).toMatchObject({ name: 'notes.md', text: '# Hello', handle });
  });

  it('retries via requestPermission when getFile throws NotAllowedError', async () => {
    let granted = false;
    const requestPermission = vi.fn(async () => {
      granted = true;
      return 'granted' as PermissionState;
    });
    const handle = {
      kind: 'file',
      name: 'notes.md',
      getFile: async () => {
        if (!granted) throw new DOMException('Permission denied', 'NotAllowedError');
        return new File(['# Granted'], 'notes.md', { type: 'text/markdown' });
      },
      requestPermission,
    } as unknown as FileSystemFileHandle;

    const doc = await fromLaunchHandle(handle);
    expect(requestPermission).toHaveBeenCalledWith({ mode: 'read' });
    expect(doc).toMatchObject({ name: 'notes.md', text: '# Granted', handle });
  });

  it('rejects when permission is denied and ignores directory handles', async () => {
    const denied = {
      kind: 'file',
      name: 'secret.md',
      getFile: async () => {
        throw new DOMException('Permission denied', 'NotAllowedError');
      },
      requestPermission: async () => 'denied' as PermissionState,
    } as unknown as FileSystemFileHandle;
    await expect(fromLaunchHandle(denied)).rejects.toThrow('Permission denied');

    const dir = { kind: 'directory', name: 'docs' } as unknown as FileSystemDirectoryHandle;
    await expect(fromLaunchHandle(dir)).resolves.toBeNull();
  });

  it('opens .md2 files from launchQueue', async () => {
    const handle = {
      kind: 'file',
      name: 'report.md2',
      getFile: async () => new File(['<<<X type="text/plain"\nhi\nX\n'], 'report.md2', { type: 'text/markdown' }),
    } as unknown as FileSystemFileHandle;

    const doc = await fromLaunchHandle(handle);
    expect(doc).toMatchObject({ name: 'report.md2', text: '<<<X type="text/plain"\nhi\nX\n', handle });
  });
});

describe('file associations and md2 save extension', () => {
  it('registers .md, .md2, and .markdown in the web app manifest', () => {
    const manifestPath = fileURLToPath(new URL('../public/manifest.webmanifest', import.meta.url));
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      file_handlers: Array<{ accept: Record<string, string[]> }>;
    };
    const exts = manifest.file_handlers[0]?.accept['text/markdown'] ?? [];
    expect(exts).toEqual(expect.arrayContaining(['.md', '.md2', '.markdown']));
  });

  it('suggests .md2 when Markdown2 features are used and keeps .md otherwise', () => {
    expect(suggestedSaveName('untitled.md', false)).toBe('untitled.md');
    expect(suggestedSaveName('untitled.md2', false)).toBe('untitled.md');
    expect(suggestedSaveName('untitled.md', true)).toBe('untitled.md2');
    expect(suggestedSaveName('notes.md', true)).toBe('notes.md2');
    expect(suggestedSaveName('notes.markdown', true)).toBe('notes.md2');
    expect(suggestedSaveName('notes.md2', true)).toBe('notes.md2');
    expect(suggestedSaveName('notes.md2', false)).toBe('notes.md2');
    expect(suggestedSaveName('notes', true)).toBe('notes.md2');
    expect(saveFileTypes(true)[0]?.accept?.['text/markdown']).toEqual(['.md2']);
    expect(saveFileTypes(false)[0]?.accept?.['text/markdown']).toEqual(['.md', '.markdown']);
  });

  it('prompts with .md2 when saving a .md handle that gained Markdown2 features', async () => {
    const makeHandle = (name: string) => {
      const write = vi.fn(async () => undefined);
      const close = vi.fn(async () => undefined);
      const handle = {
        kind: 'file',
        name,
        createWritable: vi.fn(async () => ({ write, close })),
      } as unknown as FileSystemFileHandle;
      return { handle, write, close };
    };

    const mdHandle = makeHandle('notes.md');
    const md2Handle = makeHandle('notes.md2');
    const showSaveFilePicker = vi.fn(async () => md2Handle.handle);
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { showSaveFilePicker };

    try {
      // Plain markdown reuses the existing .md handle directly without prompting.
      const r1 = await saveDocument('# Plain\n', 'notes.md', mdHandle.handle);
      expect(r1).toEqual({ kind: 'file', handle: mdHandle.handle });
      expect(showSaveFilePicker).not.toHaveBeenCalled();
      expect(mdHandle.write).toHaveBeenCalledWith('# Plain\n');

      // Adding md2 features to a .md handle prompts for a .md2 save location.
      const md2Text = '# Rich\n\n<<<NOTE type="text/plain"\nhi\nNOTE\n';
      const r2 = await saveDocument(md2Text, 'notes.md', mdHandle.handle);
      expect(showSaveFilePicker).toHaveBeenCalledWith({
        suggestedName: 'notes.md2',
        types: saveFileTypes(true),
      });
      expect(r2).toEqual({ kind: 'file', handle: md2Handle.handle });
      expect(md2Handle.write).toHaveBeenCalledWith(md2Text);

      // Saving again with the .md2 handle writes directly without re-prompting.
      showSaveFilePicker.mockClear();
      const r3 = await saveDocument(md2Text, 'notes.md2', md2Handle.handle);
      expect(r3).toEqual({ kind: 'file', handle: md2Handle.handle });
      expect(showSaveFilePicker).not.toHaveBeenCalled();

      // Explicit Save As prompts even when a matching handle exists.
      await saveDocument(md2Text, 'notes.md2', md2Handle.handle, { forceSaveAs: true });
      expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });
});