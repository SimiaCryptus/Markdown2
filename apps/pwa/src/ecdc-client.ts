import { crc32, DecodeError, decodeM2ecEnvelope, encodeM2ecEnvelope, type Decoder } from '@markdown2/core';
import type { EcdcTrainOptions } from './ecdc-wasm.js';
import { idbGet, idbSet } from './storage.js';

export interface EcdcBuiltinModel {
  ref: string;
  label: string;
  url: string;
}

export interface EcdcEngine {
  encode(modelKey: string, modelBytes: Uint8Array, plainBytes: Uint8Array): Promise<Uint8Array>;
  decode(modelKey: string, modelBytes: Uint8Array, bitstream: Uint8Array, expectedLen: number): Promise<Uint8Array>;
  train(corpusBytes: Uint8Array, opts?: EcdcTrainOptions): Promise<Uint8Array>;
}

/**
 * Browser Web Worker client for `ecdc.wasm`.
 * Enforces per-call timeouts and automatically respawns the worker if WASM traps.
 */
export class EcdcWorkerClient implements EcdcEngine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: Uint8Array) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(private readonly wasmUrl: string) {}

  private respawn(): void {
    if (this.worker !== null) {
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('ecdc worker terminated'));
    }
    this.pending.clear();
  }

  private ensureWorker(): Promise<void> {
    if (this.ready !== null) return this.ready;
    const w = new Worker(new URL('./workers/ecdc.worker.ts', import.meta.url), { type: 'module' });
    this.worker = w;
    w.addEventListener('message', (ev: MessageEvent<{ id: number; ok: boolean; bytes?: Uint8Array; error?: string }>) => {
      const entry = this.pending.get(ev.data.id);
      if (!entry) return;
      this.pending.delete(ev.data.id);
      clearTimeout(entry.timer);
      if (ev.data.ok) entry.resolve(ev.data.bytes ?? new Uint8Array(0));
      else entry.reject(new Error(ev.data.error ?? 'ecdc worker error'));
    });
    w.addEventListener('error', () => {
      this.respawn();
    });
    this.ready = this.callRaw({ op: 'init', wasmUrl: this.wasmUrl }, 10_000).then(() => undefined);
    return this.ready;
  }

  private callRaw(payload: Record<string, unknown>, timeoutMs: number): Promise<Uint8Array> {
    const w = this.worker;
    if (w === null) return Promise.reject(new Error('ecdc worker unavailable'));
    const id = this.nextId++;
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.respawn();
        reject(new Error(`ecdc operation timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      w.postMessage({ id, ...payload });
    });
  }

  async encode(modelKey: string, modelBytes: Uint8Array, plainBytes: Uint8Array): Promise<Uint8Array> {
    await this.ensureWorker();
    return this.callRaw({ op: 'encode', modelKey, modelBytes, plainBytes }, 10_000);
  }

  async decode(modelKey: string, modelBytes: Uint8Array, bitstream: Uint8Array, expectedLen: number): Promise<Uint8Array> {
    await this.ensureWorker();
    return this.callRaw({ op: 'decode', modelKey, modelBytes, bitstream, expectedLen }, 5_000);
  }

  async train(corpusBytes: Uint8Array, opts?: EcdcTrainOptions): Promise<Uint8Array> {
    await this.ensureWorker();
    return this.callRaw({ op: 'train', corpusBytes, opts }, 15_000);
  }
}

const builtinCache = new Map<string, Uint8Array>();

export async function loadBuiltinModel(models: readonly EcdcBuiltinModel[], ref: string): Promise<Uint8Array | undefined> {
  const cached = builtinCache.get(ref);
  if (cached !== undefined) return cached;
  const spec = models.find((m) => m.ref === ref);
  if (!spec) return undefined;
  const resp = await fetch(spec.url);
  if (!resp.ok) throw new DecodeError(`failed to load bundled ecdc model "${ref}" (HTTP ${resp.status})`);
  const bytes = new Uint8Array(await resp.arrayBuffer());
  builtinCache.set(ref, bytes);
  return bytes;
}

export async function cacheLocalCodec(sha256Key: string, bytes: Uint8Array): Promise<void> {
  await idbSet('codecs', sha256Key, bytes);
}

/**
 * Encode raw bytes with `ecdc` and wrap in a verified `M2EC` v1 envelope.
 */
export async function ecdcCompressEnvelope(
  engine: EcdcEngine,
  modelRef: string,
  modelBytes: Uint8Array,
  plainBytes: Uint8Array,
): Promise<Uint8Array> {
  const bitstream = await engine.encode(modelRef, modelBytes, plainBytes);
  return encodeM2ecEnvelope({
    modelRef,
    expectedLen: plainBytes.length,
    uncompressedCrc32: crc32(plainBytes),
    bitstream,
  });
}

/**
 * Create a Markdown2 `ecdc` decoder backed by an {@link EcdcEngine}.
 *
 * Security invariants:
 * - Parses and validates the `M2EC` v1 envelope (rejects EOS mode & missing CRC-32).
 * - Charges `ctx.quota.charge(expectedLen)` *before* invoking WASM (prevents zip bombs & OOM).
 * - Never performs implicit network fetches (only bundled `builtin:*`, document `res:*`, or local IndexedDB `sha256:*`).
 * - Verifies IEEE CRC-32 after decode (fails closed on silent bit corruption).
 */
export function createEcdcDecoder(engine: EcdcEngine, builtins: readonly EcdcBuiltinModel[] = []): Decoder {
  return {
    id: 'ecdc',
    position: 'any',
    async decode(input, ctx) {
      const env = decodeM2ecEnvelope(input);
      // Enforce ByteQuota BEFORE invoking WASM.
      ctx.quota.charge(env.expectedLen);

      let modelBytes: Uint8Array | undefined;
      if (env.modelRef.startsWith('builtin:')) {
        modelBytes = await loadBuiltinModel(builtins, env.modelRef);
      } else if (env.modelRef.startsWith('res:')) {
        modelBytes = await ctx.resolveCodec?.(env.modelRef);
      } else if (env.modelRef.startsWith('sha256:')) {
        modelBytes = await idbGet<Uint8Array>('codecs', env.modelRef);
      }

      if (modelBytes === undefined) {
        throw new DecodeError(`ecdc model "${env.modelRef}" is not available locally`);
      }

      const decoded = await engine.decode(env.modelRef, modelBytes, env.bitstream, env.expectedLen);
      if (decoded.length !== env.expectedLen) {
        throw new DecodeError(`ecdc decoded length mismatch (expected ${env.expectedLen}, got ${decoded.length})`);
      }
      const actualCrc = crc32(decoded);
      if (actualCrc !== env.uncompressedCrc32) {
        throw new DecodeError(
          `ecdc CRC-32 mismatch (expected 0x${env.uncompressedCrc32.toString(16)}, got 0x${actualCrc.toString(16)})`,
        );
      }
      return decoded;
    },
  };
}
