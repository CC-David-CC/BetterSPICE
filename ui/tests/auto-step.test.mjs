// The Auto maximum step of a transient (ui/src/panels/analysis/autoStep.ts). Run: node --test ui/tests/auto-step.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { autoMaxStep, niceDown, isAutoText, sourceScale, PTS_PER_SOURCE_PERIOD, PTS_PER_TIME_CONSTANT, PTS_PER_LC_PERIOD, PTS_PER_RUN, MAX_GUESSED_STEPS } = await import('../src/panels/analysis/autoStep.ts');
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
