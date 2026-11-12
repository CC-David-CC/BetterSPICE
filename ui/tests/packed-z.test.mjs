// Compressed pieces of a big result (packed.rs deflate_piece, packed.ts inflatePiece / fetchTicketed): the bytes that
// arrive are the bytes that were sent, compressed or not. Run: node --test ui/tests/packed-z.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fetchTicketed, inflatePiece } from '../src/agent/packed.ts';

const BLOCK = 4 << 20;
/** A BSZ1 container as packed.rs writes it: blocks of BLOCK bytes, each raw deflate or stored (zlen 0). */
function bsz1(raw, store = () => false) {
  const blocks = [];
  for (let o = 0; o < raw.length; o += BLOCK) blocks.push(raw.subarray(o, Math.min(raw.length, o + BLOCK)));
  const zs = blocks.map((b, k) => (store(k) ? null : deflateRawSync(b, { level: 1 })));
  const body = blocks.reduce((n, b, k) => n + (zs[k] ? zs[k].length : b.length), 0);
  const out = new Uint8Array(12 + 8 * blocks.length + body), dv = new DataView(out.buffer);
  out.set([0x42, 0x53, 0x5a, 0x31]); dv.setUint32(4, blocks.length, true); dv.setUint32(8, 1500, true);
  let at = 12 + 8 * blocks.length;
  blocks.forEach((b, k) => { dv.setUint32(12 + 8 * k, b.length, true); dv.setUint32(16 + 8 * k, zs[k] ? zs[k].length : 0, true); out.set(zs[k] ?? b, at); at += (zs[k] ?? b).length; });
  return out.buffer;
}
/** Bytes like a run's result: a time axis, smooth signals and noise. */
function result(bytes) {
  const f = new Float64Array(bytes / 8);
  let x = 12345;
  for (let i = 0; i < f.length; i++) { const k = i % 4; x = (x * 1103515245 + 12345) >>> 0; f[i] = k === 0 ? i * 1e-8 : k === 1 ? Math.sin(i * 1e-3) : k === 2 ? 5 : x / 2 ** 32; }
  return new Uint8Array(f.buffer);
}
const sha = b => createHash('sha256').update(b).digest('hex');

test('a compressed piece inflates to the identical bytes (stored and deflated blocks, a short last block)', async () => {
  const raw = result(3 * BLOCK + 4096);
  const out = new Uint8Array(raw.length + 100);
  const n = await inflatePiece(bsz1(raw, k => k === 1), out, 100);
  assert.equal(n, raw.length);
  assert.equal(sha(out.subarray(100)), sha(raw));
  await assert.rejects(inflatePiece(bsz1(raw), new Uint8Array(raw.length - 1), 0), /longer than the result/);
});

function ticket(total, flags = 1) {
  const t = new ArrayBuffer(24), dv = new DataView(t);
  new Uint8Array(t).set([0x42, 0x53, 0x50, 0x43]);
  dv.setUint32(4, flags, true); dv.setBigUint64(8, 9n, true); dv.setBigUint64(16, BigInt(total), true);
  return t;
}

test('a ticketed result comes byte for byte the same, compressed, as it is, or decided by the probe', async () => {
  const whole = result(10 * BLOCK + 777);
  const ref = sha(whole);
  const serve = (slowRaw) => async (id, offset, len, z) => {
    const b = whole.slice(offset, offset + len);
    if (z) return bsz1(b);
    if (slowRaw) await new Promise(r => setTimeout(r, 30));
    return b.buffer;
  };
  for (const [z, slow, want] of [[true, false, 'all z'], [false, false, 'none'], [undefined, true, 'probe']]) {
    const stats = {};
    const got = await fetchTicketed(ticket(whole.length), serve(slow), 3 * BLOCK, { z, stats });
    assert.equal(sha(new Uint8Array(got)), ref, `identical bytes (${want})`);
    assert.equal(stats.raw, whole.length);
    if (z === true) assert.equal(stats.zPieces, stats.pieces);
    if (z === false) assert.equal(stats.zPieces, 0);
    if (z === undefined) assert.ok(stats.zPieces >= 1 && stats.decided, 'the first piece is a compressed probe: ' + stats.decided);
  }
  // an app without compressed pieces (flags 0) is never asked for them
  const stats = {};
  const got = await fetchTicketed(ticket(whole.length, 0), async (id, o, len, z) => { assert.ok(!z); return whole.slice(o, o + len).buffer; }, 3 * BLOCK, { stats });
  assert.equal(sha(new Uint8Array(got)), ref);
  assert.equal(stats.zPieces, 0);
});
