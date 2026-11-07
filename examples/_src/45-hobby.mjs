import { withLay } from './_lay.mjs';

// Classic hobby circuits built around the 555 timer, CD4017 counter, comparators and an SCR.
// timer555 pins (rotation 'r'): gnd (-1,6) trig (-4,-2) out (4,0) reset (-1,-6) ctrl (1,6) thr (-4,0) dis (-4,2) vcc (1,-6).
const sim = (stop, speed, dt = 1e-4, vRange = 9) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

/** 555 astable: R1 from vcc to dis, R2 dis to thr/trig, C to ground; returns nothing. out net given. */
function astable(L, p, at, out, { r1, r2, c, vcc = 'VCC', reset = vcc }) {
  const th = p + 'TH', ds = p + 'DS', cv = p + 'CV';
  L.sym('U' + p, 'timer555', at, 'r', {}, undefined, ['GND', th, out, reset, cv, th, ds, vcc]);
  L.two('R1' + p, 'res', [at[0] - 14, at[1] - 12], 'd', 5, { r: r1 }, undefined, [vcc, ds]);
  L.two('R2' + p, 'res', [at[0] - 10, at[1] - 4], 'd', 5, { r: r2 }, undefined, [ds, th]);
  L.two('C' + p, 'cap', [at[0] - 6, at[1] + 4], 'd', 4, { c }, undefined, [th, 'GND']);
  L.two('CC' + p, 'cap', [at[0] + 2, at[1] + 10], 'd', 4, { c: 10e-9 }, undefined, [cv, 'GND']);
}

