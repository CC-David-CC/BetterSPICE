// Protocol decoders, timing measurements and trigger patterns of the logic analyser (ui/src/logic/decoders.ts).
// Run: node --test ui/tests/decoders.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const D = await import('../src/logic/decoders.ts');

/** Edges of a channel from a list of [time, level] samples (only the changes are kept). */
function edges(samples, base = 1) {
  const t = [], v = []; let cur = base;
  for (const [tt, vv] of samples) if (vv !== cur) { t.push(tt); v.push(vv); cur = vv; }
  return { t, v, base };
}
/** A UART line: idle high, frames of [start, data LSB first, parity?, stop] at `baud`, starting at t0, with `gap` bit times between. */
function uartLine(bytes, { baud = 9600, bits = 8, parity = 'none', stop = 1, t0 = 1e-3, gap = 2, invert = false, badStop = [], badParity = [], msb = false } = {}) {
  const T = 1 / baud, s = []; let t = t0;
  const idle = invert ? 0 : 1;
  const put = lv => { s.push([t, invert ? 1 - lv : lv]); t += T; };
  s.push([0, idle]);
  bytes.forEach((b, i) => {
    put(0);
    let ones = 0;
    for (let k = 0; k < bits; k++) { const bit = msb ? (b >> (bits - 1 - k)) & 1 : (b >> k) & 1; ones += bit; put(bit); }
    if (parity !== 'none') { let p = parity === 'even' ? ones & 1 : (ones & 1) ^ 1; if (badParity.includes(i)) p ^= 1; put(p); }
    for (let k = 0; k < stop; k++) put(badStop.includes(i) ? 0 : 1);
    for (let k = 0; k < gap; k++) put(1);
  });
  return { e: edges(s, idle), end: t };
}

test('UART 8N1 at 9600 baud: "Hi!" decodes to 0x48 0x69 0x21 with the right spans', () => {
  const { e, end } = uartLine([0x48, 0x69, 0x21]);
  const a = D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600 }, end);
  assert.deepEqual(a.map(x => x.value), [0x48, 0x69, 0x21]);
  assert.ok(a.every(x => x.kind === 'data'));
  assert.ok(Math.abs(a[0].t0 - 1e-3) < 1e-9 && Math.abs(a[0].t1 - (1e-3 + 10 / 9600)) < 1e-9);
  assert.equal(a[0].text, '0x48');
  assert.equal(D.annText(a[0], 'ascii'), 'H');
  assert.equal(D.annText(a[1], 'dec'), '105');
  assert.equal(D.annText(a[2], 'bin'), '00100001');
});

test('UART baud rate is found from the shortest pulse when set to auto', () => {
  for (const baud of [9600, 115200, 38400]) {
    const { e, end } = uartLine([0x55, 0xA3, 0x01], { baud });
    assert.equal(D.estimateBaud(e), baud);
    assert.deepEqual(D.decodeUart(e, D.UART_DEFAULT, end).map(x => x.value), [0x55, 0xA3, 0x01]);
  }
});

test('UART with even parity and two stop bits; a bad parity bit and a bad stop bit are marked as errors', () => {
  const { e, end } = uartLine([0x41, 0x42, 0x43, 0x44], { parity: 'even', stop: 2, badParity: [1], badStop: [3] });
  const a = D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600, parity: 'even', stop: 2 }, end);
  assert.deepEqual(a.map(x => x.kind), ['data', 'error', 'data', 'error']);
  assert.match(a[1].err, /parity/); assert.match(a[3].err, /framing/);
  assert.equal(a[1].value, 0x42);
  const odd = D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600, parity: 'odd', stop: 2 }, end);
  assert.ok(odd.filter(x => x.kind === 'error').length >= 3);
});

test('UART with 7 data bits, MSB first and an inverted line', () => {
  const { e, end } = uartLine([0x2A, 0x55 & 0x7f], { bits: 7, msb: true, invert: true });
  const a = D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600, bits: 7, msbFirst: true, invert: true }, end);
  assert.deepEqual(a.map(x => x.value), [0x2A, 0x55 & 0x7f]);
});

test('UART: a glitch shorter than half a bit is not a start, and a frame cut by the end of the record is not reported', () => {
  const T = 1 / 9600;
  const g = edges([[0, 1], [1e-3, 0], [1e-3 + T * 0.2, 1], [5e-3, 1]]);
  const a = D.decodeUart(g, { ...D.UART_DEFAULT, baud: 9600 }, 6e-3);
  assert.equal(a.length, 1); assert.equal(a[0].kind, 'error'); assert.match(a[0].err, /start/);
  const { e } = uartLine([0x41], {});
  assert.equal(D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600 }, 1e-3 + 5 * T).length, 0);
});

