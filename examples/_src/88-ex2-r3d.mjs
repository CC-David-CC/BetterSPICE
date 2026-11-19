import { h2 } from './_ex2.mjs';

// EX2 round 3, batch D: addressable LEDs, seven segment and matrix displays, hand-placed.
const sim = (stop, speed, dt = 2e-8, vRange = 5, maxStep = dt * 2.5) => ({ dt, speed, vRange, simulate: { stop, maxStep } });
// WS2812 data line: 1.25 us per bit, a 0 is 0.4 us high, a 1 is 0.8 us high, then more than 50 us low latches the frame
const wsPts = (frames, vhi, end, t0 = 2e-6) => {
  const pts = [[0, 0]], tr = 5e-9; let t = t0;
  const edge = (tt, v) => { pts.push([+(tt).toFixed(9), pts[pts.length - 1][1]], [+(tt + tr).toFixed(9), v]); };
  for (const fr of frames) {
    for (const [g, r, b] of fr) for (const v of [g, r, b]) for (let k = 7; k >= 0; k--) { const hi = (v >> k) & 1 ? 0.8e-6 : 0.4e-6; edge(t, vhi); edge(t + hi, 0); t += 1.25e-6; }
    t += 60e-6;
  }
  pts.push([end, 0]); return pts;
};

const lines = (...l) => l.join('\n') + '\n';
const MASK = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111];
// four digit multiplexed readout program: n is the number shown, dp the digit (0 to 3) that gets the decimal point, -1 for none
const scanCode = (pre, update, dpDigit) => lines(...pre,
  'pin SA out', 'pin SB out', 'pin SC out', 'pin SD out', 'pin SE out', 'pin SF out', 'pin SG out', 'pin SDP out',
  'pin D1 out', 'pin D2 out', 'pin D3 out', 'pin D4 out', 'k = 0',
  ...update,
  'every 1ms', '  D1 off', '  D2 off', '  D3 off', '  D4 off',
  '  if k == 0', '    v = floor(n / 1000) % 10', '  else if k == 1', '    v = floor(n / 100) % 10', '  else if k == 2', '    v = floor(n / 10) % 10', '  else', '    v = n % 10', '  end',
  ...MASK.flatMap((m, i) => [`  ${i ? 'else if' : 'if'} v == ${i}`, `    mask = ${m}`]), '  end',
  ...'ABCDEFG'.split('').map((l, i) => `  S${l} = (mask >> ${i}) & 1`),
  dpDigit >= 0 ? `  SDP = k == ${dpDigit}` : '  SDP = 0',
  '  if k == 0', '    D1 on', '  else if k == 1', '    D2 on', '  else if k == 2', '    D3 on', '  else', '    D4 on', '  end',
  '  k = (k + 1) % 4', 'end');
// MCU U1 at [14, 26] with 12 outputs, 330 ohm network, 4 digit common cathode display, ULN2003 digit sinks mirrored on the right
const segBoard = (c, H, code, extra) => {
  c.sym('U1', 'mcu', [14, 26], 'r', { code });
  H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
  c.sym('RN', 'rnet', [24, 22], 'r', { r: 330 }, 'iso8');
  c.sym('DS', 'seg7x4', [35, 22], 'r', { color: 'red', vf: 2 }, 'cc');
  ['sa', 'sb', 'sc', 'sd', 'se', 'sf', 'sg', 'sdp'].forEach((k, i) => { H.w('U1.' + k, 'RN.a' + (i + 1)); H.w('RN.b' + (i + 1), 'DS.' + 'abcdefg'.split('').concat('dp')[i]); });
  c.sym('U2', 'darr', [47, 19], 'ml', {}, 'uln2003');
  ['d1', 'd2', 'd3', 'd4'].forEach((k, i) => H.w('DS.' + k, 'U2.out' + (4 - i)));
  H.stubs('U1', { d1: 'D1', d2: 'D2', d3: 'D3', d4: 'D4' });
  H.stubs('U2', { in4: 'D1', in3: 'D2', in2: 'D3', in1: 'D4', in5: 0, in6: 0, in7: 0, out5: 0, out6: 0, out7: 0 });
  H.up('U2.com', 2, 'VCC'); H.down('U2.gnd');
  H.rail('V3', 4, 44, 3.3, 'VCC');
};

