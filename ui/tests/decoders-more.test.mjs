// CAN, 1-Wire, PWM and Manchester decoders of the logic analyser (ui/src/logic/decoders.ts) on synthetic waveforms,
// good frames and broken ones. Run: node --test ui/tests/decoders-more.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const D = await import('../src/logic/decoders.ts');
const L = await import('../src/logic/saved.ts');

/** Edges of a channel from a list of [time, level] samples (only the changes are kept). */
function edges(samples, base = 1) {
  const t = [], v = []; let cur = base;
  for (const [tt, vv] of samples) if (vv !== cur) { t.push(tt); v.push(vv); cur = vv; }
  return { t, v, base };
}
const bitsOf = (v, n) => Array.from({ length: n }, (_, k) => (v >> (n - 1 - k)) & 1);

/* ------------------------------------------------------------ CAN */
/** CRC-15 by long division of the message (times x^15) by x^15 + x^14 + x^10 + x^8 + x^7 + x^4 + x^3 + 1: another
 *  way to the same number than the shift register in decoders.ts. */
function crcByDivision(bits) {
  const poly = [1, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1]; // 0xC599, x^15 .. x^0
  const m = [...bits, ...Array(15).fill(0)];
  for (let i = 0; i < bits.length; i++) if (m[i]) for (let j = 0; j < 16; j++) m[i + j] ^= poly[j];
  return m.slice(-15).reduce((a, b) => a * 2 + b, 0);
}
/** The bits of a CAN frame as sent: SOF .. CRC stuffed, then CRC delimiter, ACK slot, ACK delimiter, EOF. */
function canFrame({ id, data = [], ext = false, rtr = false, dlc = data.length, ack = true, crcFlip = false, noStuff = false }) {
  let f = [0];
  if (!ext) f.push(...bitsOf(id, 11), rtr ? 1 : 0, 0, 0);
  else f.push(...bitsOf(id >> 18, 11), 1, 1, ...bitsOf(id & 0x3ffff, 18), rtr ? 1 : 0, 0, 0);
  f.push(...bitsOf(dlc, 4));
  if (!rtr) for (const b of data) f.push(...bitsOf(b, 8));
  let crc = crcByDivision(f);
  if (crcFlip) crc ^= 1;
  f.push(...bitsOf(crc, 15));
  const st = [];
  let run = 0, last = -1;
  for (const b of f) {
    st.push(b);
    if (b === last) run++; else { run = 1; last = b; }
    if (run === 5 && !noStuff) { st.push(1 - b); run = 1; last = 1 - b; }
  }
  return [...st, 1, ack ? 0 : 1, 1, 1, 1, 1, 1, 1, 1, 1];
}
/** A line carrying the frames, with 20 idle bits before each, at `rate`. */
function canLine(frames, rate = 500e3, t0 = 10e-6) {
  const T = 1 / rate, s = [[0, 1]];
  let t = t0;
  for (const fr of frames) { t += 20 * T; for (const b of fr) { s.push([t, b]); t += T; } s.push([t, 1]); }
  return { e: edges(s, 1), end: t + 10 * T };
}

test('CAN: the CRC-15 register agrees with long division', () => {
  for (const bits of [[0], [0, 1, 1, 0, 1], bitsOf(0x123, 11), [0, ...bitsOf(0x7ff, 11), 0, 0, 0, ...bitsOf(8, 4), ...bitsOf(0xdeadbeef >>> 0, 32)]])
    assert.equal(D.canCrc(bits), crcByDivision(bits));
});

