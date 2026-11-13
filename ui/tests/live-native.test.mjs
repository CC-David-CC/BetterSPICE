// The native live engine's page side (ui/src/engine/live/native.ts): the reply format of crates/bs-live, exact float
// arguments, and the rows / logic / digital / console lines it keeps between calls like the WASM Engine does.
// Run: node --test ui/tests/live-native.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { f64hex, decodeReply, nativeModule, nativeBase } = await import('../src/engine/live/native.ts');

/** A reply buffer as crates/bs-live encodes it. */
function reply(head, { smp = [], lg = [], dg = [], nums = [] } = {}) {
  const h = { ok: true, ...head, smp: smp.length, lg: lg.length, dg: dg.length / 3, n: nums.length };
  const hb = new TextEncoder().encode(JSON.stringify(h));
  const pad = (8 - ((4 + hb.length) % 8)) % 8;
  const all = [...smp, ...lg, ...dg, ...nums];
  const buf = new ArrayBuffer(4 + hb.length + pad + all.length * 8);
  new DataView(buf).setUint32(0, hb.length, true);
  new Uint8Array(buf, 4, hb.length).set(hb);
  new Float64Array(buf, 4 + hb.length + pad).set(all);
  return buf;
}

test('floats travel as the bits themselves', () => {
  for (const x of [0.1, 1 / 3, -0, 5e-324, 1e308, Math.PI, NaN, -Infinity]) {
    const h = f64hex(x);
    assert.match(h, /^x[0-9a-f]+$/);
    const v = new DataView(new ArrayBuffer(8));
    v.setBigUint64(0, BigInt('0x' + h.slice(1)), true);
    assert.ok(Object.is(v.getFloat64(0, true), x));
  }
});

test('a reply splits into header, rows, logic, digital and its own numbers', () => {
  const r = decodeReply(reply({ t: 1.5 }, { smp: [1, 2, 3], lg: [4, 5, 6], dg: [7, 8, 9], nums: [10, 11] }));
  assert.equal(r.head.t, 1.5);
  assert.deepEqual([...r.smp], [1, 2, 3]);
  assert.deepEqual([...r.lg], [4, 5, 6]);
  assert.deepEqual([...r.dg], [7, 8, 9]);
  assert.deepEqual([...r.nums], [10, 11]);
});

test('the Engine stand-in keeps what each call drained, as the WASM Engine keeps it inside', () => {
  const calls = [];
  const script = {
    new: () => reply({}, { dg: [0, 0, 1] }),
    advance: () => reply({ steps: 3, rejected: 0, t: 2e-6, advanced: 2e-6, budget_hit: false, wall_ms: 0.1, stopped: false, diags: [], logs: [{ t: 1e-6, part: 'U1', text: 'hi' }] }, { smp: [1e-6, 0.5, 2e-6, 0.7], lg: [1e-6, 0, 1] }),
    frame: () => reply({ t: 2e-6, dt: 1e-6, iters: 4, nv: 2, np: 3, nparts: 2, extra: { R1: { P: 0.25 } } }, { nums: [1.25, 2.5, 0.1, -0.1, 0.2, 0, 2, 3] }),
    setSampler: () => reply({}),
    setParam: () => reply({ ok: false, msg: 'R9 is not in the circuit. Check the id.', diags: [{ severity: 'error', code: 'E_PARAM', message: 'R9 is not in the circuit.', fix: 'Check the id.' }] }),
    free: () => reply({}),
  };
  const transport = (op, body, sid) => { calls.push([op, body, sid]); return { buf: script[op](), sid: 7 }; };
  const { Engine, native } = nativeModule(transport);
  assert.equal(native, true);
  const e = new Engine('{"bsc":1}');
  const a = e.advance(2e-6, 100);
  assert.equal(a.steps, 3);
  assert.equal(calls[1][2], 7, 'later calls name the session the app opened');
  assert.deepEqual(JSON.parse(calls[1][1]), [f64hex(2e-6), 100]);
  // rows: taken in whole pieces across calls, in order
  assert.equal(e.sampledLen(), 4);
  const out = new Float64Array(2);
  assert.equal(e.takeSamples(out), 2);
  assert.deepEqual([...out], [1e-6, 0.5]);
  assert.equal(e.sampledLen(), 2);
  e.advance(2e-6, 100);
  assert.equal(e.sampledLen(), 6);
  // logic edges, digital edges (the first one came with `new`), console lines: drained once
  assert.deepEqual([...e.takeLogic()], [1e-6, 0, 1, 1e-6, 0, 1]);
  assert.equal(e.takeLogic().length, 0);
  const d = e.takeDigital();
  assert.deepEqual([...d.t], [0]); assert.deepEqual([...d.value], [1]);
  assert.equal(e.takeDigital().t.length, 0);
  assert.deepEqual(e.takeLogs().map(l => l.text), ['hi', 'hi']);
  // a new sampler drops the rows of the old one
  e.setSampler(Int32Array.from([1]), Uint32Array.from([]), 1e-6);
  assert.equal(e.sampledLen(), 0);
  // the frame looks like the WASM one: flat pin currents with offsets, readouts by part id
  const f = e.frame();
  assert.deepEqual([...f.nodeV], [1.25, 2.5]);
  assert.deepEqual([...f.pinIFlat], [0.1, -0.1, 0.2]);
  assert.strictEqual(f.pinI, f.pinIFlat);
  assert.deepEqual([...f.pinOffsets], [0, 2, 3]);
  assert.equal(f.extra.R1.P, 0.25);
  // a refused call throws an EngineError carrying the engine's diags (wasm.ts toDiags reads them)
  assert.throws(() => e.setParam('R9', 'r', 1), err => err.name === 'EngineError' && err.diags[0].code === 'E_PARAM');
  assert.deepEqual(JSON.parse(calls.find(c => c[0] === 'setParam')[1]), ['R9', 'r', f64hex(1)]);
  e.free();
  assert.equal(calls.at(-1)[0], 'free');
});

