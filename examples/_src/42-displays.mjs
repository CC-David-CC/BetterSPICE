import { withLay } from './_lay.mjs';

// Multiplexed displays, keypads and addressable LEDs driven by ctrl blocks (Rhai firmware).
const sim = (stop, speed, dt = 1e-6) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const bus = (p, n, s = 0) => Array.from({ length: n }, (_, i) => p + (i + s));

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Displays';

  const charlieCode = `fn init(s) { s.n = 0; s.hi = [0, 1, 0, 2, 1, 2]; s.lo = [1, 0, 2, 0, 2, 1]; }
fn step(s, t, ain) {
  let k = s.n % 6;
  let h = s.hi[k]; let l = s.lo[k];
  for i in 0..3 { dout(i, i == h); dout(3 + i, !(i == h || i == l)); }
  s.n += 1;
}`;
  def({ slug: 'charlieplexing-3-pins-6-leds', category: cat, name: 'Charlieplexing: 3 pins drive 6 LEDs',
    description: 'Charlieplexing uses three-state outputs to light n(n−1) LEDs from n pins: three lines carry six LEDs, one in each direction between every pair. For each step one line is driven high, one low and the third is switched to high impedance by its tri-state buffer, so exactly one LED conducts. The lines swing 3.3 V on purpose: the released line floats, and two LEDs in series through it (about 2 V each) would conduct a ghost current of 0.5 to 0.9 mA from 5 V, but not from 3.3 V (about 1 µA here). A controller steps through all six at 6 kHz (the eye sees them all lit).',
    sim: sim(1.2e-3, 1.2e-4, 5e-7) }, L => {
    L.sym('U1', 'ctrl', [20, 24], 'r', { inputs: 1, outputs: 6, fs: 6000, vhi: 3.3, vref: 3.3, code: charlieCode }, undefined, ['GND', 'D0', 'D1', 'D2', 'E0', 'E1', 'E2', 'GND']);
    for (let i = 0; i < 3; i++) L.gate('T' + i, 'tri_buf', [40, 14 + i * 12], ['D' + i, 'E' + i, 'L' + i], { vcc: 3.3 });
    const pairs = [[0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1]];
    pairs.forEach(([a, b], i) => {
      const x = 56 + (i % 3) * 14, y = 12 + Math.floor(i / 3) * 12;
      L.two('R' + i, 'res', [x, y], 'r', 3, { r: 330 }, undefined, ['L' + a, '-']);
      L.two('D' + a + b, 'led', [x + 3, y], 'r', 4, { color: i % 2 ? 'green' : 'red' }, undefined, ['-', 'L' + b]);
    });
    probes(L, 'L0', 'L1', 'L2');
    pairs.forEach(([a, b]) => L.probeI(`I LED ${a}${b}`, 'D' + a + b));
  });

  const heart = [0x66, 0xFF, 0xFF, 0xFF, 0x7E, 0x3C, 0x18, 0x00];
  const matrixCode = `fn init(s) { s.n = 0; s.pat = [${heart.join(', ')}]; }
fn step(s, t, ain) {
  let r = s.n % 8; let bits = s.pat[r];
  for i in 0..8 { dout(i, i == r); dout(8 + i, ((bits >> (7 - i)) & 1) == 0); }
  s.n += 1;
}`;
  def({ slug: 'led-matrix-8x8-row-scan', category: cat, name: '8x8 LED matrix with row scanning (heart)',
    description: 'A matrix needs only 16 pins instead of 64: the controller raises one row at a time while the 330 Ω-limited columns sink current for the pixels that should be lit in that row, and scans all eight rows 1000 times a second so persistence of vision builds a heart-shaped picture. The probes show the one-hot row scan and the column drive pattern (a column is low where its pixel is lit).',
    sim: sim(2e-3, 2e-4, 5e-7) }, L => {
    L.sym('U1', 'ctrl', [22, 30], 'r', { inputs: 1, outputs: 16, fs: 8000, vhi: 5, vref: 5, rout: 2, code: matrixCode }, undefined, ['GND', ...bus('R', 8, 1), ...bus('CX', 8, 1), 'GND']);
    for (let i = 1; i <= 8; i++) L.two('RC' + i, 'res', [40, 12 + (i - 1) * 4 + 1], 'r', 3, { r: 330 }, undefined, ['CX' + i, 'C' + i]);
    L.sym('M1', 'ledmatrix', [78, 28], 'r', {}, 'row_anode', [...bus('R', 8, 1), ...bus('C', 8, 1)]);
    probes(L, bus('R', 8, 1), bus('CX', 8, 1));
  });

  const digits = [0x06, 0x5B, 0x4F, 0x66];
  const muxCode = `fn init(s) { s.n = 0; s.pat = [${digits.join(', ')}]; }
fn step(s, t, ain) {
  let d = s.n % 4; let seg = s.pat[d];
  for i in 0..8 { dout(i, ((seg >> i) & 1) == 1); }
  for j in 0..4 { dout(8 + j, j != d); }
  s.n += 1;
}`;
  def({ slug: 'seven-segment-4-digit-multiplex', category: cat, name: '4-digit 7-segment display with multiplexing',
    description: 'Four digits share one set of segment lines: the controller puts the segment pattern of one digit on a–g, pulls that digit’s common cathode low and moves on after 250 µs, refreshing all four digits 1000 times a second, so 12 pins show "1234" instead of 32. The digit-select lines are low for 25 % of the time each.',
    sim: sim(2e-3, 2e-4, 5e-7) }, L => {
    L.sym('U1', 'ctrl', [22, 24], 'r', { inputs: 1, outputs: 12, fs: 4000, vhi: 5, vref: 5, rout: 2, code: muxCode }, undefined, ['GND', ...'abcdefg'.split('').map(k => 'S' + k), 'SP', 'D1', 'D2', 'D3', 'D4', 'GND']);
    const seg = [...'abcdefg'.split('').map(k => 'S' + k), 'SP'];
    seg.forEach((n, i) => L.two('R' + i, 'res', [40, 12 + i * 3 + 1], 'r', 3, { r: 330 }, undefined, [n, 'L' + n]));
    const n = {}; 'abcdefg'.split('').forEach(k => { n[k] = 'LS' + k; }); n.dp = 'LSP'; n.d1 = 'D1'; n.d2 = 'D2'; n.d3 = 'D3'; n.d4 = 'D4';
    L.sym('DS', 'seg7x4', [66, 24], 'r', {}, 'cc', n);
    probes(L, 'D1', 'D2', 'D3', 'D4', 'Sa', 'Sb', 'Sc', 'Sd', 'Se', 'Sf', 'Sg');
  });

  const scanCode = `fn init(s) { s.n = 0; s.code = 0; s.ph = 0; }
fn step(s, t, ain) {
  let c = s.n % 4;
  if s.n > 0 {
    let pc = (s.n - 1) % 4;
    for r in 0..4 { if ain[r] > 2.5 { s.code = r * 4 + pc; } }
  }
  for i in 0..4 { dout(i, i == c); }
  for b in 0..4 { dout(4 + b, ((s.code >> b) & 1) == 1); }
  s.n += 1;
}`;
  def({ slug: 'keypad-4x4-matrix-scan', category: cat, name: '4x4 keypad matrix scanning',
    description: 'Sixteen keys need only eight pins: the controller drives the four column lines high one after another and reads the four row lines (held low by 10 kΩ resistors). A pressed key connects its column to its row. Here the key in row 1, column 2 is held down, so the scan finds it and reports its number 6 on the four code LEDs.',
    sim: sim(2e-3, 2e-4, 1e-6) }, L => {
    L.supply(3, 4);
    L.sym('U1', 'ctrl', [24, 30], 'r', { inputs: 4, outputs: 8, fs: 20000, vhi: 5, vref: 5, code: scanCode }, undefined, ['RW0', 'RW1', 'RW2', 'RW3', 'CL0', 'CL1', 'CL2', 'CL3', 'Q0', 'Q1', 'Q2', 'Q3', 'GND']);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) L.sym(`K${r}${c}`, 'sw', [52 + c * 12, 14 + r * 7], 'r', { state: r === 1 && c === 2 ? 1 : 0 }, 'push_no', ['CL' + c, 'RW' + r]);
    for (let r = 0; r < 4; r++) L.two('RP' + r, 'res', [102, 12 + r * 7], 'd', 3, { r: 10000 }, undefined, ['RW' + r, 'GND']);
    for (let b = 0; b < 4; b++) L.ledh('DQ' + b, 108, 12 + b * 5, 'Q' + b, ['red', 'yellow', 'green', 'blue'][b]);
    probes(L, 'CL0', 'CL1', 'CL2', 'CL3', 'RW1', 'Q0', 'Q1', 'Q2', 'Q3');
  });

  def({ slug: 'led-bar-graph-level-meter', category: cat, name: 'LED bar graph level meter (LM3914 style)',
    description: 'A ladder of nine equal resistors makes eight reference levels, eight comparators compare the input with each and drive one LED of a bar graph through a 330 Ω resistor: the bar grows with the input voltage, one more LED for every 0.56 V. The input sweeps from 0 to 5 V and back. This is the dot/bar principle of the LM3914 and of VU meters.',
    sim: sim(20e-3, 2e-3, 2e-5) }, L => {
    L.vpl('VI', 3, 4, 'VIN', [[0, 0], [10e-3, 5], [20e-3, 0]]); L.supply(9, 4);
    // the ladder in two columns and the comparators in two columns of four (one tall column was 0.38 of a window)
    for (let i = 0; i < 9; i++) L.two('RL' + i, 'res', [i < 5 ? 20 : 26, 10 + 6 * (i % 5)], 'd', 4, { r: 1000 }, undefined, [i === 0 ? 'VCC' : 'REF' + (9 - i), i === 8 ? 'GND' : 'REF' + (8 - i)]);
    for (let k = 1; k <= 8; k++) {
      const cx = k <= 4 ? 38 : 64, cy = 10 + 9 * ((k - 1) % 4);
      L.sym('C' + k, 'comparator', [cx, cy], 'r', {}, undefined, ['VIN', 'REF' + k, 'O' + k, 'VCC', 'GND']);
      L.two('RD' + k, 'res', [cx + 10, cy], 'r', 4, { r: 330 }, undefined, ['O' + k, 'A' + k]);
    }
    const n = []; for (let k = 1; k <= 8; k++) n.push('A' + k, 'GND');
    L.sym('B1', 'led_bar', [88, 24], 'r', { color: 'green' }, '8', n);
    probes(L, 'VIN', ...bus('O', 8, 1));
  });

  const wsBits = (g, r, b) => [g, r, b].flatMap(v => Array.from({ length: 8 }, (_, i) => (v >> (7 - i)) & 1));
  const frame = [...wsBits(0, 255, 0), ...wsBits(255, 0, 0), ...wsBits(0, 0, 255)];
  const wsCode = `fn init(s) {
  s.n = 0; s.seq = [];
  for b in [${frame.join(', ')}] {
    if b == 1 { for i in 0..7 { s.seq.push(1); } for i in 0..3 { s.seq.push(0); } }
    else { for i in 0..3 { s.seq.push(1); } for i in 0..7 { s.seq.push(0); } }
  }
  for i in 0..600 { s.seq.push(0); }
}
fn step(s, t, ain) {
  let k = s.n % s.seq.len();
  dout(0, s.seq[k] == 1);
  s.n += 1;
}`;
  def({ slug: 'ws2812-chain-ctrl', category: cat, name: 'WS2812 addressable LED chain driven by a controller',
    description: 'Each WS2812 takes the first 24 bits (green, red, blue) from its data input, then passes everything that follows on to the next LED with regenerated timing. One data pin from the controller sets three LEDs (red, green, blue): a 0 bit is a 0.375 µs high pulse in a 1.25 µs slot, a 1 bit is 0.875 µs high, and a low of 75 µs (600 controller clocks at 8 MHz, longer than the 50 µs reset time, the 150 µs run shows the first 60 µs of it) latches the frame. DOUT1 carries 48 pulses, DOUT2 24.',
    sim: sim(150e-6, 1.5e-5, 5e-8) }, L => {
    L.supply(3, 4);
    L.sym('U1', 'ctrl', [20, 20], 'r', { inputs: 1, outputs: 1, fs: 8000000, vhi: 5, vref: 5, code: wsCode }, undefined, ['GND', 'DIN1', 'GND']);
    ['1', '2', '3'].forEach((k, i) => L.sym('W' + k, 'ws2812', [42 + i * 22, 22], 'r', {}, undefined, ['VCC', i < 2 ? 'DIN' + (i + 2) : 'DOUT3', 'GND', 'DIN' + k]));
    probes(L, 'DIN1', 'DIN2', 'DIN3');
  });
}