test('CAN: standard data frame, stuff bits taken out, CRC good, acknowledged', () => {
  // id 0x100 with 0x00 0x00: long runs of zeros, so many stuff bits
  const { e, end } = canLine([canFrame({ id: 0x100, data: [0x00, 0x00] }), canFrame({ id: 0x7ff, data: [0xff, 0x55, 0xaa] })]);
  const a = D.decodeCan(e, { ...D.CAN_DEFAULT }, end);
  assert.ok(!a.some(x => x.kind === 'error'), JSON.stringify(a.filter(x => x.kind === 'error')));
  const ids = a.filter(x => x.kind === 'addr');
  assert.deepEqual(ids.map(x => x.value), [0x100, 0x7ff]);
  assert.deepEqual(ids.map(x => D.annText(x, 'hex')), ['ID 0x100', 'ID 0x7FF']);
  assert.deepEqual(a.filter(x => x.kind === 'data').map(x => x.value), [0x00, 0x00, 0xff, 0x55, 0xaa]);
  assert.deepEqual(a.filter(x => x.kind === 'field' && x.text.startsWith('DLC')).map(x => x.text), ['DLC 2', 'DLC 3']);
  assert.equal(a.filter(x => x.kind === 'field' && x.prefix === 'CRC ').length, 2);
  assert.equal(a.filter(x => x.kind === 'ack').length, 2);
  assert.equal(a.filter(x => x.kind === 'start').length, 2);
  assert.equal(a.filter(x => x.kind === 'stop').length, 2);
  // the rate was found from the shortest pulse
  const sof = a.find(x => x.kind === 'start');
  assert.ok(Math.abs(sof.t0 - (10e-6 + 20 * 2e-6)) < 1e-12);
});

test('CAN: extended identifier and a remote frame', () => {
  const { e, end } = canLine([canFrame({ id: 0x18daf110, ext: true, data: [1, 2] }), canFrame({ id: 0x321, rtr: true, dlc: 4 })], 250e3);
  const a = D.decodeCan(e, { ...D.CAN_DEFAULT, rate: 250e3 }, end);
  assert.ok(!a.some(x => x.kind === 'error'));
  const ids = a.filter(x => x.kind === 'addr');
  assert.deepEqual(ids.map(x => [x.value, x.bits]), [[0x18daf110, 29], [0x321, 11]]);
  assert.deepEqual(a.filter(x => x.kind === 'data').map(x => x.value), [1, 2]);
  assert.ok(a.some(x => x.kind === 'field' && x.text === 'RTR DLC 4'));
});

test('CAN: a bad CRC, a missing acknowledge and a stuff error are reported', () => {
  const { e, end } = canLine([canFrame({ id: 0x100, data: [0x12], crcFlip: true }), canFrame({ id: 0x101, data: [0x34], ack: false }), canFrame({ id: 0x000, data: [0], noStuff: true }), canFrame({ id: 0x102, data: [0x56] })]);
  const a = D.decodeCan(e, { ...D.CAN_DEFAULT }, end);
  const crcBad = a.filter(x => x.kind === 'error' && /CRC error/.test(x.err));
  assert.equal(crcBad.length, 1);
  assert.equal(a.filter(x => x.kind === 'nack').length, 1);
  assert.equal(a.filter(x => x.kind === 'error' && /stuff/.test(x.err)).length, 1);
  // the decoder finds the frame after the broken one
  assert.ok(a.some(x => x.kind === 'addr' && x.value === 0x102));
  assert.ok(a.some(x => x.kind === 'data' && x.value === 0x56));
});

test('CAN: a frame still arriving is not an error', () => {
  const { e } = canLine([canFrame({ id: 0x100, data: [1, 2, 3] })]);
  const a = D.decodeCan(e, { ...D.CAN_DEFAULT, rate: 500e3 }, 10e-6 + 20 * 2e-6 + 30 * 2e-6);
  assert.ok(!a.some(x => x.kind === 'error'));
  assert.ok(a.some(x => x.kind === 'addr' && x.value === 0x100));
});

/* ------------------------------------------------------------ 1-Wire */
/** 1-Wire line from a list of low pulses [start, width] (us). */
function owLine(pulses) {
  const s = [[0, 1]];
  for (const [t, w] of pulses) { s.push([t * 1e-6, 0], [(t + w) * 1e-6, 1]); }
  return edges(s, 1);
}
/** Write slots of a byte, LSB first, starting at t (us): a 1 is low 6 us, a 0 low 60 us, slots 70 us apart. */
const owByte = (b, t) => Array.from({ length: 8 }, (_, k) => [t + 70 * k, (b >> k) & 1 ? 6 : 60]);