test('a document the engine refuses ends its session and throws', () => {
  const ops = [];
  const { Engine } = nativeModule((op) => { ops.push(op); return { buf: op === 'new' ? reply({ ok: false, msg: 'No ground.', diags: [{ code: 'E_NO_GROUND', message: 'No ground.' }] }) : reply({}), sid: 3 }; });
  assert.throws(() => new Engine('{}'), err => err.name === 'EngineError' && err.diags[0].code === 'E_NO_GROUND');
  assert.deepEqual(ops, ['new', 'free']);
});

test('the scheme URL follows the platform', () => {
  assert.equal(nativeBase('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'http:'), 'http://bslive.localhost/');
  assert.equal(nativeBase('Mozilla/5.0 (Windows NT 10.0)', 'https:'), 'https://bslive.localhost/');
  assert.equal(nativeBase('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'tauri:'), 'bslive://localhost/');
  assert.equal(nativeBase('Mozilla/5.0 (X11; Linux x86_64)', 'tauri:'), 'bslive://localhost/');
});

test('a slice in one call: snapshots, time rows and the frame to show, which then costs no call', () => {
  const ops = [];
  // 2 nodes, 3 pin currents over 2 parts; 2 snapshots (t, nodeV, pins), 1 time row, then the frame and its offsets
  const snaps = [1e-6, 1, 2, 0.1, 0.2, 0.3, 2e-6, 3, 4, 0.4, 0.5, 0.6];
  const script = {
    new: () => reply({}),
    run: () => reply({ steps: 5, rejected: 0, tr: 3e-6, covered: 3e-6, busy: true, stopped: false, snaps: 2, snap_sim: 0.5e-6, trows: 1, diags: [], frame: true, t: 3e-6, dt: 1e-6, iters: 2, nv: 2, np: 3, nparts: 2, extra: {} }, { smp: [1e-6, 9], nums: [...snaps, 2.5e-6, 5, 6, 0.7, 0.8, 0.9, 0, 2, 3] }),
    frame: () => reply({ t: 3e-6, dt: 1e-6, iters: 2, nv: 2, np: 3, nparts: 2, extra: {} }, { nums: [5, 6, 0.7, 0.8, 0.9, 0, 2, 3] }),
    setDt: () => reply({}),
  };
  const { Engine } = nativeModule((op, body) => { ops.push([op, body]); return { buf: script[op](), sid: 1 }; });
  const e = new Engine('{}');
  const r = e.runSlice({ acc: 1e-5, chunk: 1e-6, maxMs: 8, snapSim: 0, snapHalf: 0.5e-6, maxSnaps: 4, frame: true, tRows: true });
  assert.deepEqual(JSON.parse(ops[1][1]), [f64hex(1e-5), f64hex(1e-6), f64hex(8), f64hex(0), f64hex(0.5e-6), 4, true, true]);
  assert.equal(r.steps, 5); assert.equal(r.t, 3e-6); assert.equal(r.busy, true); assert.equal(r.snapSim, 0.5e-6);
  assert.deepEqual([...r.snaps.data], snaps);
  assert.deepEqual([...r.snaps.offs], [0, 2, 3]);
  assert.deepEqual([...r.trows], [2.5e-6]);
  assert.equal(e.sampledLen(), 2);
  // the frame came with the slice: no call until something else is asked
  const f = e.frame();
  assert.deepEqual([...f.nodeV], [5, 6]); assert.deepEqual([...f.pinIFlat], [0.7, 0.8, 0.9]);
  e.frame();
  assert.equal(ops.filter(o => o[0] === 'frame').length, 0);
  e.setDt(1e-6);
  e.frame();
  assert.equal(ops.filter(o => o[0] === 'frame').length, 1, 'after another call the frame is asked again');
});

test('the run in the app: go, pulls with and without waiting, frames from the last pull, stop', async () => {
  const ops = [];
  let n = 0;
  // 2 nodes, 3 pin currents over 2 parts; one snapshot (t, nodeV, pins), no time rows, then the frame and its offsets
  const pullReply = (on, t) => { n++; return reply({ steps: 4, rejected: 0, tr: t, sim: 2e-6, wall_ms: 1.5, lag: false, stopped: false, on, snaps: 1, snap_sim: 1e-7, trows: 0, diags: [], frame: true, t, dt: 1e-6, iters: 2, nv: 2, np: 3, nparts: 2, extra: {} },
    { smp: [t, n], nums: [t, 1, 2, 0.1, 0.2, 0.3, n, n + 1, 0.7, 0.8, 0.9, 0, 2, 3] }); };
  const script = {
    new: () => reply({}),
    go: () => reply({ t: 0 }),
    pull: body => pullReply(!JSON.parse(body)[0], 1e-6 * (n + 1)),
    setParam: () => reply({}, { smp: [9e-6, 99] }),
    frame: () => reply({ t: 5e-6, dt: 1e-6, iters: 2, nv: 2, np: 3, nparts: 2, extra: {} }, { nums: [7, 7, 0, 0, 0, 0, 2, 3] }),
  };
  const sync = (op, body) => { ops.push([op, body]); return { buf: script[op](body), sid: 2 }; };
  const asyncT = (op, body) => { ops.push([op + '~', body]); return Promise.resolve({ buf: script[op](body), sid: 2 }); };
  const { Engine } = nativeModule(sync, asyncT);
  const e = new Engine('{}');
  e.go({ speed: 1e-3, chunk: 1e-6, snapHalf: 5e-7, maxSnaps: 4, tRows: false, snapSim: 0 });
  assert.deepEqual(JSON.parse(ops[1][1]), [f64hex(1e-3), f64hex(1e-6), f64hex(5e-7), 4, false, f64hex(0)]);
  const a = await e.pullAsync();
  assert.equal(ops[2][0], 'pull~');
  assert.deepEqual(JSON.parse(ops[2][1]), [false, true]);
  assert.equal(a.steps, 4); assert.equal(a.wallMs, 1.5); assert.equal(a.on, true); assert.equal(a.snaps.n, 1);
  assert.deepEqual([...a.snaps.data], [a.t, 1, 2, 0.1, 0.2, 0.3]);
  assert.deepEqual([...a.snaps.offs], [0, 2, 3]);
  assert.deepEqual([...e.frame().nodeV], [1, 2]);
  // a call while running (a slider): applied in the app between two slices; the frame stays the newest known, no call
  e.setParam('R1', 'r', 2);
  assert.deepEqual([...e.frame().nodeV], [1, 2]);
  assert.equal(ops.filter(o => o[0] === 'frame').length, 0);
  await e.pullAsync();
  assert.deepEqual([...e.frame().nodeV], [2, 3]);
  // rows in the engine's order: pull 1, the call, pull 2
  const rows = new Float64Array(e.sampledLen());
  e.takeSamples(rows);
  assert.deepEqual([...rows].filter((_, k) => k % 2), [1, 99, 2]);
  // stop: the last pull waits; after any call frame() asks the app again
  const c = e.pull(true);
  assert.equal(c.on, false);
  assert.deepEqual(JSON.parse(ops.at(-1)[1]), [true, true]);
  e.setParam('R1', 'r', 3);
  assert.deepEqual([...e.frame().nodeV], [7, 7]);
});

test('a failed pull rejects like a broken transport', async () => {
  const { Engine } = nativeModule(() => ({ buf: reply({}), sid: 1 }), () => Promise.reject(new Error('gone')));
  const e = new Engine('{}');
  await assert.rejects(e.pullAsync(), /gone/);
  const { Engine: E2 } = nativeModule((op) => ({ buf: op === 'pull' ? reply({ ok: false, msg: 'no engine is loaded', diags: [] }) : reply({}), sid: 1 }));
  assert.throws(() => new E2('{}').pull(true), err => err.name === 'EngineError');
});
