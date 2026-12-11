// The Auto maximum step of a transient (ui/src/panels/analysis/autoStep.ts). Run: node --test ui/tests/auto-step.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { autoMaxStep, vendorModels, niceDown, isAutoText, sourceScale, sourceEdges, codeFreq, codeFreqs, PTS_PER_SOURCE_PERIOD, PTS_PER_TIME_CONSTANT, PTS_PER_LC_PERIOD, PTS_PER_RUN, PTS_PER_EDGE, MAX_GUESSED_STEPS, PTS_PER_RING, MIN_PTS_PER_RING, pinCaps } = await import('../src/panels/analysis/autoStep.ts');
const { setupProblem, unreadable } = await import('../src/panels/analysis/setup-check.ts');

const near = (a, b, rel = 1e-9) => Math.abs(a - b) <= Math.abs(b) * rel;
const part = (id, type, p, nets) => ({ id, type, p, nets });
/** the reason with the format's thin spaces and word joiners as plain spaces */
const words = a => a.reason.replace(/⁠/g, '').replace(/[  ]/g, ' ');

test('short numbers: rounded down to 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 of a decade', () => {
  assert.equal(niceDown(9.4e-6), 8e-6);
  assert.equal(niceDown(2e-5), 2e-5);
  assert.equal(niceDown(1.99e-7), 1.5e-7);
  assert.equal(niceDown(3.3e-9), 3e-9);
  assert.equal(niceDown(1), 1);
  for (const x of [1.23e-12, 7.7e-3, 4.99, 0.051]) assert.ok(niceDown(x) <= x && niceDown(x) > x / 1.34, String(x));
});

test('Auto text: empty or "auto", any case; a number is a value of its own', () => {
  for (const s of ['', '  ', 'auto', 'Auto', ' AUTO ', undefined]) assert.equal(isAutoText(s), true, String(s));
  for (const s of ['1u', '0', '10n', 'autox']) assert.equal(isAutoText(s), false, s);
});

test('nothing in the circuit sets a time: 1000 points over the stop time', () => {
  const a = autoMaxStep([part('V1', 'vdc', { v: 5 }, [1, 0]), part('R1', 'res', { r: 1e3 }, [1, 0])], 0.2);
  assert.equal(a.value, 0.2 / PTS_PER_RUN);
  assert.equal(a.kind, 'stop');
  assert.match(a.reason, /1000 points over the stop time/);
});