test('1-Wire: reset, presence and bytes (LSB first)', () => {
  const e = owLine([[100, 480], [650, 150], ...owByte(0xcc, 1100), ...owByte(0x44, 1700)]);
  const a = D.decodeOneWire(e, { ...D.ONEWIRE_DEFAULT }, 3e-3);
  assert.deepEqual(a.map(x => x.text), ['Reset', 'Presence', '0xCC', '0x44']);
  assert.ok(Math.abs(a[0].t0 - 100e-6) < 1e-12 && Math.abs(a[0].t1 - 580e-6) < 1e-12);
  assert.ok(Math.abs(a[1].t0 - 650e-6) < 1e-12 && Math.abs(a[1].t1 - 800e-6) < 1e-12);
});

test('1-Wire: no presence, a short byte and a bad pulse are reported', () => {
  const e = owLine([[100, 480], ...owByte(0x33, 1100).slice(0, 5), [1600, 500], [2700, 200]]);
  const a = D.decodeOneWire(e, { ...D.ONEWIRE_DEFAULT }, 3e-3);
  assert.deepEqual(a.map(x => x.kind), ['field', 'nack', 'error', 'field', 'nack', 'error']);
  assert.match(a[2].err, /reset after 5 of 8 bits/);
  assert.match(a[5].err, /too long for a time slot/);
});

test('1-Wire: overdrive timing', () => {
  const e = owLine([[10, 60], [78, 15], ...Array.from({ length: 8 }, (_, k) => [100 + 10 * k, (0xa5 >> k) & 1 ? 1 : 8])]);
  const a = D.decodeOneWire(e, { overdrive: true }, 300e-6);
  assert.deepEqual(a.map(x => x.text), ['Reset', 'Presence', '0xA5']);
});

/* ------------------------------------------------------------ PWM */
test('PWM: duty and frequency of every period, active high and active low', () => {
  // 1 kHz: 25 %, 50 %, 75 %
  const s = [[0, 0]];
  [0.25, 0.5, 0.75, 0.5].forEach((d, k) => { s.push([k * 1e-3, 1], [(k + d) * 1e-3, 0]); });
  s.push([4e-3, 1]);
  const e = edges(s, 0);
  const a = D.decodePwm(e, { activeLow: false }, 5e-3);
  assert.deepEqual(a.map(x => x.short), ['25 %', '50 %', '75 %', '50 %']);
  assert.match(a[0].text, /^25\.0 % 1\.00\s?kHz$/);
  const lo = D.decodePwm(e, { activeLow: true }, 5e-3);
  // low from 0.25 to 1 ms of a 1.25 ms period, then 0.5 of 1.25, then 0.25 of 0.75
  assert.deepEqual(lo.map(x => x.short), ['60 %', '40 %', '33 %']);
});

test('PWM: an unknown level breaks the period', () => {
  const e = { t: [1e-3, 1.5e-3, 2e-3, 2.2e-3, 3e-3, 3.4e-3, 4e-3], v: [1, 0, NaN, 0, 1, 0, 1], base: 0 };
  const a = D.decodePwm(e, { activeLow: false }, 5e-3);
  assert.deepEqual(a.map(x => x.kind), ['error', 'field']);
  assert.equal(a[1].short, '40 %');
});

/* ------------------------------------------------------------ Manchester */
/** A Manchester line from bits at `rate` (IEEE: a 1 rises in mid-bit), starting at t0 with the line idle low. */
function manLine(bits, { rate = 10e3, t0 = 100e-6, thomas = false, drop = -1, idle = 0 } = {}) {
  const T = 1 / rate, s = [[0, idle]];
  bits.forEach((b, k) => {
    const one = thomas ? 1 - b : b; // the level of the second half
    if (k !== drop) { s.push([t0 + k * T, 1 - one], [t0 + (k + 0.5) * T, one]); }
    else s.push([t0 + k * T, one]); // no mid-bit edge
  });
  s.push([t0 + bits.length * T, idle]);
  return { e: edges(s, idle), end: t0 + (bits.length + 5) * T };
}

