import { vert, horz } from './_h.mjs';

// Transmission lines with controlled impedance (tline / tline_diff, DEVICES_EXT.md B16).
// tline pins (origin o): A+ (o-3, o-1), A- (o-3, o+1), B+ (o+3, o-1), B- (o+3, o+1).
// tline_diff pins: A1 (-3,-1), A2 (-3,1), B1 (3,-1), B2 (3,1), refA (-2,2), refB (2,2).

const STEP = { v1: 0, v2: 2, delay: 1e-9, rise: 2e-10, fall: 2e-10, width: 3e-8, period: 6e-8 };
const FAST = { dt: 2e-11, speed: 2e-9, vRange: 2.5, simulate: { stop: 6e-8, maxStep: 2e-11 } };

/** Net label on a 2-unit stub above a point that lies on a through wire (keeps the label clear of the wire). */
function tag(c, name, at) {
  c.wire(at, [at[0], at[1] - 2]);
  c.label(name, [at[0], at[1] - 2]);
}

/** One row: source at x = 2, series resistor, line from x = 13 to 19, ground row at y + 8. Returns the far-end point. */
function row(c, k, y, src, rs, line, variant) {
  vert(c, 'V' + k, 'vpulse', 2, y, y + 8, src);
  horz(c, 'RS' + k, 'res', y, 2, 10, { r: rs });
  c.sym('T' + k, 'tline', [16, y + 1], 'r', line, variant);
  c.wire([10, y], [13, y]);
  c.wire([13, y + 2], [13, y + 8]);
  c.wire([19, y + 2], [19, y + 8]);
  return [19, y];
}

