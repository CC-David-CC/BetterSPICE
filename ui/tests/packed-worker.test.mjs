// A ticketed result still arrives, byte for byte, when the inflating worker (inflate.worker.ts) cannot start: the page
// inflates the pieces itself, as it does where there is no worker at all. Own file: packed.ts keeps its worker choice
// for the life of the process. Run: node --test ui/tests/packed-worker.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';

// a page with a Worker that fails to load, as a blocked or missing worker script does: onerror, never an answer
globalThis.window = globalThis;
globalThis.Worker = class { constructor() { setTimeout(() => this.onerror?.({}), 5); } postMessage(_m, tr) { for (const b of tr ?? []) structuredClone(b, { transfer: [b] }); } };
const { fetchTicketed } = await import('../src/agent/packed.ts');

const BLOCK = 4 << 20;
function bsz1(raw) {
  const blocks = [];
  for (let o = 0; o < raw.length; o += BLOCK) blocks.push(raw.subarray(o, Math.min(raw.length, o + BLOCK)));
  const zs = blocks.map(b => deflateRawSync(b, { level: 1 }));
  const out = new Uint8Array(12 + 8 * blocks.length + zs.reduce((n, z) => n + z.length, 0)), dv = new DataView(out.buffer);
  out.set([0x42, 0x53, 0x5a, 0x31]); dv.setUint32(4, blocks.length, true); dv.setUint32(8, 1500, true);
  let at = 12 + 8 * blocks.length;
  blocks.forEach((b, k) => { dv.setUint32(12 + 8 * k, b.length, true); dv.setUint32(16 + 8 * k, zs[k].length, true); out.set(zs[k], at); at += zs[k].length; });
  return out.buffer;
}

test('a worker that fails to start does not fail the result', async () => {
  const whole = new Uint8Array(2 * BLOCK + 99).map((_, i) => (i * 7) & 255);
  const t = new ArrayBuffer(24), dv = new DataView(t);
  new Uint8Array(t).set([0x42, 0x53, 0x50, 0x43]); dv.setUint32(4, 1, true); dv.setBigUint64(8, 3n, true); dv.setBigUint64(16, BigInt(whole.length), true);
  const got = await fetchTicketed(t, async (id, o, len, z) => (z ? bsz1(whole.subarray(o, o + len)) : whole.slice(o, o + len).buffer), 3 * BLOCK, { z: true });
  assert.deepEqual(new Uint8Array(got), whole);
});