test('Manchester: bits and words, rate found from the half-bit pulses', () => {
  const bits = [...bitsOf(0xa5, 8), ...bitsOf(0x3c, 8), ...bitsOf(0xff, 8)];
  const { e, end } = manLine(bits);
  const a = D.decodeManchester(e, { ...D.MANCHESTER_DEFAULT }, end, 'M');
  const got = a.filter(x => x.track === 'M bits').map(x => Number(x.text));
  assert.deepEqual(got, bits);
  assert.deepEqual(a.filter(x => x.track === 'M' && x.kind === 'data').map(x => x.value), [0xa5, 0x3c, 0xff]);
  assert.ok(!a.some(x => x.kind === 'error'));
});

test('Manchester: G. E. Thomas convention, LSB first, a run that begins on a boundary edge', () => {
  const bits = [0, 0, 0, 1, 1, 0, 1, 0];
  const { e, end } = manLine(bits, { thomas: true, idle: 1 });
  const a = D.decodeManchester(e, { rate: 10e3, convention: 'thomas', bits: 8, msbFirst: false }, end, 'M');
  assert.deepEqual(a.filter(x => x.track === 'M bits').map(x => Number(x.text)), bits);
  assert.deepEqual(a.filter(x => x.kind === 'data').map(x => x.value), [0b01011000]);
  // the same line read with the other convention gives the opposite bits
  const b = D.decodeManchester(e, { rate: 10e3, convention: 'ieee', bits: 8, msbFirst: false }, end, 'M');
  assert.deepEqual(b.filter(x => x.track === 'M bits').map(x => Number(x.text)), bits.map(x => 1 - x));
});

test('Manchester: a missing mid-bit edge is a violation and decoding picks up after it', () => {
  const bits = [1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1];
  const { e, end } = manLine(bits, { drop: 5 });
  const a = D.decodeManchester(e, { ...D.MANCHESTER_DEFAULT, rate: 10e3, bits: 1 }, end, 'M');
  assert.ok(a.some(x => x.kind === 'error' && /mid-bit/.test(x.err)));
  const got = a.filter(x => x.track === 'M bits' && x.kind === 'field').map(x => Number(x.text));
  // the bits before the violation and the ones after it come out right
  assert.deepEqual(got.slice(0, 4), bits.slice(0, 4));
  assert.deepEqual(got.slice(-4), bits.slice(-4));
});

/* ------------------------------------------------------------ saved in the file */
test('the new decoders round-trip through the file form with their own settings only', () => {
  let n = 0;
  const id = () => 'z' + ++n;
  const base = { uart: { ...D.UART_DEFAULT }, spi: { ...D.SPI_DEFAULT } };
  const cfgs = [
    { id: 'a', kind: 'can', ch: { line: 'RXA' }, ...base, can: { rate: 500000, samplePoint: 0.75 } },
    { id: 'b', kind: 'onewire', ch: { line: 'BUS' }, ...base, onewire: { overdrive: true } },
    { id: 'c', kind: 'pwm', ch: { line: 'U1.PWM' }, ...base, pwm: { activeLow: false } },
    { id: 'd', kind: 'manchester', ch: { line: 'MAN' }, ...base, manchester: { rate: 10000, convention: 'thomas', bits: 4, msbFirst: false } },
  ];
  const saved = L.decodersToDoc(cfgs);
  assert.deepEqual(saved[0], { kind: 'can', ch: { line: 'RXA' }, can: { rate: 500000, samplePoint: 0.75 } });
  assert.deepEqual(saved[3], { kind: 'manchester', ch: { line: 'MAN' }, manchester: { rate: 10000, convention: 'thomas', bits: 4, msbFirst: false } });
  const back = L.decodersFromDoc(JSON.parse(JSON.stringify({ decoders: saved })), id);
  assert.deepEqual(back.map(({ id: _, ...c }) => c), cfgs.map(({ id: _, ...c }) => c));
  // settings left out or out of range take the defaults
  const d = L.decodersFromDoc({ decoders: [{ kind: 'can', ch: { line: 'X' }, can: { samplePoint: 3 } }, { kind: 'manchester', ch: {}, manchester: { convention: 'odd', bits: 99 } }] }, id);
  assert.deepEqual(d[0].can, D.CAN_DEFAULT);
  assert.deepEqual(d[1].manchester, D.MANCHESTER_DEFAULT);
  assert.equal(d[1].ch.line, '');
});
