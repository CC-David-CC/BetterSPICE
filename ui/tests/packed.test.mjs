// The desktop's packed results (ui/src/agent/packed.ts, src-tauri/src/packed.rs). Run: node --test ui/tests/packed.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unpackResult, fetchTicketed } from '../src/agent/packed.ts';

/** A BSP1 buffer as packed.rs writes it: header JSON with {"$f64": [first, n]}, padding to 8, f64 LE numbers. */
function bsp1(header, nums) {
  const h = new TextEncoder().encode(JSON.stringify(header));
  const data = Math.ceil((8 + h.length) / 8) * 8;
  const buf = new ArrayBuffer(data + nums.length * 8);
  const u8 = new Uint8Array(buf);
  u8.set([0x42, 0x53, 0x50, 0x31]);
  new DataView(buf).setUint32(4, h.length, true);
  u8.set(h, 8);
  new Float64Array(buf, data, nums.length).set(nums);
  return buf;
}

const nums = Array.from({ length: 200 }, (_, i) => i * 0.5);
const header = { analysis: 'tran', t: { $f64: [0, 100] }, series: [{ name: 'V(OUT)', values: { $f64: [100, 100] } }], short: [1, 2] };

test('plain arrays by default, Float64Array views of the reply with typed', () => {
  const buf = bsp1(header, nums);
  const a = unpackResult(buf);
  assert.ok(Array.isArray(a.t) && a.t.length === 100 && a.series[0].values[3] === 51.5);
  const b = unpackResult(buf, true);
  assert.ok(b.t instanceof Float64Array && b.t.buffer === buf, 'a view of the reply, not a copy');
  assert.equal(b.series[0].values[3], 51.5);
  assert.deepEqual(b.short, [1, 2]);
});

test('a ticketed result is fetched in pieces into one buffer', async () => {
  const whole = bsp1(header, nums);
  const t = new ArrayBuffer(24), dv = new DataView(t);
  new Uint8Array(t).set([0x42, 0x53, 0x50, 0x43]);
  dv.setBigUint64(8, 7n, true);
  dv.setBigUint64(16, BigInt(whole.byteLength), true);
  const asked = [];
  const got = await fetchTicketed(t, async (id, offset, len) => { asked.push([id, offset, len]); return whole.slice(offset, offset + len); }, 512);
  assert.equal(got.byteLength, whole.byteLength);
  assert.deepEqual(new Uint8Array(got), new Uint8Array(whole));
  assert.ok(asked.length > 2 && asked.every(([id]) => id === 7), JSON.stringify(asked));
  assert.equal(unpackResult(got, true).series[0].values[99], 99.5);
  assert.equal(await fetchTicketed(whole, async () => new ArrayBuffer(0)), null, 'a plain BSP1 buffer is no ticket');
});