test('a source: 50 points per period, named in the reason', () => {
  const a = autoMaxStep([part('V2', 'vsquare', { freq: 1e5 }, [1, 0]), part('R1', 'res', { r: 1e3 }, [1, 0])], 0.025);
  assert.ok(near(a.value, niceDown(1e-5 / PTS_PER_SOURCE_PERIOD)));
  assert.equal(a.kind, 'source');
  assert.deepEqual(a.parts, ['V2']);
  assert.match(words(a), /^50 points per period of V2's 100 kHz source$/);
});

test('a source at its default frequency (a sine is 50 Hz, a pulse 10 us)', () => {
  assert.equal(sourceScale(part('V1', 'vsin', {}, [1, 0])).s, 1 / 50);
  assert.equal(sourceScale(part('V1', 'vpulse', {}, [1, 0])).s, 1e-5);
  assert.equal(sourceScale(part('V1', 'vdc', { v: 1 }, [1, 0])), null);
  assert.equal(sourceScale(part('X1', 'pwmgen', {}, [1, 2, 0])).s, 1e-5);
  assert.equal(sourceScale(part('U1', 'buck', { fsw: 5e5 }, [1, 2, 0])).s, 2e-6);
});

test('a narrow pulse (1 % PWM): the short part of the period sets the scale', () => {
  const sc = sourceScale(part('V1', 'vpulse', { period: 1e-3, width: 1e-5 }, [1, 0]));
  assert.equal(sc.pulse, true);
  assert.ok(near(sc.s, 2e-5));
  const a = autoMaxStep([part('V1', 'vpulse', { period: 1e-3, width: 1e-5 }, [1, 0])], 0.01);
  assert.match(a.reason, /narrow pulse/);
  // a square at 50 % keeps its period
  assert.equal(sourceScale(part('V1', 'vsquare', { freq: 1e3, duty: 0.5 }, [1, 0])).pulse, false);
});

test('an RC time constant: 20 points per R times C, from the resistor sharing the moving net', () => {
  // 10 k from VOUT (2) to the cap node (1), 100 nF to ground: 1 ms
  const parts = [part('U1', 'opamp', {}, [3, 1, 2]), part('R', 'res', { r: 1e4 }, [2, 1]), part('C1', 'cap', { c: 1e-7 }, [1, 0])];
  const a = autoMaxStep(parts, 0.2);
  assert.ok(near(a.value, niceDown(1e-3 / PTS_PER_TIME_CONSTANT)));
  assert.equal(a.kind, 'rc');
  assert.match(words(a), /^20 points per time constant of C1 and R \(1 ms\)$/);
});

test('a tie between a time constant and the stop time is said as the time constant', () => {
  const parts = [part('R', 'res', { r: 1e4 }, [2, 1]), part('C1', 'cap', { c: 1e-7 }, [1, 0])];
  const a = autoMaxStep(parts, 1e-3 / PTS_PER_TIME_CONSTANT * PTS_PER_RUN);
  assert.equal(a.kind, 'rc');
});

test('a capacitor across a DC supply, or a resistor only sharing ground, sets nothing', () => {
  const parts = [part('V1', 'vdc', { v: 5 }, [1, 0]), part('CD', 'cap', { c: 1e-7 }, [1, 0]), part('RL', 'res', { r: 10 }, [1, 0]), part('RX', 'res', { r: 1 }, [2, 0])];
  assert.equal(autoMaxStep(parts, 0.2).kind, 'stop');
  // stacked supplies: +5 V on +12 V
  const stacked = [part('V1', 'vdc', { v: 12 }, [1, 0]), part('V2', 'vdc', { v: 5 }, [2, 1]), part('C', 'cap', { c: 1e-9 }, [2, 1]), part('R', 'res', { r: 1 }, [2, 0])];
  assert.equal(autoMaxStep(stacked, 0.2).kind, 'stop');
});

test('an LC pair: 50 points per period of the tank', () => {
  const parts = [part('L1', 'ind', { l: 1e-5 }, [1, 0]), part('C1', 'cap', { c: 5.1e-9 }, [1, 0])];
  const a = autoMaxStep(parts, 6e-5);
  const per = 2 * Math.PI * Math.sqrt(1e-5 * 5.1e-9);
  assert.ok(near(a.value, niceDown(per / PTS_PER_LC_PERIOD)));
  assert.equal(a.kind, 'lc');
  assert.match(words(a), /L1 with C1 \(705 kHz\)/);
});

test('L / R only for a resistor in series (a bias resistor beside a choke is no time constant of it)', () => {
  const series = [part('V1', 'vsquare', { freq: 10 }, [1, 0]), part('R1', 'res', { r: 100 }, [1, 2]), part('L1', 'ind', { l: 1e-3 }, [2, 0])];
  const a = autoMaxStep(series, 0.01);
  assert.equal(a.kind, 'rl');
  assert.ok(near(a.value, niceDown(1e-5 / PTS_PER_TIME_CONSTANT)));
  // the same choke with a second part on its net: not a series pair
  const shared = [...series, part('Q1', 'npn', {}, [2, 3, 0])];
  assert.notEqual(autoMaxStep(shared, 0.01).kind, 'rl');
});

test('a tiny parasitic time constant never asks for more than 50 000 steps', () => {
  const parts = [part('R', 'res', { r: 1 }, [1, 2]), part('C', 'cap', { c: 1e-12 }, [2, 0])];
  const a = autoMaxStep(parts, 1e-3);
  assert.ok(near(a.value, niceDown(1e-3 / MAX_GUESSED_STEPS)));
  assert.equal(a.limited, true);
  assert.match(a.reason, /limited to 50,000 steps over the stop time/);
});

test('a fast source wins over a slow time constant, and the smallest of all is taken', () => {
  const parts = [part('V1', 'vsin', { freq: 1e6 }, [1, 0]), part('R', 'res', { r: 1e3 }, [1, 2]), part('C', 'cap', { c: 1e-6 }, [2, 0])];
  const a = autoMaxStep(parts, 1e-3);
  assert.equal(a.kind, 'source');
  assert.ok(near(a.value, niceDown(1e-6 / PTS_PER_SOURCE_PERIOD)));
});

test('values written as text are read, junk is the default', () => {
  const a = autoMaxStep([part('V2', 'vsin', { freq: '1000' }, [1, 0])], 1);
  assert.ok(near(a.value, niceDown(1e-3 / PTS_PER_SOURCE_PERIOD)));
  const b = autoMaxStep([part('V2', 'vsin', { freq: 'abc' }, [1, 0])], 1);
  assert.ok(near(b.value, niceDown(1 / 50 / PTS_PER_SOURCE_PERIOD)));
});

test('a stop time that is no time gives nothing', () => {
  for (const s of [0, -1, NaN, Infinity]) assert.equal(autoMaxStep([], s), null);
});

test('the reproduction circuits get a step near the hand-chosen one', () => {
  // Colpitts (examples/oscillators): L1 10 uH, C1 = C2 = 5.1 nF, out cap 100 pF, RE 1 k; the old 1 us default read
  // 951.6 kHz against 997.5 kHz converged. Auto must resolve a 1 MHz period with at least 50 points.
  const colpitts = [part('VCC', 'vpulse', { v1: 0, v2: 9, rise: 1e-6, fall: 1e-6, width: 10, period: 20 }, [1, 0]), part('R1', 'res', { r: 47e3 }, [1, 2]),
    part('R2', 'res', { r: 15e3 }, [2, 0]), part('CB', 'cap', { c: 2.2e-9 }, [2, 0]), part('Q1', 'npn', {}, [3, 2, 4]), part('L1', 'ind', { l: 1e-5 }, [1, 3]),
    part('C1', 'cap', { c: 5.1e-9 }, [3, 4]), part('C2', 'cap', { c: 5.1e-9 }, [4, 0]), part('RE', 'res', { r: 1e3 }, [4, 0]), part('CO', 'cap', { c: 1e-10 }, [3, 5]), part('RL', 'res', { r: 1e5 }, [5, 0])];
  const a = autoMaxStep(colpitts, 6e-5);
  assert.ok(a.value <= 1e-6 / 50, `${a.value}`);
  assert.ok(6e-5 / a.value < 1e5, 'not a runaway step count');
  // the 14 Hz astable: the old default took 400 000 steps; Auto stays near the example's own 100 us
  const astable = [part('VCC', 'vdc', { v: 5 }, [1, 0]), part('RC1', 'res', { r: 470 }, [1, 2]), part('RB1', 'res', { r: 47e3 }, [1, 3]), part('Q1', 'npn', {}, [2, 4, 0]),
    part('CA', 'cap', { c: 1e-6 }, [2, 3 + 2]), part('CB', 'cap', { c: 1e-6 }, [3, 6]), part('Q2', 'npn', {}, [6, 3, 0]), part('RC2', 'res', { r: 470 }, [1, 6]), part('RB2', 'res', { r: 51e3 }, [1, 4])];
  const b = autoMaxStep(astable, 0.4);
  assert.ok(b.value >= 1e-5 && b.value <= 1e-4, `${b.value}`);
});

test('the setup takes an empty maximum step as Auto, a bad one is still refused', () => {
  const tran = { stop: '10m', start: '0', maxStep: '', method: 'trap', uic: 'no' };
  assert.equal(setupProblem('tran', tran), null);
  assert.equal(setupProblem('tran', { ...tran, maxStep: 'Auto' }), null);
  assert.deepEqual(unreadable('tran', tran), []);
  assert.match(setupProblem('tran', { ...tran, maxStep: 'abc' }), /Maximum timestep is not a number/);
  assert.match(setupProblem('tran', { ...tran, maxStep: '-1u' }), /greater than zero/);
  // only the transient's maximum step can be left empty
  assert.match(setupProblem('tran', { ...tran, stop: '' }), /Stop time is not a number/);
});

test('a slow edge: a few points across it (a 1 ms rise in a 2 s run of a transistor switch)', () => {
  // examples/transistor-amplifiers/transistor-switch-led without its saved step: at stop / 1000 = 2 ms the collector
  // rose to 19.45 V on a 12 V supply (ngspice 19.43 V at that step, 11.2 V at 10 us); at 1 ms / 5 it reads 11.18 V
  const parts = [part('VCC', 'vdc', { v: 12 }, [1, 0]), part('RC', 'res', { r: 470 }, [1, 2]), part('D1', 'led', {}, [2, 3]), part('Q1', 'npn', {}, [3, 4, 0]),
    part('V1', 'vpulse', { v1: 0, v2: 3.3, width: 0.5, period: 1, rise: 1e-3, fall: 1e-3 }, [5, 0]), part('RB', 'res', { r: 5600 }, [5, 4])];
  const a = autoMaxStep(parts, 2);
  assert.equal(a.value, 1e-3 / PTS_PER_EDGE);
  assert.equal(a.kind, 'source');
  assert.match(words(a), /^5 points across the 1 ms rising edge of V1$/);
  // the same pulse with sharp (1 ns) edges: the corners are breakpoints, the stop time sets the step
  const sharp = parts.map(q => q.id === 'V1' ? { ...q, p: { ...q.p, rise: 1e-9, fall: 1e-9 } } : q);
  assert.equal(autoMaxStep(sharp, 2).kind, 'stop');
  // an edge left at its default is no slow edge
  assert.deepEqual(sourceEdges(part('V1', 'vpulse', { period: 1, width: 0.5 }, [1, 0])), []);
});

test('a PWL source: its shortest ramp (a flat stretch is no ramp)', () => {
  const e = sourceEdges(part('V1', 'vpwl', { points: [[0, 0], [1e-3, 0], [1.1e-3, 12], [0.5, 12], [0.6, 0]] }, [1, 0]));
  assert.equal(e.length, 1);
  assert.ok(near(e[0].s, 1e-4));
  const a = autoMaxStep([part('V1', 'vpwl', { points: [[0, 0], [1e-3, 0], [1.1e-3, 12]] }, [1, 0]), part('R1', 'res', { r: 1e3 }, [1, 0])], 0.04);
  assert.ok(near(a.value, 2e-5));
  assert.match(words(a), /shortest ramp of V1/);
});

test('the PWM a microcontroller or a control block sets in its code', () => {
  for (const [t, f] of [['25kHz', 25e3], ['5 kHz', 5e3], ['20000.0', 2e4], ['200e3', 2e5], ['1MHz', 1e6], ['1meg', 1e6], ['x', NaN]]) assert.ok(Object.is(codeFreq(t), f) || near(codeFreq(t), f), `${t} -> ${codeFreq(t)}`);
  const mcu = code => part('U1', 'mcu', { code }, [1, 2, 0]);
  assert.deepEqual(codeFreqs(mcu(['pin TACH = PA0 analog 12bit', 'pin GATE = PA8 pwm 5kHz', 'every(1ms) { duty(GATE, 0.5) }'].join('\n'))), [5e3]);
  assert.deepEqual(codeFreqs(mcu('setup() { pwm(FAN, 25kHz, 0.4) }')), [25e3]);
  assert.deepEqual(codeFreqs(mcu('loop() { analogWrite(LED, 128) }')), [490]);
  assert.deepEqual(codeFreqs(mcu(['// pwm 99kHz is in a comment', 'loop() { }'].join('\n'))), []);
  assert.deepEqual(codeFreqs(part('U1', 'ctrl', { code: 'fn step(s, t, ain) { pwm(0, 20000.0, 0.5); }' }, [1, 0])), [2e4]);
  const a = autoMaxStep([part('U1', 'ctrl', { code: 'fn step(s, t, ain) { pwm(0, 20000.0, d); pwm(1, 20000.0, -d); }' }, [1, 2, 0]), part('R1', 'res', { r: 10 }, [1, 2])], 0.1);
  assert.equal(a.value, 1 / 2e4 / PTS_PER_SOURCE_PERIOD);
  assert.match(words(a), /^50 points per period of U1's 20 kHz PWM$/);
});

test('a transformer winding counts as an inductor (the Joule thief)', () => {
  // examples/oscillators/joule-thief without its saved step: at the stop time / 1000 = 2 us it did not oscillate
  // (collector swing 2 V, base 5 mV); 3.15 kHz with a 5 V swing at 1 us, 200 ns and 50 ns
  const parts = [part('V1', 'vdc', { v: 1.2 }, [1, 0]), part('T1', 'xfmr', { lp: 1e-3, ratio: 1, k: 0.98 }, [1, 2, 1, 3]), part('R1', 'res', { r: 1e3 }, [3, 4]),
    part('Q1', 'npn', {}, [2, 4, 0]), part('LED1', 'led', {}, [2, 0])];
  const a = autoMaxStep(parts, 2e-3);
  assert.equal(a.kind, 'rl');
  assert.equal(a.value, 5e-8);
  assert.match(words(a), /time constant of T1 and R1 \(1 µs\)/);
});

test('a run in ngspice (vendor models in the desktop app): only the source limits and the stop time count', () => {
  // a 10 k / 10 pF time constant (5 ns, limited to 40 ns) under a 100 kHz sine: the built-in engine 40 ns, ngspice the
  // sine's 200 ns
  const parts = [part('V1', 'vsin', { amp: 1, freq: 1e5 }, [1, 0]), part('R', 'res', { r: 1e4 }, [1, 2]), part('C1', 'cap', { c: 1e-11 }, [2, 0])];
  assert.equal(autoMaxStep(parts, 2e-3).value, 4e-8);
  const a = autoMaxStep(parts, 2e-3, { ngspice: true });
  assert.equal(a.kind, 'source');
  assert.equal(a.value, 2e-7);
  // only time constants: the stop time / 1000, said with ngspice's own steps
  const rc = [part('V1', 'vdc', { v: 1 }, [1, 0]), part('R', 'res', { r: 1e4 }, [1, 2]), part('C1', 'cap', { c: 1e-9 }, [2, 0])];
  const b = autoMaxStep(rc, 2e-3, { ngspice: true });
  assert.equal(b.kind, 'stop');
  assert.match(b.reason, /ngspice steps finer where vendor models need it/);
  // a long run: never coarser than the 0.3.8 app's 1 us (stop / 1000 would be 2 ms)
  const c = autoMaxStep(rc, 2, { ngspice: true });
  assert.equal(c.value, 1e-6);
  assert.match(c.reason, /the step 0\.3\.8 used/);
  assert.equal(vendorModels([{ type: 'subckt', p: { model: 'LM5116' } }]), true);
  assert.equal(vendorModels([{ type: 'res', p: { r: 1 } }]), false);
});

test('device capacitance per pin: diode cj0, MOSFET cgd / cgs / cbd, BJT cjc / cje', () => {
  assert.deepEqual(pinCaps(part('D1', 'diode', { cj0: 4e-12 }, [1, 2])), [4e-12, 4e-12]);
  assert.deepEqual(pinCaps(part('D2', 'diode', { cjo: '5e-12' }, [1, 2])), [5e-12, 5e-12]);
  const m = pinCaps(part('M1', 'nmos', { cgs: 1.5e-9, cgd: 1.5e-10 }, [1, 2, 0]));
  assert.ok(near(m[0], 1.5e-10) && near(m[1], 1.65e-9) && near(m[2], 1.5e-9), String(m));
  const q = pinCaps(part('Q1', 'npn', { cjc: 2e-12, cje: 5e-12 }, [1, 2, 0]));
  assert.ok(near(q[0], 2e-12) && near(q[1], 7e-12) && near(q[2], 5e-12), String(q));
  assert.deepEqual(pinCaps(part('R1', 'res', { r: 1 }, [1, 2])), []);
  assert.deepEqual(pinCaps(part('D3', 'diode', {}, [1, 2])), [0, 0]);
});

// examples/power-and-drives/inductive-load-flyback: a 100 mH relay coil, 100 R, switched off by a MOSFET with cgd 150 pF
// (a zener clamp from the drain). Without its saved step Auto took the stop time / 1000 = 20 us and the drain ring after
// the clamp read 38.7 kHz; converged (200 ns, ngspice) 41.08 kHz = 1 / (2 pi sqrt(0.1 H x 150 pF))
const coil = (extra = []) => [part('VCC', 'vdc', { v: 12 }, [1, 0]), part('L2', 'ind', { l: 0.1 }, [1, 2]), part('R2', 'res', { r: 100 }, [2, 3]),
  part('M2', 'nmos', { vto: 1.5, kp: 11.4, cgs: 1.5e-9, cgd: 1.5e-10 }, [3, 4, 0]), part('VG', 'vpulse', { v1: 0, v2: 5, delay: 1e-3, width: 5e-3, period: 1e-2, rise: 1e-6, fall: 1e-6 }, [4, 0]), ...extra];

test('an inductor rings with the device capacitance on its node: 25 points per ring period', () => {
  const a = autoMaxStep(coil(), 0.02);
  assert.equal(a.kind, 'ring');
  const per = 2 * Math.PI * Math.sqrt(0.1 * 1.5e-10);
  assert.equal(a.value, niceDown(per / PTS_PER_RING));
  assert.equal(a.value, 8e-7);
  assert.deepEqual(a.parts, ['L2', 'M2']);
  assert.match(words(a), /^25 points per period of the ring of L2 with the capacitance of M2 \(41\.1 kHz\)$/);
  // the same on the coil's own node (no resistor between), and through a transformer winding
  const direct = [part('VCC', 'vdc', { v: 12 }, [1, 0]), part('L1', 'ind', { l: 0.1 }, [1, 3]), part('M1', 'nmos', { cgd: 1.5e-10 }, [3, 4, 0]), part('VG', 'vsquare', { freq: 100 }, [4, 0])];
  assert.equal(autoMaxStep(direct, 0.02).kind, 'ring');
  const xf = [part('VCC', 'vdc', { v: 12 }, [1, 0]), part('T1', 'xfmr', { lp: 0.1, ratio: 1 }, [1, 3, 5, 0]), part('M1', 'nmos', { cgd: 1.5e-10 }, [3, 4, 0]), part('VG', 'vsquare', { freq: 100 }, [4, 0])];
  assert.equal(autoMaxStep(xf, 0.02).kind, 'ring');
});

test('no ring without device capacitance, through a damping resistor, or in an ngspice run', () => {
  // no cgd / cj0 given: the stop time / 1000, as before
  const bare = coil().map(q => (q.id === 'M2' ? part('M2', 'nmos', { vto: 1.5 }, q.nets) : q));
  assert.equal(autoMaxStep(bare, 0.02).kind, 'stop');
  // 100 k in series is above 2 sqrt(L / C) = 51.6 k: the node is overdamped
  const damped = coil().map(q => (q.id === 'R2' ? part('R2', 'res', { r: 1e5 }, q.nets) : q));
  assert.notEqual(autoMaxStep(damped, 0.02).kind, 'ring');
  // the coil's own dcr counts in series
  const lossy = coil().map(q => (q.id === 'L2' ? part('L2', 'ind', { l: 0.1, dcr: 1e5 }, q.nets) : q));
  assert.notEqual(autoMaxStep(lossy, 0.02).kind, 'ring');
  assert.notEqual(autoMaxStep(coil(), 0.02, { ngspice: true }).kind, 'ring');
});

test('a ring the step budget cannot resolve is left alone (a converter or motor ring over a long run)', () => {
  // a 10 uH motor winding with 25 nF of MOSFET capacitance rings at 318 kHz: over 60 ms, 50 000 steps of 1.2 us give it
  // 2.6 points. It was 7.9x the run time for the same result: Auto stays with the stop time / 1000
  const motor = [part('VCC', 'vdc', { v: 12 }, [1, 0]), part('M1', 'nmos', { cgd: 2.5e-8 }, [2, 3, 0]), part('LM', 'ind', { l: 1e-5 }, [2, 1]), part('VG', 'vpulse', { width: 0.01, period: 0.02 }, [3, 0])];
  const a = autoMaxStep(motor, 0.06);
  assert.notEqual(a.kind, 'ring');
  // the same ring over a run short enough to resolve it with MIN_PTS_PER_RING points is resolved (limited to 50 000 steps)
  const per = 2 * Math.PI * Math.sqrt(1e-5 * 2.5e-8);
  const stop = per / MIN_PTS_PER_RING * MAX_GUESSED_STEPS * 0.99;
  const b = autoMaxStep(motor.map(q => (q.id === 'VG' ? part('VG', 'vpulse', { width: stop / 4, period: stop / 2 }, q.nets) : q)), stop);
  assert.equal(b.kind, 'ring');
  assert.equal(b.limited, true);
});
