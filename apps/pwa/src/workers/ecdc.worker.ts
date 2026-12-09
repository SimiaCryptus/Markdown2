import { EcdcInstance, type EcdcTrainOptions } from '../ecdc-wasm.js';

type WorkerRequest =
  | { id: number; op: 'init'; wasmUrl: string }
  | { id: number; op: 'encode'; modelKey: string; modelBytes: Uint8Array; plainBytes: Uint8Array }
  | { id: number; op: 'decode'; modelKey: string; modelBytes: Uint8Array; bitstream: Uint8Array; expectedLen: number }
  | { id: number; op: 'train'; corpusBytes: Uint8Array; opts?: EcdcTrainOptions };

let instancePromise: Promise<EcdcInstance> | null = null;
let queue: Promise<void> = Promise.resolve();

function post(msg: unknown, transfer?: Transferable[]): void {
  (self as unknown as Worker).postMessage(msg, transfer ?? []);
}

async function handle(req: WorkerRequest): Promise<void> {
  try {
    if (req.op === 'init') {
      instancePromise = EcdcInstance.fromUrl(req.wasmUrl);
      await instancePromise;
      post({ id: req.id, ok: true });
      return;
    }
    if (instancePromise === null) throw new Error('ecdc worker not initialized');
    const inst = await instancePromise;
    if (req.op === 'encode') {
      const bitstream = inst.encode(req.modelKey, req.modelBytes, req.plainBytes);
      post({ id: req.id, ok: true, bytes: bitstream }, [bitstream.buffer]);
      return;
    }
    if (req.op === 'decode') {
      const bytes = inst.decode(req.modelKey, req.modelBytes, req.bitstream, req.expectedLen);
      post({ id: req.id, ok: true, bytes }, [bytes.buffer]);
      return;
    }
    const codecBytes = inst.train(req.corpusBytes, req.opts);
    post({ id: req.id, ok: true, bytes: codecBytes }, [codecBytes.buffer]);
  } catch (e) {
    post({ id: req.id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}

self.addEventListener('message', (ev: MessageEvent<WorkerRequest>) => {
  queue = queue.then(() => handle(ev.data));
});