test('UART: a break (line held low) is a framing error, and the next byte after it is still found', () => {
  const T = 1 / 9600, s = [[0, 1], [1e-3, 0], [1e-3 + 12 * T, 1]];
  const ok = uartLine([0x30], { t0: 1e-3 + 14 * T });
  const e = edges([...s, ...ok.e.t.map((t, i) => [t, ok.e.v[i]])], 1);
  const a = D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600 }, ok.end);
  assert.equal(a[0].kind, 'error'); assert.equal(a[0].value, 0);
  assert.equal(a[a.length - 1].value, 0x30);
});

/** I2C: S, bytes (each with an ACK or NACK), P. Every SCL phase lasts q seconds. */
function i2cLines(bytes, { acks = [], q = 5e-6, repeatedAt = -1, cut = -1 } = {}) {
  const scl = [[0, 1]], sda = [[0, 1]]; let t = 20e-6;
  const set = (c, d, dt = q) => { scl.push([t, c]); sda.push([t, d]); t += dt; };
  set(1, 0);              // START: SDA falls while SCL is high
  bytes.forEach((b, i) => {
    if (i === repeatedAt) { set(0, 1); set(1, 1); set(1, 0); } // repeated START
    for (let k = 7; k >= 0; k--) {
      if (cut === i && k === 3) { set(0, 0); set(1, 0); set(1, 1); set(1, 1); return; }
      const bit = (b >> k) & 1;
      set(0, bit); set(1, bit); set(1, bit); set(0, bit);
    }
    const ack = acks[i] ?? 0;
    set(0, ack); set(1, ack); set(1, ack); set(0, ack);
  });
  set(0, 0); set(1, 0); set(1, 1); // STOP: SDA rises while SCL is high
  set(1, 1);
  return { scl: edges(scl), sda: edges(sda), end: t };
}

test('I2C write of 0x5A to address 0x48 with ACKs: S, 0x48 W, ACK, 0x5A, ACK, P', () => {
  const { scl, sda, end } = i2cLines([0x48 << 1, 0x5A]);
  const a = D.decodeI2c(scl, sda, end);
  assert.deepEqual(a.map(x => x.kind), ['start', 'addr', 'ack', 'data', 'ack', 'stop']);
  assert.equal(a[1].value, 0x48); assert.equal(a[1].rw, 0); assert.equal(a[1].text, '0x48 W');
  assert.equal(a[3].value, 0x5A);
  assert.ok(a[1].t0 < a[1].t1 && a[1].t1 <= a[2].t0 + 1e-12 && a[3].t0 >= a[2].t1 - 1e-12);
});

test('I2C read address and a NACK; a repeated start is marked Sr', () => {
  const { scl, sda, end } = i2cLines([(0x50 << 1) | 1, 0x11, 0x22], { acks: [0, 0, 1], repeatedAt: 2 });
  const a = D.decodeI2c(scl, sda, end);
  assert.equal(a[1].text, '0x50 R');
  assert.deepEqual(a.filter(x => x.kind === 'ack' || x.kind === 'nack').map(x => x.kind), ['ack', 'ack', 'nack']);
  assert.ok(a.some(x => x.text === 'Sr'));
  assert.equal(a.filter(x => x.kind === 'data').length, 1);
  assert.equal(a.filter(x => x.kind === 'addr').length, 2); // the byte after a (repeated) start is an address
  assert.ok(!a.some(x => x.kind === 'error'));
});

test('I2C: a transfer cut by a STOP in the middle of a byte is a short byte error', () => {
  const { scl, sda, end } = i2cLines([0xA0, 0xFF], { cut: 1 });
  const a = D.decodeI2c(scl, sda, end);
  const err = a.find(x => x.kind === 'error');
  assert.ok(err, 'error found'); assert.match(err.err, /[45] of 8 bits/);
  assert.equal(a.at(-1).kind, 'stop');
});

test('I2C: data that changes at the very instant SCL falls or rises is still read right', () => {
  const scl = [[0, 1]], sda = [[0, 1]]; let t = 10e-6;
  const at = (c, d) => { scl.push([t, c]); sda.push([t, d]); t += 4e-6; };
  at(1, 0);
  for (const bit of [1, 0, 1, 0, 0, 1, 1, 0]) { at(0, bit); at(1, bit); }
  at(0, 0); at(1, 0); at(0, 0); at(1, 0); at(1, 1);
  const a = D.decodeI2c(edges(scl), edges(sda), t);
  assert.equal(a.find(x => x.kind === 'addr').value, 0b1010011);
  assert.equal(a.find(x => x.kind === 'addr').rw, 0);
});

