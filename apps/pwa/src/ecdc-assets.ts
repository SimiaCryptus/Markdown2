import ecdcWasmUrl from '@ecdc/web/ecdc.wasm?url';
import mdHuffmanUrl from '@ecdc/library/markov-markdown-huffman/markov-markdown-huffman.ecdc?url';
import mdArithUrl from '@ecdc/library/markov-markdown-arith/markov-markdown-arith.ecdc?url';
import { EcdcWorkerClient, type EcdcBuiltinModel } from './ecdc-client.js';

export const ECDC_BUILTIN_MODELS: readonly EcdcBuiltinModel[] = [
  {
    ref: 'builtin:markdown-huffman',
    label: 'Markdown · Order-2 Fuzzy Huffman (fast)',
    url: mdHuffmanUrl,
  },
  {
    ref: 'builtin:markdown-arith',
    label: 'Markdown · Order-2 Arithmetic (compact)',
    url: mdArithUrl,
  },
];

let sharedClient: EcdcWorkerClient | null = null;

export function getSharedEcdcClient(): EcdcWorkerClient {
  if (sharedClient === null) sharedClient = new EcdcWorkerClient(ecdcWasmUrl);
  return sharedClient;
}
