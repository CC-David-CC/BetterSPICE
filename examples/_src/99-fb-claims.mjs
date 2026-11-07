// FB (7 November 2026): numeric checks for the circuits corrected in this round, each against a hand calculation
// written beside it. behave.mjs merges the `checks` / `acChecks` of every generator; this file defines no circuits.
import * as sens from './38-sensors.mjs';
import * as fam from './34-logic-families.mjs';

export default function () { /* no circuits */ }
const keep = (mod, slug) => (mod.checks && mod.checks[slug]) || (() => []);

const is = (R, net, t0, t1, key, want, tol, what = `${net} ${key}`) => {
  const w = R.win(net, t0, t1), g = key === 'pp' ? w.max - w.min : key === 'pk' ? Math.max(Math.abs(w.min), Math.abs(w.max)) : w[key];
  R.logs.push(`${what} = ${g.toPrecision(4)} (want ${want} +- ${tol})`);
  return Math.abs(g - want) <= tol ? [] : [`${what}: ${g.toPrecision(4)}, expected ${want} +- ${tol}`];
};
const val = (R, g, want, tol, what) => { R.logs.push(`${what} = ${g.toPrecision(4)} (want ${want} +- ${tol})`); return Math.abs(g - want) <= tol ? [] : [`${what}: ${g.toPrecision(4)}, expected ${want} +- ${tol}`]; };

