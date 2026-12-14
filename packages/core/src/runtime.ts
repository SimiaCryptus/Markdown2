import { ByteQuota, DecoderRegistry, type UriPolicy } from './decoders.js';
import {
  canonicalizeUri,
  extractMarkdownFragment,
  lastHeadingLevel,
  minHeadingLevel,
  shiftMarkdownHeadings,
  splitUriFragment,
} from './fragment.js';
import { parse } from './parser.js';
import { effectiveRel } from './rel.js';
import { decodeResource, GrantSet, type StateResult } from './state.js';
import {
  DEFAULT_LIMITS,
  type Diagnostic,
  type Document,
  type Limits,
  type ProseNode,
  type ResourceNode,
} from './types.js';

export const DID_YOU_MEAN: Readonly<Record<string, string>> = {
  'image/jpg': 'image/jpeg',
  'text/json': 'application/json',
  'image/svg': 'image/svg+xml',
  'text/yaml': 'application/yaml',
  'application/x-yaml': 'application/yaml',
  'text/x-markdown': 'text/markdown',
  'text/mermaid': 'text/vnd.mermaid',
  'text/x-graphviz': 'text/vnd.graphviz',
  'text/graphviz': 'text/vnd.graphviz',
  'application/geojson': 'application/geo+json',
  'application/vnd.geo+json': 'application/geo+json',
  'text/tartlet': 'text/vnd.tartlet',
  'text/x-tartlet': 'text/vnd.tartlet',
  'text/datacalc': 'text/vnd.datacalc',
  'text/x-datacalc': 'text/vnd.datacalc',
  'application/datacalc+json': 'application/vnd.datacalc+json',
  'text/rts': 'text/vnd.rts',
  'text/x-rts': 'text/vnd.rts',
  'text/observatory': 'text/vnd.rts',
  'text/r': 'text/vnd.rts',
  'text/x-r': 'text/vnd.rts',
  'text/interview': 'text/vnd.interview',
  'text/x-interview': 'text/vnd.interview',
  'application/interview+json': 'application/vnd.cognotik.interview+json',
};

/** Media type essence; comparison stays exact, no content is inspected. */
export function typeEssence(type: string | undefined): string | undefined {
  return type?.split(';')[0]?.trim().toLowerCase();
}

export interface ResolvedResource {
  kind: 'resource';
  node: ResourceNode;
  result: StateResult;
  /** Present for decoded text/markdown resources. */
  children?: ResolvedNode[];
  /** Canonical resolved URI for `uri`-encoded resources. */
  originUri?: string;
  fallback?: Fallback;
}
export type ResolvedNode = ProseNode | ResolvedResource;

export interface Fallback {
  label: string | undefined;
  type: string | undefined;
  encoding: string;
  state: StateResult['state'];
  error?: string;
  size: number;
  suggestion?: string;
}

export interface ResolveOptions {
  registry?: DecoderRegistry;
  grants?: GrantSet;
  uriPolicy?: UriPolicy;
  /** Optional upfront key resolver (e.g. from `PermissionPolicy.keysFor`). */
  resolveKeys?: (node: ResourceNode, stage: number, decoderId: string) => readonly unknown[];
  limits?: Partial<Limits>;
  /** Exact type strings that have a handler. */
  handledTypes?: ReadonlySet<string>;
  signal?: AbortSignal;
  /** Sink for diagnostics raised while resolving (nested parses, rejected keys, decode errors). */
  diagnostics?: Diagnostic[];
  /** Decoded-size quota. Pass one to share it with later consumers such as stylesheet `data:` URLs. */
  quota?: ByteQuota;
  /** Base URI of the root document for resolving relative `uri` inclusions and cycle detection. */
  baseUri?: string;
}
/**
 * Handler lookup (spec-issues #10): compare the lower-cased essence for
 * case-insensitivity per RFC 6838. No content is inspected.
 */
export function hasHandler(handled: ReadonlySet<string>, type: string | undefined): boolean {
  const essence = typeEssence(type);
  if (essence === undefined) return false;
  for (const t of handled) if (typeEssence(t) === essence) return true;
  return false;
}