// 8 by 8 scan program: frames is a list of 8 row bytes (bit 7 = column 1); activeLowCols true for a row-anode matrix, false for row-cathode with row sinks
const matrixCode = (pre, frames, frameMs, activeLowCols) => {
  const pat = [];
  frames.forEach((fr, f) => fr.forEach((b, k) => pat.push(`  ${pat.length ? 'else if' : 'if'} f == ${f} and k == ${k}`, `    p = ${b}`)));
  return lines(...pre,
    ...Array.from({ length: 8 }, (_, i) => `pin R${i + 1} out`), ...Array.from({ length: 8 }, (_, i) => `pin C${i + 1} out`), 'k = 0', 'f = 0',
    `every ${frameMs}ms`, `  f = (f + 1) % ${frames.length}`, 'end',
    'every 1ms', ...pat, '  end',
    ...Array.from({ length: 8 }, (_, i) => `  R${i + 1} = k == ${i}`),
    ...Array.from({ length: 8 }, (_, j) => `  C${j + 1} = ${activeLowCols ? '1 - ' : ''}((p >> ${7 - j}) & 1)`),
    '  k = (k + 1) % 8', 'end');
};

export default function (def) {
  def({ slug: 'ws2812-three-led-chain-3v3-level-shifter-bulk-capacitor', category: 'Displays', name: 'Three WS2812 LEDs on 5 V driven from a 3.3 V controller through a level shifter',
    description: 'A WS2812 wants a data high of at least 0.7 times its 5 V supply, which a 3.3 V controller does not deliver. A level shifter powered from 3.3 V and 5 V lifts the data to 5 V, a 330 Ω resistor damps the line, and a 470 µF capacitor on the 5 V rail takes the current steps. One frame sets three LEDs, orange, white and purple, and the supply current follows the colours.',
    tags: ['ws2812', 'lvlshift', 'level shifter', 'addressable led', 'rgb'],
    sim: sim(1.8e-4, 1.8e-5, 2e-8, 6, 5e-8) }, c => {
    const H = h2(c);
    H.rail('V5', 4, 36, 5, 'V5'); H.rail('V3', 14, 36, 3.3, 'VCC');
    H.pw('VD', 14, 14, 'DATA', wsPts([[[80, 255, 0], [64, 64, 64], [0, 128, 128]]], 3.3, 1.8e-4));
    c.sym('U1', 'lvlshift', [24, 14], 'r', {}, '1t45');
    H.w([14, 14], [18, 14], [18, 13], 'U1.a'); H.up('U1.vcca', 2, 'VCC'); H.up('U1.vccb', 4, 'V5'); H.down('U1.gnd');
    H.stubs('U1', { dir: 'VCC' });
    c.two('R1', 'res', [29, 14], 'r', 4, { r: 330 }); H.w('U1.b', 'R1.0');
    ['W1', 'W2', 'W3'].forEach((k, i) => { c.sym(k, 'ws2812', [44 + 14 * i, 14], 'r', {}); H.up(k + '.vdd', 2, 'V5'); H.down(k + '.gnd'); });
    H.w('R1.1', 'W1.din'); H.w('W1.dout', 'W2.din'); H.w('W2.dout', 'W3.din');
    c.two('RT', 'res', [79, 14], 'd', 4, { r: 100000 }); H.w('W3.dout', 'RT.0'); H.gnd('RT.1');
    c.two('CB', 'cap', [38, 6], 'd', 4, { c: 470e-6, esr: 0.05 }); H.lab('V5', 'CB.0'); H.gnd('CB.1');
    H.pr('DATA', [14, 14]); H.pr('DIN1', 'R1.1'); H.pr('DIN2', 'W2.din'); H.pr('DIN3', 'W3.din');
    H.i('I LED1', 'W1', 'vdd'); H.i('I LED2', 'W2', 'vdd'); H.i('I LED3', 'W3', 'vdd');
  });

  def({ slug: 'ws2812-status-led-3v3-data-through-a-diode-dropped-supply', category: 'Displays', name: 'Single WS2812 status LED that a 3.3 V pin drives directly, through a diode-dropped supply',
    description: 'A WS2812 needs a data high of 0.7 times its supply. Fed from 5 V through a diode that drops 0.7 V, the LED runs on 4.3 V and needs 3.0 V on DIN, so a 3.3 V controller pin drives it with no level shifter. The controller sends a red frame at 2 µs and a blue frame at 92 µs. The data resistor is 330 Ω and the LED supply has a 100 nF capacitor.',
    tags: ['ws2812', 'status led', 'diode drop', 'addressable led', 'rgb'],
    sim: sim(2.2e-4, 2.2e-5, 2e-8, 6, 5e-8) }, c => {
    const H = h2(c);
    H.rail('V5', 4, 30, 5, 'V5');
    H.pw('VD', 14, 14, 'DATA', wsPts([[[0, 255, 0]], [[0, 0, 255]]], 3.3, 2.2e-4));
    c.two('R1', 'res', [22, 14], 'r', 4, { r: 330 }); H.w([14, 14], 'R1.0');
    c.sym('W1', 'ws2812', [36, 14], 'r', {});
    H.w('R1.1', 'W1.din'); H.down('W1.gnd');
    c.two('D1', 'diode', [36, 4], 'd', 4, { is: 1e-9, n: 1.8, rs: 0.05 }); H.lab('V5', 'D1.0'); H.w('D1.1', 'W1.vdd');
    c.two('CB', 'cap', [30, 6], 'd', 4, { c: 100e-9 }); c.wire([36, 8], [33, 8], [33, 6], [30, 6]); H.gnd('CB.1');
    c.two('RT', 'res', [43, 14], 'd', 4, { r: 100000 }); H.w('W1.dout', 'RT.0'); H.gnd('RT.1');
    H.pr('DATA', [14, 14]); H.pr('DIN', 'R1.1'); H.pr('VLED', 'D1.1'); H.i('I LED', 'W1', 'vdd');
  });

  def({ slug: 'mcu-four-digit-counter-multiplexed-seven-segment', category: 'Displays', name: 'Four-digit seven-segment counter with multiplexed digits and ULN2003 digit drivers',
    description: 'Twelve microcontroller pins drive a 4-digit common-cathode display: eight segment lines through a 330 Ω network and four digit lines that a ULN2003 turns into current sinks for the digit cathodes. The program lights one digit per millisecond, so every digit is on a quarter of the time at 250 Hz. It shows a number that counts up every 100 ms from 12.34, with the decimal point after the second digit.',
    tags: ['seg7x4', 'multiplexing', 'mcu', 'darr', 'display'],
    sim: { dt: 2e-5, speed: 0.03, vRange: 3.5, simulate: { stop: 0.3, maxStep: 5e-5 } } }, c => {
    const H = h2(c);
    segBoard(c, H, scanCode(['# multiplexed 4 digit counter, one digit per millisecond', 'n = 1234'], ['every 100ms', '  n = n + 1', '  if n > 9999', '    n = 0', '  end', 'end'], 1));
    H.pr('D1', 'U1.d1'); H.pr('D2', 'U1.d2'); H.pr('SA', 'U1.sa'); H.pr('SB', 'U1.sb'); H.pr('SDP', 'U1.sdp'); H.i('I seg a', 'RN', 'a1');
  });

  def({ slug: 'mcu-digital-voltmeter-four-digit-seven-segment-readout', category: 'Displays', name: 'Digital voltmeter that reads an analog input and shows millivolts on a four-digit display',
    description: 'A microcontroller measures a voltage divider on its analog input every 100 ms and shows the result in volts with three decimals on the same multiplexed four-digit display as a counter would use: a decimal point after the first digit, one digit lit per millisecond, a ULN2003 sinking the digit currents. The divider is 10 kΩ over 12 kΩ on 3.3 V, so the display reads 1.800.',
    tags: ['seg7x4', 'voltmeter', 'adc', 'mcu', 'display'],
    sim: { dt: 2e-5, speed: 0.03, vRange: 3.5, simulate: { stop: 0.25, maxStep: 5e-5 } } }, c => {
    const H = h2(c);
    segBoard(c, H, scanCode(['# voltmeter: AIN in volts, shown as millivolts with the decimal point after the first digit', 'pin AIN analog', 'n = 0'],
      ['every 100ms', '  n = round(AIN * 1000)', '  if n > 9999', '    n = 9999', '  end', 'end'], 0));
    c.two('RA', 'res', [6, 14], 'd', 4, { r: 10000 }); H.lab('VCC', 'RA.0');
    c.two('RB', 'res', [6, 18], 'd', 4, { r: 12000 }); H.gnd('RB.1'); H.w('RA.1', [6, 18]);
    H.w([6, 18], 'U1.ain'); H.pr('AIN', [6, 18]);
    H.pr('D1', 'U1.d1'); H.pr('SA', 'U1.sa'); H.pr('SDP', 'U1.sdp');
  });

  const heart = [[0x66, 0xFF, 0xFF, 0xFF, 0x7E, 0x3C, 0x18, 0x00], [0x00, 0x24, 0x7E, 0x7E, 0x3C, 0x18, 0x00, 0x00]];
  def({ slug: 'mcu-beating-heart-8x8-led-matrix-row-scan', category: 'Displays', name: 'Beating heart on an 8x8 LED matrix, scanned by a microcontroller',
    description: 'A common-anode-row 8x8 matrix needs sixteen pins, eight rows and eight columns. The microcontroller raises one row at a time for 1 ms, sets the eight column pins low where a pixel of that row should light, through a 330 Ω network, and moves to the next row, so the whole picture is refreshed at 125 Hz. Two frames, a large and a small heart, take turns every 200 ms.',
    tags: ['ledmatrix', 'row scan', 'mcu', 'display', 'animation'],
    sim: { dt: 2e-5, speed: 0.04, vRange: 3.5, simulate: { stop: 0.45, maxStep: 5e-5 } } }, c => {
    const H = h2(c);
    c.sym('U1', 'mcu', [14, 24], 'r', { code: matrixCode(['# 8 by 8 matrix scan, rows high one at a time, columns low where lit, two frames'], heart, 200, true) });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd'); H.rail('V3', 4, 44, 3.3, 'VCC');
    H.stubs('U1', Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['r' + (i + 1), 'R' + (i + 1)])));
    c.sym('RN', 'rnet', [22, 32], 'r', { r: 330 }, 'iso8');
    Array.from({ length: 8 }, (_, i) => { H.w('U1.c' + (i + 1), 'RN.a' + (i + 1)); });
    H.stubs('RN', Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['b' + (i + 1), 'C' + (i + 1)])));
    c.sym('M1', 'ledmatrix', [60, 24], 'r', { color: 'red', vf: 2 }, 'row_anode');
    H.stubs('M1', Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['r' + (i + 1), 'R' + (i + 1)])));
    H.stubs('M1', Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['c' + (i + 1), 'C' + (i + 1)])));
    H.pr('R1', 'U1.r1'); H.pr('R2', 'U1.r2'); H.pr('C2', 'U1.c2'); H.pr('C4', 'U1.c4'); H.i('I col 2', 'RN', 'a2');
  });

  const arrows = [[0x08, 0x0C, 0xFE, 0xFF, 0xFE, 0x0C, 0x08, 0x00], [0x10, 0x30, 0x7F, 0xFF, 0x7F, 0x30, 0x10, 0x00]].map(f => f.slice().reverse());
  def({ slug: 'mcu-arrow-animation-8x8-matrix-with-uln2803-row-sinks', category: 'Displays', name: 'Arrow animation on a row-cathode 8x8 LED matrix with a ULN2803 as the row sink',
    description: 'In this matrix the rows are cathodes. The microcontroller drives the eight columns high through a 330 Ω network where a pixel is lit and turns one row on at a time through a ULN2803, which sinks the whole row current, up to eight pixels, that a microcontroller pin could not. One row is on for 1 ms, so the picture is refreshed at 125 Hz. A right arrow and a left arrow take turns every 150 ms.',
    tags: ['ledmatrix', 'darr', 'row cathode', 'mcu', 'display'],
    sim: { dt: 2e-5, speed: 0.04, vRange: 3.5, simulate: { stop: 0.4, maxStep: 5e-5 } } }, c => {
    const H = h2(c);
    c.sym('U1', 'mcu', [14, 24], 'r', { code: matrixCode(['# row cathode matrix: columns high where lit, one row sunk by the ULN2803 at a time'], arrows, 150, false) });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd'); H.rail('V3', 4, 44, 3.3, 'VCC');
    H.stubs('U1', Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['r' + (i + 1), 'R' + (i + 1)])));
    c.sym('RN', 'rnet', [22, 32], 'r', { r: 330 }, 'iso8');
    for (let i = 1; i <= 8; i++) H.w('U1.c' + i, 'RN.a' + i);
    H.stubs('RN', Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['b' + (i + 1), 'C' + (i + 1)])));
    c.sym('U2', 'darr', [52, 24], 'r', {}, 'uln2803');
    H.stubs('U2', Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['in' + (i + 1), 'R' + (i + 1)])));
    H.up('U2.com', 2, 'VCC'); H.down('U2.gnd');
    c.sym('M1', 'ledmatrix', [66, 24], 'r', { color: 'green', vf: 2.1 }, 'row_cathode');
    for (let i = 1; i <= 8; i++) H.w('U2.out' + i, 'M1.r' + (9 - i));
    H.stubs('M1', Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['c' + (i + 1), 'C' + (i + 1)])));
    H.pr('R1', 'U1.r1'); H.pr('R4', 'U1.r4'); H.pr('C1', 'U1.c1'); H.pr('C3', 'U1.c3'); H.pr('C8', 'U1.c8');
  });
}