// ---------------------------------------------------------------------------------------------------------------
const rise = (R, n, a = 0, b = Infinity) => R.edges(n, 'rise').filter(t => t > a && t < b).length;
export const checks = {
  'charlieplexing-3-pins-6-leds': R => R.each(1 / 6000, 6, (t) => { const on = [[0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1]].filter(([a, b]) => R.v(`I(D${a}${b})`, t) > 2e-3).length; return on === 1 ? undefined : `${on} LEDs on`; }, { phase: 0.5, t0: 0.4e-3 }),
  'led-matrix-8x8-row-scan': R => {
    const bad = []; const pat = [0x66, 0xFF, 0xFF, 0xFF, 0x7E, 0x3C, 0x18, 0x00];
    for (let k = 1; k <= 8; k++) { const t = R.edges('R' + k, 'rise').find(x => x > 0.5e-3); if (!t) { bad.push('row ' + k + ' never scanned'); continue; } const got = bus('CX', 8, 1).reduce((a, n, i) => a | ((R.b(n, t + 6e-5) ? 0 : 1) << (7 - i)), 0); if (got !== pat[k - 1]) bad.push(`row ${k}: columns ${got.toString(16)}, expected ${pat[k - 1].toString(16)}`); const d = R.duty('R' + k, 1e-3, 2e-3); if (Math.abs(d - 0.125) > 0.02) bad.push(`row ${k} duty ${d.toFixed(3)}`); }
    return bad.slice(0, 4);
  },
  'seven-segment-4-digit-multiplex': R => {
    const bad = []; const want = [0x06, 0x5B, 0x4F, 0x66];
    for (let d = 0; d < 4; d++) { const t = R.edges('D' + (d + 1), 'fall').find(x => x > 0.5e-3); if (!t) { bad.push('digit ' + (d + 1) + ' never selected'); continue; } const got = 'abcdefg'.split('').reduce((a, k, i) => a | (R.b('S' + k, t + 1e-4) << i), 0); if (got !== want[d]) bad.push(`digit ${d + 1}: segments ${got.toString(16)}, expected ${want[d].toString(16)}`); const du = 1 - R.duty('D' + (d + 1), 1e-3, 2e-3); if (Math.abs(du - 0.25) > 0.03) bad.push(`digit ${d + 1} on-time ${du.toFixed(2)}`); }
    return bad.slice(0, 4);
  },
  'keypad-4x4-matrix-scan': R => { const w = R.word(['Q0', 'Q1', 'Q2', 'Q3'], 1.8e-3); return w === 6 ? [] : [`key code ${w}, expected 6`]; },
  'led-bar-graph-level-meter': R => R.each(1e-3, 19, (t) => { const v = R.v('VIN', t); if (Math.abs(((v * 9 / 5) % 1) - 0.5) > 0.4) return; const n = bus('O', 8, 1).filter(k => R.b(k, t)).length; return n === Math.floor(v * 9 / 5) ? undefined : `VIN ${v.toFixed(2)}: ${n} LEDs, expected ${Math.floor(v * 9 / 5)}`; }, { phase: 0.5, t0: 0.5e-3 }),
  'ws2812-chain-ctrl': R => { const a = rise(R, 'DIN1', 0, 100e-6), b = rise(R, 'DIN2', 1e-6, 120e-6), c = rise(R, 'DIN3', 1e-6, 140e-6); return (a === 72 || a === 71) && Math.abs(b - 48) <= 1 && Math.abs(c - 24) <= 1 ? [] : [`pulses ${a} / ${b} / ${c}, expected 72 / 48 / 24`]; },
};