export function fallbackFor(node: ResourceNode, result: StateResult): Fallback {
  const essence = typeEssence(node.resource.type);
  // Own keys only: a type such as "constructor" must not hit Object.prototype.
  const suggestion = essence !== undefined && Object.hasOwn(DID_YOU_MEAN, essence) ? DID_YOU_MEAN[essence] : undefined;
  return {
    label: node.resource.attributes.get('title') ?? node.resource.attributes.get('filename'),
    type: node.resource.type,
    encoding: node.resource.encoding.join(' '),
    state: result.state,
    ...(result.error ? { error: result.error } : {}),
    size: result.bytes?.length ?? node.resource.payload.length,
    ...(suggestion ? { suggestion } : {}),
  };
}

export async function resolveDocument(doc: Document, opts: ResolveOptions = {}): Promise<ResolvedNode[]> {
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const ctx = {
    registry: opts.registry ?? new DecoderRegistry(),
    grants: opts.grants ?? new GrantSet(),
    quota: opts.quota ?? new ByteQuota(limits.maxDecodedBytes),
    counter: { resources: doc.children.filter((c) => c.kind === 'resource').length },
  };
  const handled = opts.handledTypes ?? new Set(['text/markdown']);
  const sink = opts.diagnostics;
  const report = (node: ResourceNode, code: Diagnostic['code'], message: string) =>
    sink?.push({ code, message, line: node.startLine, nodeId: node.id });

  const codecMap = new Map<string, Uint8Array>();
  const resolveCodec = (ref: string): Promise<Uint8Array | undefined> => {
    const key = ref.startsWith('res:') ? ref.slice(4) : ref;
    return Promise.resolve(codecMap.get(key));
  };

  const computeHeadingOffset = (
    attrVal: string | undefined,
    text: string,
    priorNodes: readonly ResolvedNode[],
  ): number => {
    if (attrVal === undefined) return 0;
    const trimmed = attrVal.trim().toLowerCase();
    if (trimmed === 'auto') {
      const parentLevel = lastHeadingLevel(priorNodes);
      const childMin = minHeadingLevel(text);
      if (parentLevel === 0 || childMin === null) return 0;
      return Math.max(0, parentLevel + 1 - childMin);
    }
    const n = Number.parseInt(trimmed, 10);
    return Number.isFinite(n) ? Math.max(-5, Math.min(5, n)) : 0;
  };

  const walk = async (
    d: Document,
    depth: number,
    baseUri: string | undefined,
    ancestorUris: ReadonlySet<string>,
  ): Promise<ResolvedNode[]> => {
    const out: ResolvedNode[] = [];
    for (const child of d.children) {
      if (child.kind === 'prose') {
        out.push(child);
        continue;
      }

      const isUri = child.resource.encoding[0] === 'uri';
      const rawUriPayload = isUri ? new TextDecoder().decode(child.resource.payload).trim() : undefined;
      let result: StateResult;

      // Detect direct or indirect URI inclusion cycles before fetching.
      if (isUri && rawUriPayload !== undefined && !child.structuralError) {
        const targetCanonical = canonicalizeUri(rawUriPayload, baseUri);
        if (targetCanonical !== '' && ancestorUris.has(targetCanonical)) {
          result = {
            state: 'failed',
            error: 'include-cycle',
            detail: `Inclusion cycle detected for ${targetCanonical}`,
          };
          report(child, 'include-cycle', result.detail ?? 'Inclusion cycle detected');
          const entry: ResolvedResource = {
            kind: 'resource',
            node: child,
            result,
            fallback: fallbackFor(child, result),
          };
          out.push(entry);
          continue;
        }
      }

      result = await decodeResource(child, {
        ...ctx,
        ...(opts.uriPolicy ? { uriPolicy: opts.uriPolicy } : {}),
        ...(baseUri !== undefined ? { baseUri } : {}),
        resolveCodec,
        ...(opts.resolveKeys ? { resolveKeys: opts.resolveKeys } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      const entry: ResolvedResource = {
        kind: 'resource',
        node: child,
        result,
        ...(result.resolvedUri !== undefined ? { originUri: result.resolvedUri } : {}),
      };
      if (result.error === 'key-rejected') {
        report(
          child,
          'key-rejected',
          result.detail
            ? `Key rejected (${result.detail}); resource remains locked`
            : 'Key rejected; resource remains locked',
        );
      } else if (result.state === 'failed' && !child.structuralError && result.error) {
        report(
          child,
          result.error,
          result.detail ? `Decoding failed (${result.error}): ${result.detail}` : `Decoding failed: ${result.error}`,
        );
      }

      // Register decoded rel="codec" resources so subsequent ecdc resources in this document can reference res:<token|id>.
      if (result.state === 'decoded' && result.bytes !== undefined && effectiveRel(child.rel) === 'codec') {
        codecMap.set(child.id, result.bytes);
        if (child.token !== null) codecMap.set(child.token, result.bytes);
      }

      if (result.state === 'decoded' && typeEssence(child.resource.type) === 'text/markdown') {
        const finalCanonical =
          result.resolvedUri !== undefined ? canonicalizeUri(result.resolvedUri, baseUri) : undefined;
        if (finalCanonical !== undefined && ancestorUris.has(finalCanonical)) {
          result = {
            state: 'failed',
            error: 'include-cycle',
            detail: `Inclusion cycle detected after redirect to ${finalCanonical}`,
          };
          entry.result = result;
          report(child, 'include-cycle', result.detail ?? 'Inclusion cycle detected');
        } else if (depth + 1 > limits.maxDepth) {
          result = { state: 'failed', error: 'limit-exceeded' };
          entry.result = result;
          report(child, 'limit-exceeded', 'Nesting depth limit exceeded');
        } else {
          let text: string | undefined;
          try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(result.bytes);
          } catch {
            entry.result = { state: 'failed', error: 'invalid-utf-8' };
            report(child, 'invalid-utf-8', 'Nested text/markdown is not valid UTF-8');
          }
          if (text !== undefined) {
            const explicitFrag = child.resource.attributes.get('md2-fragment');
            const uriFrag = rawUriPayload !== undefined ? splitUriFragment(rawUriPayload).fragment : undefined;
            const fragment = explicitFrag ?? uriFrag;
            if (fragment !== undefined && fragment !== '') {
              const extracted = extractMarkdownFragment(text, fragment);
              if (extracted === null) {
                entry.result = {
                  state: 'failed',
                  error: 'fragment-not-found',
                  detail: `Fragment "#${fragment}" not found in included document`,
                };
                report(child, 'fragment-not-found', entry.result.detail ?? 'Fragment not found');
                text = undefined;
              } else {
                text = extracted;
              }
            }
          }
          if (text !== undefined) {
            const offset = computeHeadingOffset(child.resource.attributes.get('md2-heading-offset'), text, out);
            if (offset !== 0) text = shiftMarkdownHeadings(text, offset);
            const nested = parse(text, { idPrefix: `${child.id}/`, limits, counter: ctx.counter });
            sink?.push(...nested.diagnostics);
            const nextAncestors = new Set(ancestorUris);
            if (finalCanonical !== undefined && finalCanonical !== '') nextAncestors.add(finalCanonical);
            entry.children = await walk(nested, depth + 1, result.resolvedUri ?? baseUri, nextAncestors);
          }
        }
      }
      if (entry.result.state !== 'decoded' || !hasHandler(handled, child.resource.type)) {
        entry.fallback = fallbackFor(child, entry.result);
      }
      out.push(entry);
    }
    return out;
  };
  const rootAncestors = new Set<string>();
  if (opts.baseUri !== undefined && opts.baseUri !== '') {
    rootAncestors.add(canonicalizeUri(opts.baseUri));
  }
  return walk(doc, 0, opts.baseUri, rootAncestors);
}
/** Flatten a resolved tree into its resource entries, depth first. */
export function collectResources(nodes: readonly ResolvedNode[]): ResolvedResource[] {
  const out: ResolvedResource[] = [];
  for (const n of nodes) {
    if (n.kind !== 'resource') continue;
    out.push(n);
    if (n.children) out.push(...collectResources(n.children));
  }
  return out;
}
