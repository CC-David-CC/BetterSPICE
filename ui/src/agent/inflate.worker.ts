// Inflates a compressed piece of a big result (packed.ts inflatePiece) off the page's main thread: the window stays
// responsive while hundreds of megabytes come in, and the next piece is fetched meanwhile.
import { inflatePiece, zRawLength } from './packed';

self.onmessage = async (e: MessageEvent<{ id: number; buf: ArrayBuffer }>) => {
  const { id, buf } = e.data;
  try {
    const out = new Uint8Array(zRawLength(buf));
    const t0 = performance.now();
    const n = await inflatePiece(buf, out, 0);
    (self as unknown as Worker).postMessage({ id, out: out.buffer, n, ms: performance.now() - t0 }, [out.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, err: String((err as Error)?.message ?? err) });
  }
};
// up: pieces are sent only after this (packed.ts worker())
(self as unknown as Worker).postMessage({ ready: true });