/** SPI mode 0..3, 8 bits MSB first, CS low during the word. */
function spiLines(words, { cpol = 0, cpha = 0, q = 1e-6, cs = true, bits = 8, cutAt = -1, lsb = false } = {}) {
  const clk = [[0, cpol]], mosi = [[0, 0]], miso = [[0, 0]], csl = [[0, 1]]; let t = 5e-6;
  const ck = (c, o, i) => { clk.push([t, c]); mosi.push([t, o]); miso.push([t, i]); t += q; };
  words.forEach((w, n) => {
    csl.push([t, 0]); t += q;
    const cnt = n === cutAt ? bits - 3 : bits;
    for (let k = 0; k < cnt; k++) {
      const o = lsb ? (w.o >> k) & 1 : (w.o >> (bits - 1 - k)) & 1, i = lsb ? (w.i >> k) & 1 : (w.i >> (bits - 1 - k)) & 1;
      if (cpha === 0) { ck(cpol, o, i); ck(1 - cpol, o, i); ck(cpol, o, i); }       // data set while idle, sampled at the first edge
      else { ck(1 - cpol, o, i); ck(cpol, o, i); }                                     // data set on the first edge, sampled on the second
    }
    t += q; csl.push([t, 1]); t += 3 * q;
  });
  return { clk: edges(clk, cpol), mosi: edges(mosi, 0), miso: edges(miso, 0), cs: cs ? edges(csl, 1) : null, end: t };
}

test('SPI in all four modes decodes MOSI and MISO words', () => {
  for (const [cpol, cpha] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
    const L = spiLines([{ o: 0xA5, i: 0x3C }, { o: 0x01, i: 0xFE }], { cpol, cpha });
    const a = D.decodeSpi({ clk: L.clk, mosi: L.mosi, miso: L.miso, cs: L.cs }, { ...D.SPI_DEFAULT, cpol, cpha }, L.end);
    const mo = a.filter(x => x.track === 'MOSI' && x.kind === 'data').map(x => x.value);
    const mi = a.filter(x => x.track === 'MISO' && x.kind === 'data').map(x => x.value);
    assert.deepEqual(mo, [0xA5, 0x01], `mode ${cpol}${cpha} MOSI`);
    assert.deepEqual(mi, [0x3C, 0xFE], `mode ${cpol}${cpha} MISO`);
  }
});

test('SPI: LSB first, 12-bit words, and no chip select (words by bit count)', () => {
  const L = spiLines([{ o: 0xABC, i: 0 }], { bits: 12, cs: false });
  const a = D.decodeSpi({ clk: L.clk, mosi: L.mosi }, { ...D.SPI_DEFAULT, bits: 12 }, L.end);
  assert.equal(a[0].value, 0xABC); assert.equal(a[0].text, '0xABC');
  const M = spiLines([{ o: 0x81, i: 0 }], { lsb: true });
  assert.equal(D.decodeSpi({ clk: M.clk, mosi: M.mosi, cs: M.cs }, { ...D.SPI_DEFAULT, msbFirst: false }, M.end).find(x => x.kind === 'data').value, 0x81);
  const N = spiLines([{ o: 0x12, i: 0 }], { lsb: true });
  assert.equal(D.decodeSpi({ clk: N.clk, mosi: N.mosi, cs: N.cs }, { ...D.SPI_DEFAULT, msbFirst: false }, N.end).find(x => x.kind === 'data').value, 0x12);
});

test('SPI: chip select released in the middle of a word is a short word error and the next word is fine', () => {
  const L = spiLines([{ o: 0xFF, i: 0 }, { o: 0x5A, i: 0 }], { cutAt: 0 });
  const a = D.decodeSpi({ clk: L.clk, mosi: L.mosi, cs: L.cs }, D.SPI_DEFAULT, L.end).filter(x => x.track === 'MOSI');
  const e = a.find(x => x.kind === 'error');
  assert.ok(e); assert.match(e.err, /5 of 8/);
  assert.equal(a.filter(x => x.kind === 'data').at(-1).value, 0x5A);
});

