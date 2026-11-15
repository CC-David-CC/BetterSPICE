// DK (7 November 2026): numeric checks for the figures that the descriptions of these examples state, each against a hand
// calculation (written beside the check) and the engine. behave.mjs merges the `checks` of every generator; this file defines
// no circuits. Where the slug already has a check elsewhere, that check is kept and these assertions are added to it.
import * as audio from './44-audio.mjs';
import * as led from './41-led-drivers.mjs';
import * as disp from './42-displays.mjs';
import * as cnt from './32-counters.mjs';
import * as fam from './34-logic-families.mjs';
import * as dac from './56-discrete-dacs.mjs';
import * as rel from './40-relays-switches.mjs';

export default function () { /* no circuits */ }

const W = (R, net, t0, t1) => R.win(net, t0, t1);
/** a window statistic of `net` within want +- tol (key: min, max, mean, pp = peak to peak, pk = largest magnitude) */
const is = (R, net, t0, t1, key, want, tol, what = `${net} ${key}`) => {
  const w = W(R, net, t0, t1), g = key === 'pp' ? w.max - w.min : key === 'pk' ? Math.max(Math.abs(w.min), Math.abs(w.max)) : w[key];
  R.logs.push(`${what} = ${g.toPrecision(4)} (want ${want} +- ${tol})`);
  return Math.abs(g - want) <= tol ? [] : [`${what}: ${g.toPrecision(4)}, expected ${want} +- ${tol}`];
};
const val = (R, g, want, tol, what) => { R.logs.push(`${what} = ${g.toPrecision(4)} (want ${want} +- ${tol})`); return Math.abs(g - want) <= tol ? [] : [`${what}: ${g.toPrecision(4)}, expected ${want} +- ${tol}`]; };
/** mean period of the rising edges of `net` through thr between t0 and t1 */
const period = (R, net, thr, t0, t1, gap = 0) => { const e = R.edges(net, 'rise', thr).filter(t => t >= t0 && t <= t1).reduce((o, t) => (!o.length || t - o[o.length - 1] > gap ? [...o, t] : o), []); return e.length < 2 ? NaN : (e[e.length - 1] - e[0]) / (e.length - 1); };
const keep = (mod, slug) => (mod.checks && mod.checks[slug]) || (() => []);

