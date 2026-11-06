import { withLay } from './_lay.mjs';

// LED drivers: constant-current sources, PWM dimming, flashers, colour mixing, strips.
const sim = (stop, speed, dt = 1e-5, vRange = 12) => ({ dt, speed, vRange, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));

export default function (def0) {
  const def = withLay(def0);
  const cat = 'LED drivers';

  def({ slug: 'constant-current-led-two-transistors', category: cat, name: 'Constant-current LED driver from two transistors',
    description: 'Q2 senses the voltage across the 33 Ω resistor and steals base drive from the pass transistor Q1 as soon as it reaches its base-emitter voltage (0.65 to 0.68 V at this current), so the current settles at about 0.67 V / 33 Ω ≈ 20 mA whatever the supply does. The supply ramps from 6 V to 15 V: a plain resistor would change the LED current by a factor of three, this circuit by a few percent (19.5 to 20.4 mA over the ramp).',
    sim: sim(10e-3, 1e-3, 1e-5) }, L => {
    L.vpl('VS', 3, 4, 'VIN', [[0, 6], [10e-3, 15]]);
    L.two('D1', 'led', [24, 6], 'd', 6, { color: 'red' }, undefined, ['VIN', 'C1']);
    L.sym('Q1', 'npn', [36, 20], 'r', {}, undefined, ['C1', 'B1', 'E1']);
    L.two('RB', 'res', [18, 6], 'd', 6, { r: 4700 }, undefined, ['VIN', 'B1']);
    L.sym('Q2', 'npn', [24, 30], 'r', {}, undefined, ['B1', 'E1', 'GND']);
    L.two('RS', 'res', [37, 22], 'd', 6, { r: 33 }, undefined, ['-', 'GND']);
    probes(L, 'VIN', 'C1');
    L.probeI('I LED', 'D1');
  });

  def({ slug: 'lm317-constant-current-led-source', category: cat, name: 'LM317 as a constant-current LED source',
    description: 'An adjustable regulator keeps 1.25 V between its OUT and ADJ pins, so a resistor between them sets a constant current of 1.25 V / 62 Ω = 20 mA that flows on into the load (the ADJ pin current is negligible). Three red LEDs in series run from a 9 V supply, and the current stays 20 mA if you swap them for different LEDs or change the supply.',
    sim: sim(2e-3, 2e-4, 1e-5) }, L => {
    L.vdc('VS', 3, 4, 9, 'VIN');
    L.sym('U1', 'ldo', [26, 16], 'r', {}, 'adj3', ['ADJ', 'OUT', 'VIN']);
    L.two('RS', 'res', [34, 16], 'd', 6, { r: 62 }, undefined, ['OUT', 'ADJ']);
    L.two('D1', 'led', [26, 24], 'd', 4, { color: 'red' }, undefined, ['ADJ', 'L1']);
    L.two('D2', 'led', [26, 30], 'd', 4, { color: 'red' }, undefined, ['L1', 'L2']);
    L.two('D3', 'led', [26, 36], 'd', 4, { color: 'red' }, undefined, ['L2', 'GND']);
    probes(L, 'OUT', 'ADJ');
    L.probeI('I LED', 'D1');
  });

  def({ slug: 'led-pwm-dimmer-comparator-triangle', category: cat, name: 'LED PWM dimmer from a comparator and a triangle wave',
    description: 'A comparator compares a 1 kHz triangle with a control voltage; its output is a PWM signal whose duty cycle follows the control voltage. A MOSFET switches the LED, so brightness (the average current) is proportional to the duty cycle without the colour shift and heat of analog dimming. The control sweeps from 0.5 V to 4.5 V.',
    sim: sim(20e-3, 2e-3, 2e-6, 5) }, L => {
    L.two('VT', 'vfunc', [3, 4], 'd', 4, { wave: 'triangle', freq: 1000, vpp: 5, levels: 'from0' }, undefined, ['TRI', 'GND']);
    L.vpl('VC', 9, 4, 'CTRL', [[0, 0.5], [20e-3, 4.5]]); L.supply(15, 4); L.vdc('V12', 21, 4, 12, 'V12');
    L.sym('U1', 'comparator', [32, 18], 'r', {}, undefined, ['CTRL', 'TRI', 'PWM', 'VCC', 'GND']);
    L.sym('Q1', 'nmos', [52, 22], 'r', { vto: 2, kp: 10, lambda: 0.01 }, 'power', ['DRAIN', 'PWM', 'GND']);
    L.two('RL', 'res', [60, 6], 'd', 4, { r: 120 }, undefined, ['V12', '-']);
    L.two('D1', 'led', [60, 10], 'd', 6, { color: 'white' }, undefined, ['-', 'DRAIN']);
    probes(L, 'TRI', 'CTRL', 'PWM', 'DRAIN');
    L.probeI('I LED', 'D1');
  });

  def({ slug: 'bicolor-led-polarity-drive', category: cat, name: 'Bicolor LED driven by polarity reversal',
    description: 'A two-lead bicolor LED holds a red and a green LED back to back, so the colour depends on the polarity of the voltage across it. Two gate outputs driven in opposite phase swing the voltage across the 330 Ω and the pair both ways: red while P1 is high, green while P2 is. The clock is 200 Hz here, so the two colours blend; slow it to about 2 Hz to see them alternate.',
    sim: sim(10e-3, 1e-3, 1e-5, 5) }, L => {
    L.vsq('VC', 3, 4, 'CLK', 200);
    L.gate('G1', 'buf', [20, 16], ['CLK', 'P1']);
    L.gate('G2', 'inv', [20, 26], ['CLK', 'P2']);
    L.two('R1', 'res', [32, 14], 'r', 6, { r: 330 }, undefined, ['P1', 'M']);
    L.two('D1', 'led', [40, 12], 'r', 6, { color: 'red' }, undefined, ['M', 'P2']);
    L.two('D2', 'led', [40, 20], 'r', 6, { color: 'green' }, undefined, ['P2', 'M']);
    probes(L, 'CLK', 'P1', 'P2');
    L.probeI('I red', 'D1'); L.probeI('I green', 'D2');
  });

  def({ slug: 'rgb-led-colour-cycle-ctrl', category: cat, name: 'RGB LED colour cycle with PWM channels',
    description: 'A controller drives the three colours of a common-cathode RGB LED with three PWM channels whose duty cycles are sine waves 120° apart, so the mixed colour glides around the colour wheel (red, yellow, green, cyan, blue, magenta) once every 50 ms (compressed; a real fade takes seconds). Three 330 Ω resistors set the currents.',
    sim: sim(50e-3, 5e-3, 2e-6, 5) }, L => {
    const code = `fn init(s) { }
fn step(s, t, ain) {
  let ph = 2.0 * pi() * t / 0.05;
  pwm(0, 20000.0, 0.5 + 0.5 * sin(ph));
  pwm(1, 20000.0, 0.5 + 0.5 * sin(ph + 2.094));
  pwm(2, 20000.0, 0.5 + 0.5 * sin(ph + 4.189));
}`;
    L.sym('U1', 'ctrl', [22, 18], 'r', { inputs: 1, outputs: 3, fs: 5000, vhi: 5, vref: 5, code }, undefined, ['GND', 'PR', 'PG', 'PB', 'GND']);
    ['PR', 'PG', 'PB'].forEach((n, i) => L.two('R' + i, 'res', [32, 14 + i * 3 + 1], 'r', 6, { r: 330 }, undefined, [n, 'L' + 'RGB'[i]]));
    L.sym('D1', 'led_rgb', [48, 18], 'r', {}, 'cc', ['LR', 'LG', 'LB', 'GND']);
    probes(L, 'PR', 'PG', 'PB');
  });

  def({ slug: 'led-strip-series-parallel-12v', category: cat, name: 'LED strip: series strings in parallel from 12 V',
    description: 'A 12 V strip is built from identical strings of three white LEDs (about 3.3 V each at this current) with one 47 Ω resistor per string: (12 V − 9.9 V) / 47 Ω ≈ 45 mA per string (57 mA if the LEDs dropped only 3.1 V). Because every string has its own resistor the strings do not steal current from each other the way directly paralleled LEDs would.',
    sim: sim(2e-3, 2e-4, 1e-5) }, L => {
    L.vdc('V12', 3, 4, 12, 'V12');
    for (let k = 0; k < 3; k++) {
      const x = 22 + k * 10;
      L.two('R' + k, 'res', [x, 6], 'd', 4, { r: 47 }, undefined, ['V12', '-']);
      L.two('D' + k + 'a', 'led', [x, 10], 'd', 4, { color: 'white' }, undefined, ['-', '-']);
      L.two('D' + k + 'b', 'led', [x, 14], 'd', 4, { color: 'white' }, undefined, ['-', '-']);
      L.two('D' + k + 'c', 'led', [x, 18], 'd', 4, { color: 'white' }, undefined, ['-', 'GND']);
    }
    L.probeI('I string 1', 'R0'); L.probeI('I string 2', 'R1'); L.probeI('I string 3', 'R2');
  });
}

