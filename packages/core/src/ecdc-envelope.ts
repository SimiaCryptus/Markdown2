import { DecodeError } from './decoders.js';
import { effectiveRel } from './rel.js';
import { collectResources, typeEssence, type ResolvedNode } from './runtime.js';

/** Magic bytes "M2EC" identifying a Markdown2 ecdc payload envelope. */
export const M2EC_MAGIC = new Uint8Array([0x4d, 0x32, 0x45, 0x43]);
export const M2EC_VERSION = 1;
export const M2EC_FLAG_LENGTH_DECLARED = 0x01;
export const M2EC_FLAG_HAS_CRC32 = 0x02;
const M2EC_KNOWN_FLAGS = M2EC_FLAG_LENGTH_DECLARED | M2EC_FLAG_HAS_CRC32;
const MAX_MODEL_REF_LEN = 256;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

/** Standard IEEE 802.3 CRC-32 checksum. */
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) {
    c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface M2ecEnvelope {
  version: number;
  flags: number;
  modelRef: string;
  expectedLen: number;
  uncompressedCrc32: number;
  bitstream: Uint8Array;
}

export interface EncodeM2ecParams {
  modelRef: string;
  expectedLen: number;
  uncompressedCrc32: number;
  bitstream: Uint8Array;
}

/**
 * Wrap a raw `ecdc` LengthDeclared bitstream into a self-describing `M2EC` v1
 * binary envelope containing model reference, exact byte length, and CRC-32.
 */
export function encodeM2ecEnvelope(params: EncodeM2ecParams): Uint8Array {
  const refBytes = new TextEncoder().encode(params.modelRef);
  if (refBytes.length === 0 || refBytes.length > MAX_MODEL_REF_LEN) {
    throw new DecodeError(`invalid ecdc modelRef length (${refBytes.length})`);
  }
  if (!Number.isInteger(params.expectedLen) || params.expectedLen < 0 || params.expectedLen > 0xffffffff) {
    throw new DecodeError(`invalid ecdc expectedLen (${params.expectedLen})`);
  }
  const headerLen = 16 + refBytes.length;
  const out = new Uint8Array(headerLen + params.bitstream.length);
  out.set(M2EC_MAGIC, 0);
  out[4] = M2EC_VERSION;
  out[5] = M2EC_FLAG_LENGTH_DECLARED | M2EC_FLAG_HAS_CRC32;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint16(6, refBytes.length, true);
  out.set(refBytes, 8);
  view.setUint32(8 + refBytes.length, params.expectedLen >>> 0, true);
  view.setUint32(12 + refBytes.length, params.uncompressedCrc32 >>> 0, true);
  out.set(params.bitstream, headerLen);
  return out;
}

/**
 * Parse and strictly validate an `M2EC` v1 binary envelope.
 * Rejects EOS mode (flag bit 0 must be set) and missing CRC-32 to guarantee
 * bounded memory allocation and fail-closed integrity checks before WASM decode.
 */
export function decodeM2ecEnvelope(input: Uint8Array): M2ecEnvelope {
  if (input.length < 16) throw new DecodeError('ecdc envelope truncated');
  for (let i = 0; i < 4; i++) {
    if (input[i] !== M2EC_MAGIC[i]) throw new DecodeError('invalid ecdc envelope magic (expected M2EC)');
  }
  const version = input[4] ?? 0;
  if (version !== M2EC_VERSION) throw new DecodeError(`unsupported ecdc envelope version ${version}`);
  const flags = input[5] ?? 0;
  if ((flags & ~M2EC_KNOWN_FLAGS) !== 0)
    throw new DecodeError(`unsupported ecdc envelope flags 0x${flags.toString(16)}`);
  if ((flags & M2EC_FLAG_LENGTH_DECLARED) === 0) {
    throw new DecodeError('ecdc EOS mode is disallowed for untrusted decoding (LENGTH_DECLARED required)');
  }
  if ((flags & M2EC_FLAG_HAS_CRC32) === 0) {
    throw new DecodeError('ecdc envelope missing required CRC-32 flag');
  }
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const refLen = view.getUint16(6, true);
  if (refLen === 0 || refLen > MAX_MODEL_REF_LEN || input.length < 16 + refLen) {
    throw new DecodeError('ecdc envelope modelRef out of bounds');
  }
  let modelRef: string;
  try {
    modelRef = new TextDecoder('utf-8', { fatal: true }).decode(input.subarray(8, 8 + refLen));
  } catch {
    throw new DecodeError('ecdc envelope modelRef is not valid UTF-8', 'invalid-utf-8');
  }
  const expectedLen = view.getUint32(8 + refLen, true);
  const uncompressedCrc32 = view.getUint32(12 + refLen, true);
  const bitstream = input.subarray(16 + refLen);
  return { version, flags, modelRef, expectedLen, uncompressedCrc32, bitstream };
}

export interface EmbeddedCodec {
  nodeId: string;
  token: string | null;
  title?: string;
  bytes: Uint8Array;
}

/** Collect all decoded `rel="codec"` (`application/vnd.ecdc`) resources from a resolved document. */
export function collectCodecs(nodes: readonly ResolvedNode[]): EmbeddedCodec[] {
  const out: EmbeddedCodec[] = [];
  for (const r of collectResources(nodes)) {
    if (effectiveRel(r.node.rel) !== 'codec') continue;
    if (r.result.state !== 'decoded' || r.result.bytes === undefined) continue;
    const essence = typeEssence(r.node.resource.type);
    if (essence !== 'application/vnd.ecdc' && essence !== 'application/octet-stream') continue;
    const title = r.node.resource.attributes.get('title');
    out.push({
      nodeId: r.node.id,
      token: r.node.token,
      ...(title !== undefined ? { title } : {}),
      bytes: r.result.bytes,
    });
  }
  return out;
}