export const checks = {
  // pos 0.7: wiper = 9 V x 0.3 loaded by R1 + LED, about 2.07 V; LED current 0.31 mA
  'potentiometer-dimmer': R => [...is(R, 'WIPER', 5e-4, 1e-3, 'mean', 2.065, 0.05), ...is(R, 'I(D1)', 5e-4, 1e-3, 'mean', 3.06e-4, 2e-5, 'LED current')],
  // bridge: V(D) = 5 x 1200 / 2200 = 2.7273, V(C) = 2.5, so C - D = -0.2273 V
  'wheatstone-bridge-null-detector': R => [...is(R, 'D', 1e-3, 2e-3, 'mean', 2.7273, 0.003), ...is(R, 'C', 1e-3, 2e-3, 'mean', 2.5, 0.003), ...is(R, 'A', 1e-3, 2e-3, 'mean', 2.5, 0.003)],
  // 1 V peak x 32 / 79 = 0.405 V; P = Vp^2 / (2 x 32) = 2.56 mW average, 5.1 mW peak
  'headphone-amplifier-buffer': R => { const a = keep(audio, 'headphone-amplifier-buffer')(R), p = W(R, 'PHONE', 1e-3, 4e-3), vp = Math.max(Math.abs(p.min), Math.abs(p.max)); return [...a, ...val(R, vp, 0.405, 0.01, 'PHONE peak'), ...val(R, vp * vp / 64 * 1e3, 2.56, 0.12, 'average power per ear, mW'), ...val(R, vp * vp / 32 * 1e3, 5.13, 0.25, 'peak power per ear, mW')]; },
  // gain 182 into 8 ohm (datasheet 200 unloaded): speaker peak about 15 mV x 182
  'lm386-audio-amp': R => is(R, 'SPK', 0.01, 0.03, 'pk', 2.73, 0.12, 'speaker peak'),
  'jfet-guitar-input-buffer': R => [...keep(audio, 'jfet-guitar-input-buffer')(R), ...val(R, W(R, 'OUT', 4e-3, 1e-2).max / 0.5, 0.833, 0.02, 'gain')],
  // 1N4148 at (2 V - 0.66 V) / 1 k = 1.3 mA drops about 0.66 V
  'diode-soft-limiter': R => [...keep(audio, 'diode-soft-limiter')(R), ...is(R, 'OUT', 1e-3, 4e-3, 'pk', 0.66, 0.03, 'clip level')],
  // pi filter: |ZC2| = 0.13 ohm against L1 || RD = 12.5 ohm at 20 kHz, so 0.5 V x 0.0102 = 5.1 mV
  'lc-pi-filter-supply-ripple': R => val(R, R.amp('FILTERED', 2e4, 1.6e-3, 2e-3), 5.1e-3, 1.5e-3, 'ripple at 20 kHz'),
  // R2 / (R1 + R2) x 5 V = 0.4545 V
  'comparator-with-hysteresis': R => is(R, 'FB', 1e-3, 3e-3, 'pk', 0.4545, 0.01, 'threshold'),
  // half the output swing: 13.3 V / 2 = 6.65 V
  'schmitt-trigger': R => is(R, 'THRESHOLD', 0.01, 0.05, 'pk', 6.64, 0.1, 'threshold'),
  // the pulse width of VCK is 15 us
  'sample-and-hold-opamp': R => { const u = R.edges('CLOCK', 'rise', 2.5), d = R.edges('CLOCK', 'fall', 2.5); return val(R, d[1] - u[1], 15e-6, 1e-6, 'sampling pulse width'); },
  // 1 k / (10 k + 1 k) = 0.0909
  'voltage-follower': R => [...is(R, 'UNBUFFERED', 1e-3, 4e-3, 'pk', 0.0909, 0.002), ...is(R, 'BUFFERED', 1e-3, 4e-3, 'pk', 1.0, 0.01)],
  // thresholds on IN where OUT (Q2 collector) crosses mid-level: 5.38 V rising, 3.62 V falling
  'bjt-schmitt-trigger': R => { const up = R.edges('OUT', 'rise', 8), dn = R.edges('OUT', 'fall', 8); return [...val(R, R.v('IN', up[0]), 5.38, 0.1, 'upper threshold'), ...val(R, R.v('IN', dn[0]), 3.62, 0.1, 'lower threshold')]; },
  // gm RC||RL x re / (re + 16 ohm of CIN) = 117 x 0.86 = 100: 0.49 V peak for 5 mV
  'common-base-amplifier': R => is(R, 'OUT', 3e-3, 4e-3, 'pk', 0.49, 0.03, 'output peak'),
  // (RC || RL) / (RE + re) = 0.98
  'bjt-phase-splitter': R => [...is(R, 'COLLECTOR', 3e-3, 4e-3, 'pk', 1.965, 0.03), ...is(R, 'EMITTER', 3e-3, 4e-3, 'pk', 1.975, 0.03)],
  // 2.4 mA bias against 2 V / (2.2 k || 1 k) = 2.9 mA peak: the negative peaks flatten near -1.6 V
  'emitter-follower': R => [...is(R, 'VOUT', 3e-3, 4e-3, 'max', 1.97, 0.05, 'positive peak'), ...is(R, 'VOUT', 3e-3, 4e-3, 'min', -1.59, 0.1, 'negative peak')],
  'wien-bridge': R => is(R, 'VOUT', 0.04, 0.05, 'pk', 3.18, 0.15, 'output peak'),
  // 4 V p-p input (2.5 V +- 1.8 +- 0.2), output high 5 V - 1.7 V
  '555-schmitt-trigger': R => [...is(R, 'IN', 0, 4e-3, 'pp', 3.97, 0.1, 'input peak-peak'), ...is(R, 'OUT', 0, 4e-3, 'max', 3.3, 0.1, 'output high')],
  // high = 10 us x ln((4.4 - 1.667) / (4.4 - 3.333)) = 9.4 us; low = 0.693 x 10 k x 10 nF = 69 us; period about 80 us
  '555-low-duty-astable': R => { const up = R.edges('OUT', 'rise', 1.7).filter(t => t > 1e-4), dn = R.edges('OUT', 'fall', 1.7).filter(t => t > 1e-4); return [...val(R, up[1] - up[0], 80.4e-6, 2e-6, 'period'), ...val(R, dn[0] - up[0], 9.5e-6, 1e-6, 'high time')]; },
  // 0.69 x (47 k + 51 k) x 1 uF = 67.6 ms ideal; with the 0.65 V base-emitter drop at 5 V each half is longer: 70 ms
  'bjt-astable-multivibrator': R => val(R, period(R, 'C1', 2.5, 0.02, 0.4, 0.05), 0.0702, 0.003, 'period'),
  // 0.1 s x ln((5 + 4.25) / (5 - 0.65)) = 75 ms
  'bjt-monostable-multivibrator': R => { const u = R.edges('OUT', 'rise', 2.5), d = R.edges('OUT', 'fall', 2.5); return val(R, d[0] - u[0], 0.0758, 0.003, 'pulse width'); },
  // 617 Hz with the 3 MHz GBW op-amp and the clipped output; the ideal network is 650 Hz
  'rc-phase-shift': R => val(R, 1 / period(R, 'VOUT', 0, 0.02, 0.05), 617, 15, 'frequency, Hz'),
  // VBE 0.65 to 0.68 V across 33 ohm: 19.7 to 20.6 mA
  'constant-current-led-two-transistors': R => [...keep(led, 'constant-current-led-two-transistors')(R), ...is(R, 'I(D1)', 0, 1e-2, 'min', 0.0195, 0.0006, 'LED current at 6 V'), ...is(R, 'I(D1)', 0, 1e-2, 'max', 0.0205, 0.0006, 'LED current at 15 V')],
  'bicolor-led-polarity-drive': R => [...keep(led, 'bicolor-led-polarity-drive')(R), ...val(R, 1 / period(R, 'CLK', 2.5, 0, 1e-2), 200, 5, 'clock, Hz')],
  // the 500 ohm sets both initial reverse currents: (5 + 0.3) / 500 = 10.6 mA; storage about tt x ln(1 + IF / IR) = 120 ns
  'diode-reverse-recovery': R => {
    const dur = n => { const x = R.get(n), T = R.time; let a = null, b = null; for (let i = 0; i < T.length; i++) if (T[i] > 0.9e-6 && T[i] < 1.9e-6 && x[i] < -0.5e-3) { if (a === null) a = T[i]; b = T[i]; } return b - a; };
    return [...is(R, 'I(D1)', 0.9e-6, 1.9e-6, 'min', -0.0114, 0.001, 'rectifier reverse peak'), ...is(R, 'I(D2)', 0.9e-6, 1.9e-6, 'min', -0.0105, 0.001, 'Schottky reverse peak'), ...val(R, dur('I(D1)'), 130e-9, 20e-9, 'rectifier reverse time'), ...val(R, dur('I(D2)'), 77e-9, 20e-9, 'Schottky reverse time')];
  },
  // 2 Vp / pi = 12.7 V less two 1N4007 drops (0.85 V at 0.35 A) and 1 ohm x 0.35 A = 10.5 V
  'bridge-lc-choke-input-filter': R => [...is(R, 'OUT', 0.2, 0.25, 'mean', 10.55, 0.3), ...is(R, 'OUT', 0.2, 0.25, 'pp', 0.97, 0.2, 'ripple')],
  // 4 x 10 V less four diode drops
  'cockcroft-walton-x4': R => is(R, 'VOUT', 0.018, 0.02, 'mean', 37.6, 0.3),
  // 6 x 5 V less six drops, about 26 V; 90 % of that at 8.8 ms
  'cockcroft-walton-x6': R => [...is(R, 'OUT', 0.019, 0.02, 'mean', 25.1, 0.4), ...val(R, R.edges('OUT', 'rise', 23.4)[0], 8.84e-3, 1e-3, 'time to 23.4 V')],
  // 2 x 5 V less two Schottky drops
  'diode-doubler-pump': R => is(R, 'VOUT', 1e-3, 2e-3, 'mean', 9.54, 0.05),
  // 5 x 1002 / 2002 - 2.5 = 2.4975 mV, times 100 x 10 k / (10 k + 0.5 k) = 95.2: 0.2377 V
  'wheatstone-strain-gauge': R => is(R, 'VOUT', 5e-4, 1e-3, 'mean', 0.2377, 0.002),
  // R = 15 k x 5^0.7 = 46.3 k || 1 M = 44.2 k; 5 x 10 / (44.2 + 10) = 0.922 V
  'ldr-night-light': R => is(R, 'LIGHT', 0.02, 0.05, 'mean', 0.922, 0.01),
  // 7 samples of 8 MHz = 0.875 us high in a 10 sample (1.25 us) slot for a 1 bit
  'ws2812-chain-ctrl': R => { const u = R.edges('DIN1', 'rise', 2.5), d = R.edges('DIN1', 'fall', 2.5), w = u.slice(0, 40).map(t => d.find(x => x > t) - t); return [...keep(disp, 'ws2812-chain-ctrl')(R), ...val(R, Math.min(...w), 0.375e-6, 0.06e-6, 'zero-bit high time'), ...val(R, Math.max(...w), 0.875e-6, 0.06e-6, 'one-bit high time'), ...val(R, u[2] - u[1], 1.25e-6, 0.06e-6, 'bit slot')]; },
  // 5 V / (1 - 0.6) = 12.5 V ideal, 12.4 V settled
  'boost-5v-to-12v': R => is(R, 'VOUT', 8e-3, 1e-2, 'mean', 12.5, 0.2),
  // 24 V x 0.5 x 2 x 0.4 = 9.6 V ideal
  'half-bridge-converter': R => is(R, 'OUT', 1e-3, 1.2e-3, 'mean', 9.5, 0.3, 'output'),
  // 0.45 x 0.5 x 48 = 10.8 V ideal; the converter settles at 10.4 V, but the 1 ms run is still ringing around it
  'forward-converter-single-switch': R => is(R, 'OUT', 8e-4, 1e-3, 'mean', 10.8, 0.8, 'output (still settling in this 1 ms run: 10.4 V at 3 ms)'),
  // sense 0.2 V peak / 0.4 ohm = 0.5 A; valley about half; average 0.40 A
  'led-driver-buck-constant-current': R => [...is(R, 'I(RS)', 8e-4, 1.5e-3, 'max', 0.50, 0.02), ...is(R, 'I(RS)', 8e-4, 1.5e-3, 'min', 0.254, 0.02), ...is(R, 'I(RS)', 8e-4, 1.5e-3, 'mean', 0.403, 0.02)],
  // I / (2 f C) = 0.09 A / (100 Hz x 1000 uF) = 0.9 V
  'bridge-7805': R => is(R, 'VRAW', 0.1, 0.2, 'pp', 0.88, 0.15, 'reservoir ripple'),
  // 1.25 V / 125 ohm = 10 mA over the whole 0 to 8 V sweep
  'lm317-constant-current-source': R => [...is(R, 'I(R1)', 0, 0.04, 'min', 0.0100, 0.0002), ...is(R, 'I(R1)', 0, 0.04, 'max', 0.0100, 0.0002)],
  // 0.7 V / 4.7 ohm = 149 mA limit; 6.8 V zener - 0.65 V = 6.1 V at the emitter
  'series-regulator-current-limit': R => [...is(R, 'OUT', 5e-3, 9e-3, 'mean', 5.78, 0.1, 'output at light load'), ...is(R, 'I(RS)', 0.012, 0.015, 'mean', 0.153, 0.008, 'limit current')],
  // thresholds on IN where LOAD crosses 5 V
  'uvlo-comparator-load-disconnect': R => { const u = R.edges('LOAD', 'rise', 5), d = R.edges('LOAD', 'fall', 5); return [...val(R, R.v('IN', u[0]), 9.2, 0.1, 'turn-on threshold'), ...val(R, R.v('IN', d[0]), 8.8, 0.1, 'turn-off threshold')]; },
  // 12 V / (0.5 ohm + about 0.15 ohm fuse and switch) = 18.7 A; opens 2.6 ms after the short
  'fuse-blow-on-short': R => [...is(R, 'I(F1)', 0.0195, 0.03, 'max', 18.7, 0.6, 'fault current'), ...val(R, R.edges('I(F1)', 'fall', 1)[0] - 0.02, 2.7e-3, 0.7e-3, 'time to blow')],
  'three-stage-surge-protection': R => [...is(R, 'LINE', 0, 1.2e-4, 'max', 419, 25, 'line peak'), ...is(R, 'PROTECTED', 0, 1.2e-4, 'max', 48.3, 1.5, 'protected peak')],
  // bias winding about 22 V into the 1 k controller load: 22 mA
  'flyback-bias-winding-controller-supply': R => is(R, 'BIAS', 1.5e-3, 2e-3, 'mean', 21.8, 0.5, 'bias rail'),
  // Q3 = 500 Hz, Q5 = 125 Hz from the 4 kHz clock
  'counter-4040-divider-chain': R => [...keep(cnt, 'counter-4040-divider-chain')(R), ...val(R, 1 / period(R, 'Q3', 2.5, 0.01, 0.064), 500, 10, 'Q3 Hz'), ...val(R, 1 / period(R, 'Q5', 2.5, 0.01, 0.064), 125, 5, 'Q5 Hz')],
  // 5 V less three junction drops with only the LED as load: 3.64 V; Q4 saturated at light load: 0.018 V
  'ttl-nand-gate-discrete': R => { const y = Array.from(R.get('Y')), lo = y.filter(v => v > -0.5 && v < 1).sort((a, b) => a - b), hi = y.filter(v => v > 3).sort((a, b) => a - b); return [...keep(fam, 'ttl-nand-gate-discrete')(R), ...val(R, lo[lo.length >> 1], 0.018, 0.01, 'output low'), ...val(R, hi[hi.length >> 1], 3.64, 0.05, 'output high')]; },
  // rail 3.3 V through RT1 (100 ohm) and the driver: low state (3.3 - 0.275) / 100 = 30.25 mA; high state (3.3 - 3.025) / 100 = 2.75 mA
  'tline-thevenin-termination': R => [...is(R, 'I(RT1)', 4e-8, 5e-8, 'max', 0.0302, 0.002, 'rail current, line low'), ...is(R, 'I(RT1)', 0, 5e-8, 'min', 0.00275, 0.0006, 'rail current, line high')],
  // 8 x 2R legs + 7 x R + the 2R termination = 16 resistors
  'r2r-dac-8bit-counter-ramp': (R, doc) => [...keep(dac, 'r2r-dac-8bit-counter-ramp')(R, doc), ...(doc.parts.filter(p => p.type === 'res').length === 16 ? [] : [`resistor count ${doc.parts.filter(p => p.type === 'res').length}, expected 16 (8 x 2R, 7 x R, 2R termination)`])],
  'pptc-short-circuit': R => is(R, 'I(F1)', 2.0, 2.3, 'max', 28.2, 1.5, 'fault peak'),
  // period = t_op + t_rel + the coil current's fall through D1 to drop-out (75 us ln 10 = 0.17 ms) = 5 + 3 + 0.14 ms (measured 8.14 ms)
  'relay-buzzer-self-interrupting': R => [...keep(rel, 'relay-buzzer-self-interrupting')(R), ...val(R, 1 / period(R, 'COILN', 6, 0.004, 0.05), 123, 5, 'buzz frequency, Hz')],
};

export const acChecks = {
  // inverting gain -9 = 19.08 dB, closed-loop corner 1 MHz / 10 = 100 kHz (-3 dB, 16.07 dB), 200 kHz: 9 / sqrt(1 + 4) = 4.02 = 12.09 dB
  'opamp-gbw-slew-limits': A => [...A.near('OUT', 1000, 19.08, 0.1, 'gain at 1 kHz'), ...A.near('OUT', 1e5, 16.07, 0.2, 'gain at 100 kHz'), ...A.near('OUT', 2e5, 12.1, 0.3, 'gain at 200 kHz')],
};