const key = [[0.02, 0.05], [0.08, 0.11], [0.14, 0.17], [0.23, 0.32], [0.35, 0.44], [0.47, 0.56]];

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Hobby circuits';

  def({ slug: 'led-flasher-555-alternating', category: cat, name: '555 LED flasher with two alternating LEDs',
    description: 'A 555 astable oscillates at about 1.5 Hz (1.44 / ((1 kΩ + 2 × 47 kΩ) × 10 µF)). One LED sits between the output and ground and lights while the output is high, the other between the supply and the output and lights while it is low, so they blink alternately. The simplest 555 project and the standard first test of the chip.',
    sim: sim(2, 0.2, 2e-4) }, L => {
    L.vdc('V9', 3, 4, 9, 'VCC');
    astable(L, 'A', [34, 22], 'OUT', { r1: 1000, r2: 47000, c: 10e-6 });
    L.two('RH', 'res', [48, 14], 'r', 4, { r: 470 }, undefined, ['OUT', '-']);
    L.two('DH', 'led', [52, 14], 'r', 4, { color: 'green' }, undefined, ['-', 'GND']);
    L.two('RL', 'res', [48, 6], 'r', 4, { r: 470 }, undefined, ['VCC', '-']);
    L.two('DL', 'led', [52, 6], 'r', 4, { color: 'red' }, undefined, ['-', 'OUT']);
    probes(L, 'OUT', 'ATH');
  });

  def({ slug: 'led-chaser-555-cd4017', category: cat, name: 'LED chaser: 555 clock and CD4017 decade counter',
    description: 'A 555 astable makes a 7 Hz clock and the CD4017 decade counter moves a single high output along Q0 to Q9, so ten LEDs light one after another and the light "chases" round the row. Wire Q6 to the RESET pin to shorten the sequence to six LEDs; the same chip with a sine-ish mapping gives Knight-Rider sweeps.',
    sim: sim(1.6, 0.16, 2e-4) }, L => {
    L.vdc('V9', 3, 4, 9, 'VCC');
    astable(L, 'A', [34, 24], 'CLK', { r1: 1000, r2: 100000, c: 1e-6 });
    const n = { clk: 'CLK', clk_inh: 'GND', rst: 'GND', vdd: 'VCC', vss: 'GND' };
    for (let i = 0; i < 10; i++) n['q' + i] = 'Q' + i;
    n.co = 'CO'; // the carry-out is not used: a name on it says so and keeps it from being reported as unconnected
    L.logic('U2', '4017', [64, 28], n);
    for (let i = 0; i < 10; i++) L.ledh('D' + i, 74, 14 + i * 3.4 | 0, 'Q' + i, ['red', 'yellow', 'green', 'blue', 'orange'][i % 5], 680);
    probes(L, 'CLK', ...Array.from({ length: 10 }, (_, i) => 'Q' + i));
  });

  def({ slug: 'metronome-555-speaker', category: cat, name: 'Electronic metronome with a 555 and a speaker',
    description: 'A 555 astable at about 1.9 Hz (114 beats per minute) is coupled through a 10 µF capacitor to an 8 Ω speaker: every edge of the output makes a click. A potentiometer in place of the 33 kΩ resistor sets the tempo from slow to fast. The click is the charging current of the coupling capacitor flowing through the speaker.',
    sim: sim(2.5, 0.25, 2e-4) }, L => {
    L.vdc('V9', 3, 4, 9, 'VCC');
    astable(L, 'A', [34, 22], 'OUT', { r1: 10000, r2: 33000, c: 10e-6 });
    L.two('CO', 'cap', [48, 14], 'r', 6, { c: 10e-6 }, undefined, ['OUT', 'SPA']);
    L.two('RS', 'res', [56, 14], 'r', 4, { r: 47 }, undefined, ['SPA', 'SP']);
    L.two('LS', 'speaker', [62, 14], 'd', 6, {}, undefined, ['SP', 'GND']);
    probes(L, 'OUT', 'SP');
  });

  def({ slug: 'siren-two-555-modulated', category: cat, name: 'Police siren from two 555 timers',
    description: 'A slow 555 (about 4 Hz) feeds its square wave through a resistor into the control pin of a second 555 that runs at about 1.4 kHz: shifting the control voltage moves the comparator thresholds and so the audio frequency, so the tone jumps between two pitches (the wail of a siren). The second output drives a speaker through a capacitor.',
    sim: sim(0.5, 5e-2, 1e-5) }, L => {
    L.vdc('V9', 3, 4, 9, 'VCC');
    astable(L, 'A', [30, 20], 'MOD', { r1: 4700, r2: 33000, c: 4.7e-6 });
    L.sym('UB', 'timer555', [74, 20], 'r', {}, undefined, ['GND', 'BTH', 'AUD', 'VCC', 'BCV', 'BTH', 'BDS', 'VCC']);
    L.two('R1B', 'res', [60, 8], 'd', 5, { r: 2200 }, undefined, ['VCC', 'BDS']);
    L.two('R2B', 'res', [64, 16], 'd', 5, { r: 10000 }, undefined, ['BDS', 'BTH']);
    L.two('CB', 'cap', [68, 24], 'd', 4, { c: 47e-9 }, undefined, ['BTH', 'GND']);
    L.two('RM', 'res', [60, 30], 'r', 8, { r: 22000 }, undefined, ['MOD', 'BCV']);
    L.two('CO', 'cap', [84, 12], 'r', 6, { c: 10e-6 }, undefined, ['AUD', 'SPA']);
    L.two('RS', 'res', [92, 12], 'r', 4, { r: 47 }, undefined, ['SPA', 'SP']);
    L.two('LS', 'speaker', [98, 12], 'd', 6, {}, undefined, ['SP', 'GND']);
    probes(L, 'MOD', 'AUD');
  });

  def({ slug: 'water-level-alarm-darlington', category: cat, name: 'Water level alarm with a Darlington transistor',
    description: 'Two exposed contacts in a tank are bridged by the water, which conducts a little current (here a 20 kΩ path) into the base of a Darlington pair (Q1A drives the base of Q1B, two real transistors: the npn "darlington" variant is only a symbol); the pair switches the buzzer on. The combined gain (β1 × β2) lets even water with a high resistance sound the alarm. The water rises at 5 ms and drops again at 20 ms.',
    sim: sim(30e-3, 3e-3, 1e-5, 5) }, L => {
    L.vdc('V5', 3, 4, 5, 'V5');
    L.vpl('VW', 9, 4, 'WET', [[0, 0], [5e-3, 0], [5.001e-3, 5], [20e-3, 5], [20.001e-3, 0], [30e-3, 0]]);
    L.sym('S1', 'vswitch', [24, 14], 'r', { von: 2.5, voff: 2.5, ron: 20000, roff: 1e10 }, undefined, ['V5', 'BASEIN', 'WET', 'GND']);
    L.two('RB', 'res', [34, 14], 'r', 6, { r: 1000 }, undefined, ['BASEIN', 'B']);
    L.sym('Q1A', 'npn', [46, 18], 'r', {}, undefined, ['BZN', 'B', 'M']);
    L.sym('Q1B', 'npn', [54, 24], 'r', {}, undefined, ['BZN', 'M', 'GND']); // the Darlington pair: Q1A drives Q1B, bases in cascade
    L.two('BZ1', 'buzzer', [52, 8], 'd', 6, {}, undefined, ['V5', 'BZN']);
    L.two('D1', 'diode', [58, 8], 'd', 6, {}, 'rectifier', ['BZN', 'V5']);
    probes(L, 'WET', 'BZN');
    L.probeI('I buzzer', 'BZ1');
  });

  def({ slug: 'battery-level-indicator-comparators', category: cat, name: 'Battery level indicator with three comparators',
    description: 'A 12 V lead-acid battery discharges from 12.6 V to 9 V. Three comparators watch it through voltage dividers against a 2.5 V reference: the green LED stays on above 11 V, the yellow one above 10 V, and the red LED lights below 10 V. Each divider scales the threshold voltage to 2.5 V so all three use the same reference.',
    sim: sim(20e-3, 2e-3, 2e-5, 12) }, L => {
    L.vpl('VB', 3, 4, 'BAT', [[0, 12.6], [20e-3, 9]]); L.vdc('VR', 9, 4, 2.5, 'VREF'); L.vdc('V5', 15, 4, 5, 'VCC');
    [['G', 34000, 'green', 0], ['Y', 30000, 'yellow', 1], ['R', 30000, 'red', 2]].forEach(([k, rt, col, i]) => {
      const y = 10 + i * 14;
      L.two('RT' + k, 'res', [26, y], 'd', 4, { r: rt }, undefined, ['BAT', 'T' + k]);
      L.two('RB' + k, 'res', [26, y + 6], 'd', 4, { r: 10000 }, undefined, ['T' + k, 'GND']);
      const inv = k === 'R';
      L.sym('C' + k, 'comparator', [42, y + 6], 'r', {}, undefined, inv ? ['VREF', 'T' + k, 'O' + k, 'VCC', 'GND'] : ['T' + k, 'VREF', 'O' + k, 'VCC', 'GND']);
      L.two('RL' + k, 'res', [52, y + 6], 'r', 3, { r: 470 }, undefined, ['O' + k, '-']);
      L.two('D' + k, 'led', [55, y + 6], 'r', 4, { color: col }, undefined, ['-', 'GND']);
    });
    probes(L, 'BAT', 'OG', 'OY', 'OR');
  });

  def({ slug: 'burglar-alarm-scr-latch', category: cat, name: 'Burglar alarm with an SCR latch',
    description: 'The loop wire shorts the SCR gate to ground while it is intact. Cutting (or briefly breaking) it lets the gate resistor pull current into the gate, the SCR fires and its anode current runs the siren; the SCR then stays on even after the loop is restored, because a thyristor only turns off when its current is interrupted. Here the loop is broken for 2 ms at 5 ms and the alarm keeps sounding.',
    sim: sim(30e-3, 3e-3, 1e-5, 9) }, L => {
    L.vdc('V9', 3, 4, 9, 'V9');
    L.vpl('VL', 9, 4, 'LOOPV', [[0, 5], [5e-3, 5], [5.001e-3, 0], [7e-3, 0], [7.001e-3, 5], [30e-3, 5]]);
    L.sym('S1', 'vswitch', [24, 16], 'r', { von: 2.5, voff: 2.5, ron: 1, roff: 1e9 }, undefined, ['GATE', 'GND', 'LOOPV', 'GND']);
    L.two('RG', 'res', [30, 6], 'd', 6, { r: 330 }, undefined, ['V9', 'GATE']);
    L.two('BZ1', 'buzzer', [44, 6], 'd', 6, { vrated: 9 }, undefined, ['V9', 'AN']);
    L.sym('Q1', 'scr', [44, 20], 'r', {}, undefined, ['AN', 'GND', 'GATE']);
    probes(L, 'LOOPV', 'GATE', 'AN');
    L.probeI('I siren', 'BZ1');
  });

  def({ slug: 'morse-code-practice-oscillator', category: cat, name: 'Morse code practice oscillator',
    description: 'A 555 astable at about 600 Hz is enabled by the key: its RESET pin is held low until the key closes, so the speaker only sounds while the key is pressed. The key line here replays "S O" (three dots, three dashes) with dot and dash lengths scaled to 30 ms and 90 ms.',
    sim: sim(0.6, 5e-2, 1e-5, 9) }, L => {
    L.vdc('V9', 3, 4, 9, 'VCC');
    const pts = [[0, 0]]; for (const [a, b] of key) pts.push([a, 0], [a + 1e-5, 9], [b, 9], [b + 1e-5, 0]); pts.push([0.6, 0]);
    L.vpl('VK', 9, 4, 'KEY', pts);
    astable(L, 'A', [38, 22], 'OUT', { r1: 4700, r2: 22000, c: 47e-9, reset: 'KEY' });
    L.two('CO', 'cap', [52, 14], 'r', 6, { c: 10e-6 }, undefined, ['OUT', 'SPA']);
    L.two('RS', 'res', [60, 14], 'r', 4, { r: 47 }, undefined, ['SPA', 'SP']);
    L.two('LS', 'speaker', [66, 14], 'd', 6, {}, undefined, ['SP', 'GND']);
    probes(L, 'KEY', 'OUT');
  });

  def({ slug: 'ultrasonic-tone-generator-555', category: cat, name: 'Ultrasonic tone generator (mosquito and pest repeller style)',
    description: 'A 555 astable with small timing parts runs at about 19 kHz, above the hearing of most adults, and drives a piezo speaker. The same circuit at lower frequencies makes audible beepers; here a 10 nF timing capacitor and 1 kΩ / 3.3 kΩ resistors give the high frequency. Output is the square wave on the piezo through a coupling capacitor.',
    sim: { dt: 2e-7, speed: 5e-5, vRange: 9, simulate: { stop: 0.5e-3, maxStep: 5e-7 } } }, L => {
    L.vdc('V9', 3, 4, 9, 'VCC');
    astable(L, 'A', [34, 22], 'OUT', { r1: 1000, r2: 3300, c: 10e-9 });
    L.two('CO', 'cap', [48, 14], 'r', 6, { c: 100e-9 }, undefined, ['OUT', 'SPA']);
    L.two('RS', 'res', [56, 14], 'r', 4, { r: 47 }, undefined, ['SPA', 'SP']);
    L.two('LS', 'speaker', [62, 14], 'd', 6, {}, undefined, ['SP', 'GND']);
    probes(L, 'OUT', 'SP');
  });
}