// ---------------------------------------------------------------------------------------------------------------
export const checks = {
  'constant-current-led-two-transistors': R => { const w = R.win('I(D1)', 1e-3, 10e-3); const lo = w.min * 1e3, hi = w.max * 1e3; return lo > 14 && hi < 22 && hi / lo < 1.15 ? [] : [`LED current ${lo.toFixed(1)}..${hi.toFixed(1)} mA`]; },
  'lm317-constant-current-led-source': R => { const i = R.win('I(D1)', 1e-3, 2e-3).mean * 1e3; return Math.abs(i - 20) < 1.5 ? [] : [`${i.toFixed(2)} mA`]; },
  'led-pwm-dimmer-comparator-triangle': R => { const a = R.duty('PWM', 2e-3, 5e-3), b = R.duty('PWM', 15e-3, 18e-3); return b > a + 0.3 && b > 0.75 && a < 0.35 ? [] : [`duty ${(a * 100).toFixed(0)} % -> ${(b * 100).toFixed(0)} %`]; },
  'bicolor-led-polarity-drive': R => { const a = R.win('I(D1)', 2e-3, 10e-3), b = R.win('I(D2)', 2e-3, 10e-3); return a.max > 3e-3 && b.max > 3e-3 && a.min > -1e-3 && b.min > -1e-3 ? [] : [`red ${a.min}..${a.max}, green ${b.min}..${b.max}`]; },
  'rgb-led-colour-cycle-ctrl': R => { const r1 = R.duty('PR', 12e-3, 13.2e-3), r2 = R.duty('PR', 37e-3, 38.2e-3), g = R.duty('PG', 12e-3, 13.2e-3); return r1 > 0.8 && r2 < 0.2 && g < 0.35 ? [] : [`R duty ${r1.toFixed(2)} / ${r2.toFixed(2)}, G ${g.toFixed(2)}`]; },
  'led-strip-series-parallel-12v': R => ['I(R0)', 'I(R1)', 'I(R2)'].flatMap(n => { const i = R.v(n, 1e-3) * 1e3; return i > 30 && i < 80 ? [] : [`${n} = ${i.toFixed(1)} mA`]; }),
};