test('SPI ignores clocks while chip select is inactive', () => {
  const L = spiLines([{ o: 0xC3, i: 0 }]);
  const stray = { ...L.clk, t: [...L.clk.t, L.end + 1e-6, L.end + 2e-6], v: [...L.clk.v, 1, 0] };
  const a = D.decodeSpi({ clk: stray, mosi: L.mosi, cs: L.cs }, D.SPI_DEFAULT, L.end + 1e-5);
  assert.deepEqual(a.filter(x => x.kind === 'data' || x.kind === 'error').map(x => x.kind + ':' + x.value), ['data:195']);
});

test('timing of a 1 kHz square wave at 25 % duty', () => {
  const s = [[0, 0]]; for (let k = 0; k < 10; k++) { s.push([k * 1e-3, 1]); s.push([k * 1e-3 + 0.25e-3, 0]); }
  const m = D.measureChannel(edges(s, 0), 0, 10e-3);
  assert.ok(Math.abs(m.freq - 1000) < 1e-6); assert.ok(Math.abs(m.period - 1e-3) < 1e-12);
  assert.ok(Math.abs(m.high - 0.25e-3) < 1e-12); assert.ok(Math.abs(m.low - 0.75e-3) < 1e-12);
  assert.ok(Math.abs(m.duty - 0.25) < 1e-9);
  assert.equal(m.rises, 10); assert.equal(m.falls, 10);
  assert.equal(D.measureChannel(edges([[0, 1]], 1), 0, 1), null);
  const win = D.measureChannel(edges(s, 0), 2e-3, 4.9e-3);
  assert.equal(win.rises, 3);
});

test('timing: a single pulse has a width but no period; jitter shows in min and max', () => {
  const one = D.measureChannel(edges([[0, 0], [1e-3, 1], [1.4e-3, 0]], 0), 0, 1);
  assert.ok(Math.abs(one.high - 0.4e-3) < 1e-12); assert.ok(Number.isNaN(one.period));
  const j = D.measureChannel(edges([[0, 0], [1, 1], [1.5, 0], [2, 1], [2.5, 0], [3.2, 1], [3.7, 0]], 0), 0, 10);
  assert.ok(Math.abs(j.periodMin - 1) < 1e-12 && Math.abs(j.periodMax - 1.2) < 1e-12);
});

test("trigger patterns: decimal, hex and binary with don't-care bits", () => {
  assert.deepEqual(D.parsePattern('5'), { mask: 0xffffffff, value: 5 });
  assert.equal(D.parsePattern('0x1F').value, 31);
  const p = D.parsePattern('b10x1');
  assert.ok(D.patternMatches(p, 0b1001) && D.patternMatches(p, 0b1011));
  assert.ok(!D.patternMatches(p, 0b1000) && !D.patternMatches(p, 0b0011));
  assert.equal(D.parsePattern('hello'), null); assert.equal(D.parsePattern(''), null);
  assert.ok(!D.patternMatches(D.parsePattern('0'), NaN));
});

test('bus grouping: bits merge into one value, same-instant edges apply together, unknown bits make the bus unknown', async () => {
  const B = await import('../src/logic/buses.ts');
  const b0 = edges([[0, 0], [1, 1], [2, 0], [3, 1]], 0), b1 = edges([[0, 0], [2, 1], [3, 1]], 0), b2 = edges([[0, 0], [3, 1]], 0);
  const m = B.mergeBus([b0, b1, b2]);
  assert.deepEqual(m.t, [1, 2, 3]); assert.deepEqual(m.v, [1, 2, 7]); assert.equal(m.base, 0);
  // a counter step 1 -> 2 changes two bits at t = 2: no 0 or 3 appears in between
  const x = B.mergeBus([edges([[1, 1], [2, 0]], 0), edges([[2, 1]], 0)]);
  assert.deepEqual(x.v, [1, 2]);
  const u = B.mergeBus([{ t: [5], v: [1], base: NaN }, edges([[0, 1]], 0)]);
  assert.ok(Number.isNaN(u.base)); assert.deepEqual(u.v, [3]);
  assert.equal(B.fmtBus(0x41, 8, 'ascii'), "'A'"); assert.equal(B.fmtBus(0x07, 8, 'ascii'), '0x07');
  assert.equal(B.fmtBus(5, 4, 'bin'), '0101'); assert.equal(B.fmtBus(NaN, 4, 'hex'), 'X'); assert.equal(B.fmtBus(255, 8, 'dec'), '255');
});