// ---------------------------------------------------------------------------------------------------------------
export const checks = {
  'led-flasher-555-alternating': R => { const f = R.freq('OUT', 0.2, 2, 4.5); return f > 1.2 && f < 1.8 ? [] : [`${f.toFixed(2)} Hz`]; },
  'led-chaser-555-cd4017': R => { const bad = R.each(0.1, 14, (t) => { const on = Array.from({ length: 10 }, (_, i) => R.b('Q' + i, t, 4.5)).reduce((a, b) => a + b, 0); return on === 1 ? undefined : `${on} outputs high`; }, { phase: 0.5, t0: 0.2 }); const f = R.freq('CLK', 0.2, 1.6, 4.5); return f > 5 && f < 9 ? bad : [...bad, `clock ${f.toFixed(1)} Hz`]; },
  'metronome-555-speaker': R => { const f = R.freq('OUT', 0.3, 2.5, 4.5); return f > 1.6 && f < 2.3 ? [] : [`${f.toFixed(2)} Hz`]; },
  'siren-two-555-modulated': R => { const a = R.freq('AUD', 0.1, 0.14, 4.5), b = R.freq('AUD', 0.2, 0.26, 4.5); return a > 1000 && b > 1000 && Math.abs(a - b) / Math.max(a, b) > 0.1 ? [] : [`audio ${a.toFixed(0)} / ${b.toFixed(0)} Hz`]; },
  'water-level-alarm-darlington': R => [...(Math.abs(R.v('I(BZ1)', 3e-3)) < 3e-3 ? [] : ['buzzer on while dry']), ...(Math.abs(R.v('I(BZ1)', 12e-3)) > 5e-3 ? [] : ['buzzer off while wet']), ...(Math.abs(R.v('I(BZ1)', 27e-3)) < 3e-3 ? [] : ['buzzer still on after drying'])],
  'battery-level-indicator-comparators': R => R.each(4e-3, 4, (t) => { const v = R.v('BAT', t), want = [v > 11, v > 10, v < 10].map(Number), got = ['OG', 'OY', 'OR'].map(n => R.b(n, t)); return want.join() === got.join() ? undefined : `${v.toFixed(2)} V: ${got} expected ${want}`; }, { phase: 0.5, t0: 1e-3 }),
  'burglar-alarm-scr-latch': R => [...(Math.abs(R.v('I(BZ1)', 3e-3)) < 1e-3 ? [] : ['siren on before the break']), ...(Math.abs(R.v('I(BZ1)', 20e-3)) > 3e-3 ? [] : ['siren off after the loop was restored'])],
  'morse-code-practice-oscillator': R => { const bad = []; for (const [a, b] of key.slice(0, 3)) { const f = R.freq('OUT', a + 5e-3, b, 4.5); if (!(f > 400 && f < 900)) bad.push(`key ${a}: ${f.toFixed(0)} Hz`); } if (R.edges('OUT', 'both', 4.5).filter(t => t > 0.06 && t < 0.075).length) bad.push('tone between the elements'); return bad; },
  'ultrasonic-tone-generator-555': R => { const f = R.freq('OUT', 0.1e-3, 0.5e-3, 4.5); return f > 15000 && f < 24000 ? [] : [`${f.toFixed(0)} Hz`]; },
};