export const checks = {
  // D x 0.5 x 48 V = 5.0 V, reached only after the start-up overshoot to 10.1 V: 5.00 V (4.99 to 5.01) over the last millisecond of the 12 ms run
  'forward-converter-voltage-mode-regulator': R => [...is(R, 'OUT', 0.011, 0.012, 'mean', 5.0, 0.03, 'settled output'), ...is(R, 'OUT', 0, 0.003, 'max', 10.15, 0.3, 'start-up overshoot')],
  // the 1 mAh cell into 100 ohm passes the knee below 3.4 V and ends at 2.99 V after 100 s
  'li-ion-discharge-curve': R => [...is(R, 'CELL', 99, 100, 'min', 2.99, 0.05, 'cell voltage at 100 s'), ...is(R, 'CELL', 0, 5, 'max', 4.19, 0.03, 'full cell')],
  // after the rail is lost only the load (4.78 V / 100 ohm = 48 mA) drains the 1 F cap: 48 mA / 1 F = 48 mV/s, so 5.2 mV between 41 ms and 149 ms (0.55 mA/10 ohm path blocked by D3)
  'supercap-backup-ride-through': R => { const a = R.v('LOAD', 0.041), b = R.v('LOAD', 0.149); R.logs.push(`load sag ${((a - b) * 1e3).toFixed(2)} mV over 108 ms`); return Math.abs((a - b) - 0.0052) < 0.0015 ? [] : [`sag ${(a - b) * 1e3} mV, expected 5.2 mV (I / C)`]; },
  // PNP base current at 25 V in: (25 - 0.7 - 15) V / 1 k = 9.3 mA (measured 9.0 mA), not the 1.8 A of the junction across the zener; cut-off 15.9 V rising
  'overvoltage-disconnect-pmos': R => { const i = R.win('I(Q2.b)', 0.049, 0.051); R.logs.push(`base current at 25 V: ${(i.min * 1e3).toFixed(2)} mA`); return [...(Math.abs(i.min) > 7e-3 && Math.abs(i.min) < 11e-3 ? [] : [`Q2 base current ${i.min} A at the 25 V peak, expected about 9 mA`]), ...is(R, 'OUT', 0.049, 0.051, 'max', 0, 0.01, 'load cut off at the peak')]; },
  // a totem pole cannot go below 0 V (the pull-down transistor clamps it): no undershoot, which the trapezoidal rule rang to -1.5 V
  'ttl-nand-gate-discrete': R => [...keep(fam, 'ttl-nand-gate-discrete')(R), ...is(R, 'Y', 0, 4e-3, 'min', 0.02, 0.05, 'output low level, no undershoot')],
  // OUT is the inverted copy of IN: it falls 0.74 us after IN rises and rises 0.38 us after IN falls (LED filter 25 ns, tp 48 ns; measured, the real part is about 50 ns)
  'optocoupler-6n137-high-speed': R => { const ir = R.edges('IN', 'rise', 2.5).filter(t => t > 20e-6), of = R.edges('OUT', 'fall', 2.5).filter(t => t > 20e-6), id = R.edges('IN', 'fall', 2.5).filter(t => t > 20e-6), or = R.edges('OUT', 'rise', 2.5).filter(t => t > 20e-6); return [...val(R, of[0] - ir[0], 0.74e-6, 0.06e-6, 'fall delay'), ...val(R, or.find(t => t > id[0]) - id[0], 0.38e-6, 0.06e-6, 'rise delay')]; },
  // locked: V ctrl = (100 kHz - 80 kHz) / (20 kHz/V) = 1.000 V; FOUT = 10 x the 10 kHz reference (this check also needs the run to be long enough, 14 ms to 20 mV)
  'pll-lock': R => [...is(R, 'VCTRL', 0.018, 0.02, 'mean', 1.0, 0.02, 'settled V ctrl'), ...val(R, R.freq('FOUT', 0.018, 0.02), 1e5, 1e3, 'locked FOUT')],
  // wet (7 to 18 ms): 20 kohm + 1 kohm from 5 V gives (5 - 1.4) / 21 k = 0.17 mA into two cascaded junctions (base at about 1.4 V), times beta1 x beta2 = fully on, the buzzer takes its full 0.26 A; dry: leakage only
  'water-level-alarm-darlington': R => [...is(R, 'I(BZ1)', 8e-3, 18e-3, 'min', 0.26, 0.04, 'buzzer current, wet'), ...is(R, 'I(BZ1)', 22e-3, 29e-3, 'max', 0, 1e-4, 'buzzer current, dry again'), ...is(R, 'I(BZ1)', 0, 4e-3, 'max', 0, 1e-4, 'buzzer current, dry at the start')],
  // HELLO = 7 bytes of command + 5 x 5 font bytes + addresses: more than 100 SCL clocks, and with R1 and R2 the lines rise to 3.3 V (with the pull-ups removed SDA stays at 1.1 V and the transfer fails)
  'mcu-i2c-oled': R => { const n = R.edges('SCL', 'rise', 1.65).length; R.logs.push(`${n} SCL clocks`); return [...(n > 100 ? [] : [`only ${n} SCL clocks`]), ...is(R, 'SDA', 3.9e-3, 4e-3, 'min', 3.3, 0.05, 'SDA idle level')]; },
  // R is low at t = 0, so Q = 0 / QN = 1 from the start; S at 10 ms sets Q; R at 48 ms resets; S at 60 ms sets again
  'nand-sr-latch': R => [[0.5e-3, 0], [5e-3, 0], [20e-3, 1], [45e-3, 1], [55e-3, 0], [70e-3, 1]].flatMap(([t, q]) => { const a = R.b('Q', t), b = R.b('QN', t); return a === q && b === 1 - q ? [] : [`t = ${t * 1e3} ms: Q ${a}, QN ${b}, expected Q ${q}`]; }),
  // the divider leg with the 1 M ADC input in parallel is exactly 10 k: the controller's x4 undoes the divider, so VOUT = 5.00 V (the valley was 5.04 V and the mean 5.07 V with a plain 10 k)
  'digital-pi-buck': R => [...is(R, 'VOUT', 0.012, 0.02, 'min', 5.0, 0.01, 'ripple valley (the sampled value)'), ...is(R, 'VOUT', 0.012, 0.02, 'mean', 5.034, 0.02, 'mean')],
  // 90 k / (10.1 k || 1 M) divides by exactly 10: VSENSE = V panel / 10 (it read 1.000 V at 10.09 V before)
  'mppt-boost': R => { const v = R.win('PV', 0.09, 0.1), s = R.win('VSENSE', 0.09, 0.1); R.logs.push(`PV ${v.mean.toFixed(3)} V, VSENSE ${s.mean.toFixed(4)} V`); return [...(Math.abs(s.mean * 10 / v.mean - 1) < 0.003 ? [] : [`divider ratio ${s.mean * 10 / v.mean}`]), ...(Math.abs(v.mean - 10) < 0.7 ? [] : [`panel ${v.mean} V, expected the 10 V power maximum`])]; },
  // TACH = SPEED / 4 exactly, so SPEED settles on the target: 4.00 V (400 rad/s) in the first second, 8.00 V (800 rad/s) in the second (it was 7.5 % high)
  'pwm-motor-speed-loop': R => [...is(R, 'SPEED', 0.9, 1.0, 'mean', 4.0, 0.05, 'speed at the 400 rad/s target'), ...is(R, 'SPEED', 1.9, 2.0, 'mean', 8.0, 0.08, 'speed at the 800 rad/s target')],
  // no shoot-through: the supply carries the load (9.5 V peak across 16 ohm = 2.8 W, 0.23 A from 12 V) and nothing like the 42 A peaks of the overlapping version
  'spwm-full-bridge-inverter': R => { const i = R.win('I(V1)', 2e-3, 4e-3); R.logs.push(`supply current peak ${i.min.toFixed(3)} A, mean ${i.mean.toFixed(3)} A`); return [...(i.min > -1.6 ? [] : [`supply peak ${i.min} A (shoot-through)`]), ...(Math.abs(i.mean) < 0.35 && Math.abs(i.mean) > 0.2 ? [] : [`supply mean ${i.mean} A, expected 0.27`])]; },
  // SEPIC, continuous conduction: Vout = Vin D / (1 - D) = 9 x 0.58 / 0.42 = 12.4 V ideal; 12.2 V with the diode, DCR and switch drops
  'sepic': R => is(R, 'VOUT', 9e-3, 1e-2, 'mean', 12.2, 0.3, 'output at 58 % duty'),
  // bridge: A = 5 x 10 / 20 = 2.5 V, B = 5 x 5.3 / 15.3 = 1.732 V at 40 degrees; 3 x 0.768 = 2.30 V (2.34 V with the real NTC, 5.15 k)
  'ntc-bridge-amplifier': R => [...keep(sens, 'ntc-bridge-amplifier')(R), ...is(R, 'A', 0, 2e-3, 'mean', 2.5, 0.01), ...is(R, 'B', 0, 2e-3, 'mean', 1.72, 0.03), ...is(R, 'OUT', 1e-3, 2e-3, 'mean', 2.34, 0.08)],
  // 3.3 V lines: (3.3 - 1.9 - 0.2 buffer) / 330 = 3.6 mA in the lit LED; two LEDs in series (about 3.8 V) cannot conduct: every other LED below 20 uA
  'charlieplexing-3-pins-6-leds': R => R.each(1 / 6000, 6, (t) => { const i = [[0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1]].map(([a, b]) => R.v(`I(D${a}${b})`, t)); const on = i.filter(x => x > 2e-3).length, ghost = Math.max(...i.filter(x => x <= 2e-3)); return on === 1 && ghost < 2e-5 ? undefined : `${on} LEDs on, largest other current ${ghost}`; }, { phase: 0.5, t0: 0.4e-3 }),
  // 1 V / 10 k = 0.1 mA into 10 nF for 0.5 ms: 5 V peak to peak, centred on 0 from the first cycle (C1 starts at -2.5 V)
  'integrator': R => [...is(R, 'VOUT', 0, 2e-3, 'pp', 5.0, 0.15, 'triangle peak to peak, first 2 ms'), ...is(R, 'VOUT', 8e-3, 1e-2, 'mean', 0, 0.1, 'triangle mean')],
};
export const acChecks = {
  // pi filter with RS 0.3, RD 4 ohm: peak 3.1 dB near 1.4 kHz (6.1 dB without RD), -39.9 dB at 20 kHz (hand, nodal solution with the ESRs and the DCR)
  'lc-pi-filter-supply-ripple': A => [...A.near('FILTERED', 1366, 3.1, 0.4, 'peak near 1.4 kHz'), ...A.near('FILTERED', 2e4, -39.9, 0.6, 'ripple at 20 kHz')],
  // low-frequency gain RP / RIN = 100 = 40 dB; corner 1 / (2 pi RP C1) = 15.9 Hz; at 1 kHz 100 / sqrt(1 + (1000 / 15.92)^2) = 1.59 = 4.0 dB
  'integrator': A => [...A.near('VOUT', 1, 40.0, 0.2, 'gain at 1 Hz'), ...A.near('VOUT', 1000, 4.03, 0.2, 'gain at 1 kHz')],
};