test('channel guesses from names', () => {
  assert.deepEqual(D.guessChannels('i2c', ['U1.out2', 'SDA', 'SCL']), { scl: 'SCL', sda: 'SDA' });
  assert.deepEqual(D.guessChannels('i2c', ['U1.out0', 'U1.out1']), { scl: 'U1.out0', sda: 'U1.out1' });
  assert.deepEqual(D.guessChannels('uart', ['CLK', 'TX', 'RX']), { line: 'TX' });
  assert.deepEqual(D.guessChannels('spi', ['CS', 'SCK', 'MOSI', 'MISO']), { clk: 'SCK', mosi: 'MOSI', miso: 'MISO', cs: 'CS' });
  assert.deepEqual(D.guessChannels('spi', ['a', 'b']), { clk: 'a', mosi: 'b', miso: '', cs: '' });
  assert.deepEqual(D.guessChannels('uart', []), { line: '' });
});

test('auto baud ignores a start-up edge a few nanoseconds after t = 0 (the MCU TX line of the two-MCU example)', () => {
  // idle high, a 5 ns low pulse at t = 0, then 0x7F at 9600 baud, twice, 21 ms apart (as the example sends it)
  const T = 1 / 9600, s = [[0, 1], [1e-9, 0], [2e-9, 1]];
  for (const t0 of [1e-3, 22e-3]) { s.push([t0, 0], [t0 + T, 1], [t0 + 8 * T, 0], [t0 + 9 * T, 1]); }
  const e = edges(s, 1);
  assert.equal(D.estimateBaud(e), 9600);
  const a = D.decodeUart(e, D.UART_DEFAULT, 40e-3);
  assert.deepEqual(a.filter(x => x.kind === 'data').map(x => x.value), [0x7f, 0x7f]);
});

/* ---------------------------------------------------------------- the UART example (examples/interface/uart-transmit-8n1-ctrl.bsc) */
/** The line the example's ctrl script drives: one sample per 1/fs, 30 idle highs, the frame of 0x41 at 10 samples per bit
 *  (start 0, data LSB first, stop 1), 30 idle highs, repeated; the output takes each value at its sample time. */
function ctrlUartLine(byte, { fs = 96000, perBit = 10, idle = 30, periods = 3 } = {}) {
  const seq = [];
  for (let i = 0; i < idle; i++) seq.push(1);
  const frame = [0];
  for (let i = 0; i < 8; i++) frame.push((byte >> i) & 1);
  frame.push(1);
  for (const b of frame) for (let j = 0; j < perBit; j++) seq.push(b);
  for (let i = 0; i < idle; i++) seq.push(1);
  const s = [];
  for (let n = 0; n < seq.length * periods; n++) s.push([n / fs, seq[n % seq.length]]);
  return { e: edges(s, 1), period: seq.length / fs, end: (seq.length * periods) / fs };
}

test('UART example: the ctrl line for "A" has the reference frame, bit by bit, and decodes to 0x41 in every period', () => {
  const { e, period, end } = ctrlUartLine(0x41);
  const T = 1 / 9600, t0 = 30 / 96000; // 312.5 us
  // reference: start low at 312.5 us, then 1,0,0,0,0,0,1,0 (LSB first), stop high; each bit 104.17 us
  const want = [0, 1, 0, 0, 0, 0, 0, 1, 0, 1];
  for (let p = 0; p < 3; p++) assert.deepEqual(want.map((_, k) => D.levelAt(e, p * period + t0 + (k + 0.5) * T)), want);
  // the edges: falls at 312.5 and 520.83 and 1145.83 us, rises at 416.67, 1041.67 and 1250 us (first period)
  const first = Array.from(e.t).slice(0, 6).map(t => +(t * 1e6).toFixed(2));
  assert.deepEqual(first, [312.5, 416.67, 520.83, 1041.67, 1145.83, 1250]);
  for (const cfg of [{ ...D.UART_DEFAULT, baud: 9600 }, D.UART_DEFAULT]) { // 9600 set, and Auto
    const a = D.decodeUart(e, cfg, end);
    assert.equal(a.length, 3);
    a.forEach((x, p) => {
      assert.equal(x.kind, 'data'); assert.equal(x.value, 0x41); assert.equal(x.text, '0x41'); assert.equal(D.annText(x, 'ascii'), 'A');
      assert.ok(Math.abs(x.t0 - (p * period + t0)) < 1e-12, `frame ${p} starts at ${x.t0}`);
      assert.ok(Math.abs(x.t1 - (p * period + t0 + 10 * T)) < 1e-12);
    });
  }
  // a frame still arriving when the record ends is left for later
  assert.equal(D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600 }, t0 + 5 * T).length, 0);
});

