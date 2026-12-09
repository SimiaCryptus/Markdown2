/**
 * Low-level wrapper for `entropy-codec` (`ecdc.wasm`).
 *
 * Works in both Web Workers (browser) and Node/Vitest. Enforces:
 * - LengthDeclared mode (`use_eos = 0`) only — avoids EOS infinite-loop/OOM hazards.
 * - LRU codec handle eviction (`ecdc_wasm_free_codec`) to bound WASM heap.
 * - Safe alloc/dealloc in `finally` blocks.
 */

interface EcdcWasmExports {
  memory: WebAssembly.Memory;
  ecdc_wasm_alloc(len: number): number;
  ecdc_wasm_dealloc(ptr: number, len: number): void;
  ecdc_wasm_result_ptr(): number;
  ecdc_wasm_result_len(): number;
  ecdc_wasm_error_ptr(): number;
  ecdc_wasm_error_len(): number;
  ecdc_wasm_load_codec(ptr: number, len: number): number;
  ecdc_wasm_save_codec(handle: number): number;
  ecdc_wasm_free_codec(handle: number): void;
  ecdc_wasm_train(
    corpusPtr: number,
    corpusLen: number,
    order: number,
    maxStates: number,
    alphabetId: number,
    strategyId: number,
    framingId: number,
  ): number;
  ecdc_wasm_encode(handle: number, inPtr: number, inLen: number, useEos: number): number;
  ecdc_wasm_decode(handle: number, inPtr: number, inLen: number, expectedLen: number, useEos: number): number;
}

export interface EcdcTrainOptions {
  order?: number;
  maxStates?: number;
  /** 0 = CanonicalHuffman (default), 3 = Arithmetic, 4 = Range, 6 = FuzzyHuffman. */
  strategyId?: number;
}

export class EcdcInstance {
  private readonly cache = new Map<string, number>();

  private constructor(
    private readonly ex: EcdcWasmExports,
    private readonly maxCachedCodecs = 8,
  ) {}

  static async fromBytes(wasmBytes: BufferSource): Promise<EcdcInstance> {
    const res = await WebAssembly.instantiate(wasmBytes, {});
    const inst = 'instance' in res ? res.instance : res;
    return new EcdcInstance(inst.exports as unknown as EcdcWasmExports);
  }

  static async fromUrl(wasmUrl: string): Promise<EcdcInstance> {
    const resp = await fetch(wasmUrl);
    if (!resp.ok) throw new Error(`Failed to fetch ecdc.wasm (${resp.status})`);
    try {
      const { instance } = await WebAssembly.instantiateStreaming(resp.clone(), {});
      return new EcdcInstance(instance.exports as unknown as EcdcWasmExports);
    } catch {
      const bytes = await resp.arrayBuffer();
      return EcdcInstance.fromBytes(bytes);
    }
  }

  private readResult(): Uint8Array {
    const ptr = this.ex.ecdc_wasm_result_ptr();
    const len = this.ex.ecdc_wasm_result_len();
    return new Uint8Array(this.ex.memory.buffer, ptr, len).slice();
  }

  private readError(): string {
    const ptr = this.ex.ecdc_wasm_error_ptr();
    const len = this.ex.ecdc_wasm_error_len();
    return new TextDecoder().decode(new Uint8Array(this.ex.memory.buffer, ptr, len));
  }

  private withInput<T>(bytes: Uint8Array, fn: (ptr: number, len: number) => T): T {
    const len = bytes.length;
    const ptr = this.ex.ecdc_wasm_alloc(Math.max(1, len));
    try {
      if (len > 0) new Uint8Array(this.ex.memory.buffer, ptr, len).set(bytes);
      return fn(ptr, len);
    } finally {
      this.ex.ecdc_wasm_dealloc(ptr, Math.max(1, len));
    }
  }

  private ensureCodec(key: string, modelBytes: Uint8Array): number {
    const existing = this.cache.get(key);
    if (existing !== undefined) {
      // Refresh LRU order.
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing;
    }
    const handle = this.withInput(modelBytes, (ptr, len) => this.ex.ecdc_wasm_load_codec(ptr, len));
    if (handle < 0) throw new Error(`ecdc load_codec failed: ${this.readError()}`);
    if (this.cache.size >= this.maxCachedCodecs) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        const oldHandle = this.cache.get(oldestKey);
        this.cache.delete(oldestKey);
        if (oldHandle !== undefined) this.ex.ecdc_wasm_free_codec(oldHandle);
      }
    }
    this.cache.set(key, handle);
    return handle;
  }

  /** Encode raw bytes with LengthDeclared framing (`use_eos = 0`). */
  encode(modelKey: string, modelBytes: Uint8Array, plainBytes: Uint8Array): Uint8Array {
    if (plainBytes.length === 0) return new Uint8Array(0);
    const handle = this.ensureCodec(modelKey, modelBytes);
    const rc = this.withInput(plainBytes, (ptr, len) => this.ex.ecdc_wasm_encode(handle, ptr, len, 0));
    if (rc < 0) throw new Error(`ecdc encode failed: ${this.readError()}`);
    return this.readResult();
  }

  /** Decode LengthDeclared bitstream (`use_eos = 0`) to exact `expectedLen` bytes. */
  decode(modelKey: string, modelBytes: Uint8Array, bitstream: Uint8Array, expectedLen: number): Uint8Array {
    if (expectedLen === 0) return new Uint8Array(0);
    const handle = this.ensureCodec(modelKey, modelBytes);
    const rc = this.withInput(bitstream, (ptr, len) => this.ex.ecdc_wasm_decode(handle, ptr, len, expectedLen, 0));
    if (rc < 0) throw new Error(`ecdc decode failed: ${this.readError()}`);
    return this.readResult();
  }

  /**
   * Train a compact Bytes-alphabet, LengthDeclared `.ecdc` model from a corpus
   * and return its serialized `.ecdc` bytes.
   */
  train(corpusBytes: Uint8Array, opts: EcdcTrainOptions = {}): Uint8Array {
    const order = opts.order ?? 1;
    const maxStates = opts.maxStates ?? 128;
    const alphabetId = 0; // Bytes
    const strategyId = opts.strategyId ?? 0; // CanonicalHuffman
    const framingId = 0; // LengthDeclared
    const handle = this.withInput(corpusBytes, (ptr, len) =>
      this.ex.ecdc_wasm_train(ptr, len, order, maxStates, alphabetId, strategyId, framingId),
    );
    if (handle < 0) throw new Error(`ecdc train failed: ${this.readError()}`);
    try {
      const rc = this.ex.ecdc_wasm_save_codec(handle);
      if (rc < 0) throw new Error(`ecdc save_codec failed: ${this.readError()}`);
      return this.readResult();
    } finally {
      this.ex.ecdc_wasm_free_codec(handle);
    }
  }

  dispose(): void {
    for (const handle of this.cache.values()) this.ex.ecdc_wasm_free_codec(handle);
    this.cache.clear();
  }
}