export default function (def) {
  const cat = 'Transmission lines';

  def({ slug: 'tline-unmatched-loads', category: cat, name: 'Unmatched loads: open, short, 25 Ω and 100 Ω',
    description: 'Four 50 Ω lines (5 ns) driven through 50 Ω. The 1 V incident wave reflects with Γ = (ZL − Z0)/(ZL + Z0): open +1 (far end 2 V), short −1, 25 Ω −1/3 (0.67 V), 100 Ω +1/3 (1.33 V). The near ends show the reflection after the 10 ns round trip. Edit RL2 / RL3 or the line Z0 and watch Γ change.',
    sim: FAST }, c => {
    const loads = [['OPEN', null], ['SHORT', 0], ['R25', 25], ['R100', 100]];
    loads.forEach(([nm, rl], k) => {
      const y = 4 + 12 * k;
      const far = row(c, k, y, STEP, 50, { z0: 50, td: 5e-9, len: 1 }, 'ideal');
      if (rl === null) { c.wire(far, [21, y]); c.wire([2, y + 8], [6, y + 8], [13, y + 8], [19, y + 8]); }
      else if (rl === 0) { c.wire(far, [23, y], [23, y + 8]); c.wire([2, y + 8], [6, y + 8], [13, y + 8], [19, y + 8], [23, y + 8]); }
      else { c.wire(far, [23, y]); vert(c, 'RL' + k, 'res', 23, y, y + 8, { r: rl }); c.wire([2, y + 8], [6, y + 8], [13, y + 8], [19, y + 8], [23, y + 8]); }
      c.gnd([6, y + 8]);
      tag(c, 'NEAR_' + nm, [10, y]); c.label('FAR_' + nm, rl === null ? [21, y] : far);
      c.v('Near ' + nm.toLowerCase(), [10, y]).v('Far ' + nm.toLowerCase(), rl === null ? [21, y] : far);
    });
  });

  def({ slug: 'tline-terminations', category: cat, name: 'Series and parallel termination',
    description: 'A 10 Ω driver sends a 3.3 V, 0.5 ns edge down a 50 Ω, 3 ns line into a 5 pF input. Unterminated (top) the input overshoots to about 5.7 V (2 × 3.3 × 50 / 60 = 5.5 V plus the 5 pF) and rings; series-terminated (middle: RS1 = 49 Ω is the 10 Ω driver plus a 39 Ω resistor) the half-amplitude wave doubles at the open end to a clean 3.3 V; parallel-terminated (50 Ω at the load, bottom) the edge arrives clean at once but the driver supplies DC current and the level is only 2.75 V.',
    sim: { ...FAST, vRange: 5, simulate: { stop: 4e-8, maxStep: 2e-11 } } }, c => {
    const src = { v1: 0, v2: 3.3, delay: 1e-9, rise: 5e-10, fall: 5e-10, width: 1.5e-8, period: 3e-8 };
    const line = { z0: 50, td: 3e-9, len: 0.5 };
    [['NONE', 10, false], ['SERIES', 49, false], ['PARALLEL', 10, true]].forEach(([nm, rs, par], k) => {
      const y = 4 + 12 * k;
      const far = row(c, k, y, src, rs, line, 'ideal');
      c.wire(far, [23, y]);
      vert(c, 'CIN' + k, 'cap', 23, y, y + 8, { c: 5e-12 });
      if (par) { c.wire([23, y], [27, y]); vert(c, 'RT' + k, 'res', 27, y, y + 8, { r: 50 }); c.wire([2, y + 8], [6, y + 8], [13, y + 8], [19, y + 8], [23, y + 8], [27, y + 8]); }
      else c.wire([2, y + 8], [6, y + 8], [13, y + 8], [19, y + 8], [23, y + 8]);
      c.gnd([6, y + 8]);
      tag(c, 'IN_' + nm, [23, y]);
      c.v('Input ' + nm.toLowerCase(), [23, y]);
    });
  });

  def({ slug: 'pcb-trace-cmos-ringing', category: cat, name: 'PCB trace into a CMOS input: ringing',
    description: 'A 3.3 V logic output (15 Ω, 0.5 ns edges) drives 15 cm of microstrip: 0.3 mm trace on 0.2 mm FR4 prepreg (Z0 ≈ 55 Ω, 0.9 ns delay from the geometry) into a 4 pF CMOS input with ESD clamp diodes. The far end overshoots and rings at the round-trip frequency until the clamps catch it. Select T1 to see Z0 and the delay, then change the length or width while it runs, or add a 39 Ω series resistor at the driver.',
    sim: { dt: 2e-11, speed: 2e-9, vRange: 5, simulate: { stop: 4e-8, maxStep: 2e-11 } } }, c => {
    vert(c, 'V1', 'vpulse', 2, 4, 12, { v1: 0, v2: 3.3, delay: 1e-9, rise: 5e-10, fall: 5e-10, width: 1.2e-8, period: 2.5e-8 });
    horz(c, 'RDRV', 'res', 4, 2, 10, { r: 15 });
    c.sym('T1', 'tline', [16, 5], 'r', { len: 0.15, w: 0.3e-3, h: 0.2e-3, t: 35e-6, er: 4.3, tand: 0.02 }, 'microstrip');
    c.wire([10, 4], [13, 4]);
    c.wire([13, 6], [13, 12]);
    c.wire([19, 6], [19, 12]);
    c.wire([19, 4], [23, 4], [27, 4]);
    vert(c, 'CIN', 'cap', 23, 4, 12, { c: 4e-12 });
    // clamps: D1 from the input to VCC, D2 from GND to the input
    c.add('D1', 'diode', [[27, 4], [27, 0]], { is: 1e-12, n: 1.2, rs: 2 });
    c.wire([27, 0], [31, 0]);
    vert(c, 'VCC', 'vdc', 31, 0, 12, { v: 3.3 });
    c.add('D2', 'diode', [[27, 12], [27, 8]], { is: 1e-12, n: 1.2, rs: 2 });
    c.wire([27, 4], [27, 8]);
    c.wire([2, 12], [6, 12], [13, 12], [19, 12], [23, 12], [27, 12], [31, 12]);
    c.gnd([6, 12]);
    tag(c, 'DRV', [10, 4]); tag(c, 'CMOS_IN', [23, 4]);
    c.v('Driver', [10, 4]).v('CMOS input', [23, 4]);
  });

  def({ slug: 'long-coax-cable', category: cat, name: 'Long cable: 50 m of RG-58 coax',
    description: '50 m of RG-58 (0.81 mm core, 2.95 mm PE dielectric: Z0 ≈ 52 Ω, velocity factor 0.67, 250 ns delay). A 5 V, 2 ns edge through 50 Ω: matched at the far end (top) the step arrives 250 ns later, smaller and rounded by the skin-effect loss; open (bottom) it doubles and comes back after 500 ns. The DC level at the end is exact (conductor resistance).',
    sim: { dt: 1e-9, speed: 2e-7, vRange: 6, simulate: { stop: 1.2e-6, maxStep: 1e-9 } } }, c => {
    const src = { v1: 0, v2: 5, delay: 1e-8, rise: 2e-9, fall: 2e-9, width: 1e-6, period: 2e-6 };
    [['MATCHED', 52], ['OPEN', null]].forEach(([nm, rl], k) => {
      const y = 4 + 12 * k;
      const far = row(c, k, y, src, 50, { len: 50 }, 'coax');
      if (rl === null) { c.wire(far, [21, y]); c.wire([2, y + 8], [6, y + 8], [13, y + 8], [19, y + 8]); }
      else { c.wire(far, [23, y]); vert(c, 'RL' + k, 'res', 23, y, y + 8, { r: rl }); c.wire([2, y + 8], [6, y + 8], [13, y + 8], [19, y + 8], [23, y + 8]); }
      c.gnd([6, y + 8]);
      const end = rl === null ? [21, y] : far;
      tag(c, 'SEND_' + nm, [10, y]); c.label('END_' + nm, end);
      c.v('Send ' + nm.toLowerCase(), [10, y]).v('End ' + nm.toLowerCase(), end);
    });
  });

  def({ slug: 'lvds-diff-pair', category: cat, name: 'LVDS 100 Ω pair: right and wrong termination',
    description: 'A differential driver (20 Ω per side, ±0.2 V around 1.2 V, about ±0.29 V across 100 Ω) runs 15 cm of edge-coupled microstrip (0.15 mm traces, 0.2 mm gap on 0.1 mm FR4: Zdiff ≈ 100 Ω, Zcm ≈ 29 Ω). Top: 100 Ω across the receiver, the differential edge arrives once and stays clean. Bottom: no termination (10 kΩ input), the wave doubles at the receiver and bounces between the open end and the low-impedance driver. Probe the differential voltage (V diff) at both receivers.',
    sim: { dt: 2e-11, speed: 2e-9, vRange: 2, simulate: { stop: 3e-8, maxStep: 2e-11 } } }, c => {
    [['OK', 100], ['OPEN', 10e3]].forEach(([nm, rt], k) => {
      const y = 4 + 16 * k;
      const s = k ? '2' : '';
      vert(c, 'VP' + s, 'vpulse', 2, y, y + 10, { v1: 1, v2: 1.4, delay: 1e-9, rise: 3e-10, fall: 3e-10, width: 5e-9, period: 1e-8 });
      vert(c, 'VN' + s, 'vpulse', 6, y + 2, y + 10, { v1: 1.4, v2: 1, delay: 1e-9, rise: 3e-10, fall: 3e-10, width: 5e-9, period: 1e-8 });
      horz(c, 'RP' + s, 'res', y, 2, 10, { r: 20 });
      horz(c, 'RN' + s, 'res', y + 2, 6, 10, { r: 20 });
      c.sym('T' + (k + 1), 'tline_diff', [16, y + 1], 'r', { len: 0.15 }, 'microstrip');
      c.wire([10, y], [13, y]);
      c.wire([10, y + 2], [13, y + 2]);
      c.wire([14, y + 3], [14, y + 10]);
      c.wire([18, y + 3], [18, y + 10]);
      c.wire([19, y], [23, y]);
      c.add('RT' + s, 'res', [[23, y], [23, y + 4]], { r: rt });
      c.wire([19, y + 2], [21, y + 2], [21, y + 4], [23, y + 4]);
      c.wire([2, y + 10], [6, y + 10], [10, y + 10], [14, y + 10], [18, y + 10]);
      c.gnd([10, y + 10]);
      c.label('RXP_' + nm, [23, y]).label('RXN_' + nm, [23, y + 4]);
      c.vd('V diff ' + nm.toLowerCase(), [23, y], [23, y + 4]);
    });
  });

  def({ slug: 'quarter-wave-stub', category: cat, name: 'Quarter-wave stub: a notch at 100 MHz',
    description: 'An open 50 Ω stub with 2.5 ns delay hangs off a 50 Ω path. At 100 MHz it is a quarter wavelength long, so its open end shows up as a short at the junction and the 100 MHz sine almost vanishes there. Run AC (Bode) to see the notches at 100, 300 and 500 MHz. Set V1 to 200 MHz: the stub is then half a wavelength, its open end reappears as an open and the sine passes undisturbed.',
    sim: { dt: 1e-10, speed: 5e-9, vRange: 1.2, simulate: { stop: 1e-7, maxStep: 1e-10 }, ac: { source: 'V1', fStart: 1e6, fStop: 1e9, ppd: 100 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 4, 12, { amp: 1, freq: 1e8 });
    horz(c, 'RS', 'res', 4, 2, 10, { r: 50 });
    c.wire([10, 4], [13, 4]);
    vert(c, 'RL', 'res', 13, 4, 12, { r: 50 });
    c.wire([13, 4], [17, 4]);
    c.sym('T1', 'tline', [20, 5], 'r', { z0: 50, td: 2.5e-9, len: 0.5 }, 'ideal');
    c.wire([17, 6], [17, 12]);
    c.wire([23, 6], [23, 12]);
    c.wire([23, 4], [25, 4]);
    c.wire([2, 12], [6, 12], [13, 12], [17, 12], [23, 12]);
    c.gnd([6, 12]);
    tag(c, 'JUNCTION', [13, 4]); c.label('STUB_END', [25, 4]);
    c.v('Junction', [13, 4]).v('Stub end', [25, 4]);
  });
}