test('UART: bit order matters (0x41 LSB first read MSB first is 0x82), and several bytes keep their order', () => {
  const { e, end } = uartLine([0x41]);
  assert.equal(D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600, msbFirst: true }, end)[0].value, 0x82);
  const text = 'BetterSPICE\r\n', many = uartLine([...text].map(c => c.charCodeAt(0)), { gap: 0 });
  const a = D.decodeUart(many.e, { ...D.UART_DEFAULT, baud: 9600 }, many.end);
  assert.equal(a.map(x => String.fromCharCode(x.value)).join(''), text);
  assert.ok(a.every(x => x.kind === 'data'));
});

test('UART parity: odd parity frames decode clean, and the wrong parity setting flags every frame', () => {
  const bytes = [0x41, 0x42, 0x43, 0x00, 0xff];
  const { e, end } = uartLine(bytes, { parity: 'odd' });
  const odd = D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600, parity: 'odd' }, end);
  assert.deepEqual(odd.map(x => [x.kind, x.value]), bytes.map(b => ['data', b]));
  const even = D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600, parity: 'even' }, end);
  assert.deepEqual(even.map(x => x.kind), bytes.map(() => 'error'));
  assert.ok(even.every(x => /parity/.test(x.err) && /parity/.test(x.text)));
});

test('UART inverted idle: an idle-low line decodes only with inverted set', () => {
  const { e, end } = uartLine([0x41, 0x5a], { invert: true });
  assert.deepEqual(D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600, invert: true }, end).map(x => [x.kind, x.value]), [['data', 0x41], ['data', 0x5a]]);
  const plain = D.decodeUart(e, { ...D.UART_DEFAULT, baud: 9600 }, end);
  assert.ok(!plain.some(x => x.kind === 'data' && (x.value === 0x41 || x.value === 0x5a)));
});

test('UART baud mismatch: at half or double the rate no "A" reads clean and the frames are flagged; within 3 % they read right', () => {
  const { e, end } = ctrlUartLine(0x41, { periods: 6 });
  for (const baud of [4800, 19200]) {
    const a = D.decodeUart(e, { ...D.UART_DEFAULT, baud }, end);
    assert.ok(a.length >= 5, `${baud}: ${a.length} annotations`);
    assert.ok(!a.some(x => x.kind === 'data' && x.value === 0x41), `${baud} read a clean 0x41`);
    // like a hardware UART at the wrong rate it loses step (some frames are swallowed or read as other bytes), but at
    // least half of what it reports is marked as a glitch or a framing error, the first frame included
    assert.ok(a.filter(x => x.kind === 'error').length * 2 >= a.length, `${baud}: too few errors`);
    assert.equal(a[0].kind, 'error'); assert.ok(Math.abs(a[0].t0 - 30 / 96000) < 1e-12);
  }
  // a receiver sampling mid-bit tolerates a few per cent, as a hardware UART does
  for (const baud of [9312, 9888]) assert.deepEqual(D.decodeUart(e, { ...D.UART_DEFAULT, baud }, end).map(x => [x.kind, x.value]), Array(6).fill(['data', 0x41]));
});

test('I2C: a record that ends during the acknowledge clock gives an ACK that starts before it ends', () => {
  // (the example i2c-master-write-byte paused between the ninth clock's rising and falling edges drew an ACK from
  // 192.5 us to 191.9 us: timed from the last data bit instead of its own clock)
  const { scl, sda, end } = i2cLines([0x48 << 1, 0x5A]);
  const full = D.decodeI2c(scl, sda, end);
  const lastAck = full.filter(x => x.kind === 'ack').at(-1);
  const cutAt = lastAck.t0 + 2e-6;
  const cut = e => { const t = [], v = []; for (let i = 0; i < e.t.length; i++) if (e.t[i] <= cutAt) { t.push(e.t[i]); v.push(e.v[i]); } return { t, v, base: e.base }; };
  const a = D.decodeI2c(cut(scl), cut(sda), cutAt);
  const ack = a.at(-1);
  assert.equal(ack.kind, 'ack');
  assert.ok(Math.abs(ack.t0 - lastAck.t0) < 1e-12);
  assert.ok(ack.t1 >= ack.t0 && ack.t1 <= cutAt + 1e-12, `ACK from ${ack.t0} to ${ack.t1}`);
  assert.ok(a.every(x => x.t1 >= x.t0));
});
