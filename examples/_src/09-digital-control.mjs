import { vert, horz } from './_h.mjs';
import { D1N5819, IRLZ44N, OPA } from './_models.mjs';

const SK = { ...D1N5819, is: 3e-5, rs: 0.03, bv: 60 };

/** ctrl block with N inputs and M outputs, origin = ain0. Stubs of length 2 to the left (inputs) and right (outputs)
 *  carry net labels so the controller can sit anywhere without long wires. */
function controller(c, id, origin, ins, outs, p) {
  const part = c.sym(id, 'ctrl', origin, 'r', { inputs: ins.length, outputs: outs.length, ...p });
  ins.forEach((name, i) => { const q = c.pin(id, 'ain' + i); c.wire(q, [q[0] - 2, q[1]]); c.label(name, [q[0] - 2, q[1]]); });
  outs.forEach((name, j) => { const q = c.pin(id, 'out' + j); c.wire(q, [q[0] + 2, q[1]]); c.label(name, [q[0] + 2, q[1]]); });
  const g = c.pin(id, 'gnd');
  c.gnd(g);
  return part;
}

/** A generic MCU (pins named by its program) at `origin`. VDD is tied to net `vnet`, GND to ground, and a source `vid` of `vdd` volts
 *  from `vnet` to ground is drawn at `supplyAt`. Every other pin gets a stub of length 2 with a net label from `nets` ({ PIN: 'NET' }). */
function mcuPart(c, id, origin, code, nets, vdd, vid, supplyAt, vnet = 'VCC') {
  c.sym(id, 'mcu', origin, 'r', { code: code.join('\n') + '\n' });
  const part = c.byId.get(id);
  const xs = part.pins.map(q => q[0]), ys = part.pins.map(q => q[1]);
  const [x0, x1, y0] = [Math.min(...xs), Math.max(...xs), Math.min(...ys)];
  const ends = {};
  for (const [pin, net] of Object.entries({ VDD: vnet, GND: 0, ...nets })) {
    const q = c.pin(id, pin.toLowerCase());
    const d = q[0] === x0 ? [-1, 0] : q[0] === x1 ? [1, 0] : q[1] === y0 ? [0, -1] : [0, 1];
    const e = [q[0] + d[0] * 2, q[1] + d[1] * 2];
    c.wire(q, e);
    ends[pin] = e;
    if (net === 0) c.gnd(e); else c.label(net, e);
  }
  const [sx, sy] = supplyAt;
  c.add(vid, 'vdc', [[sx, sy], [sx, sy + 4]], { v: vdd });
  c.wire([sx, sy - 1], [sx, sy]); c.label(vnet, [sx, sy - 1]);
  c.wire([sx, sy + 4], [sx, sy + 5]); c.gnd([sx, sy + 5]);
  return ends;
}

/** Floating gate driver for a high-side N-MOSFET: vcvs E (gain) with + on the gate (x, y-2) and − on the source node.
 *  Uses the same geometry as highSide(): gate on top (orientation md), drain (x-2, y), source (x+2, y). Control input label `pwm`. */
function highSideDriven(c, mid, eid, x, y, pwm, gain = 3) {
  c.sym(mid, 'nmos', [x, y - 1], 'md', IRLZ44N, 'power'); // g (x, y-3), d (x-2, y), s (x+2, y)
  c.sym(eid, 'vcvs', [x, y - 5], 'mx', { gain }); // + (x, y-3), − (x, y-7), c+ (x-2, y-4), c− (x-2, y-6)
  c.wire([x, y - 7], [x + 3, y - 7], [x + 3, y]);
  c.wire([x - 2, y - 4], [x - 4, y - 4]); c.label(pwm, [x - 4, y - 4]);
  c.wire([x - 2, y - 6], [x - 5, y - 6]); c.gnd([x - 5, y - 6]);
}

export default function (def) {
  const cat = 'Digital control';

  def({ slug: 'digital-pi-buck', category: cat, name: 'Digital PI voltage loop for a buck converter',
    description: 'U1 is a microcontroller whose pins are named in its code. It samples VOUT on VOUT_SENSE through the 30 k / 10 k divider at 20 kHz, runs a PI controller and sets the duty of GATE, a 100 kHz PWM. E1 is an isolated gate driver (×3). Watch VOUT settle: the 20 kHz samples fall in the valley of its 64 mV ripple, so the valley is held at 5.00 V and the mean is 5.03 V. Change RL and see the integrator retune the duty. Open the Code tab and point at VOUT_SENSE to see its value.',
    sim: { dt: 5e-8, speed: 2e-4, vRange: 12, simulate: { stop: 0.02, maxStep: 5e-8 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 4, 16, { v: 12 });
    c.wire([2, 4], [12, 4]);
    highSideDriven(c, 'M1', 'E1', 14, 4, 'PWM');
    c.wire([16, 4], [20, 4]);
    vert(c, 'D1', 'diode', 20, 4, 16, SK, { variant: 'schottky', flip: true });
    horz(c, 'L1', 'ind', 4, 20, 28, { l: 47e-6, dcr: 0.03 });
    c.wire([28, 4], [36, 4]);
    vert(c, 'C1', 'cap', 28, 4, 16, { c: 100e-6, esr: 0.1 });
    c.add('RA', 'res', [[32, 4], [32, 10]], { r: 30000 });
    c.add('RB', 'res', [[32, 10], [32, 16]], { r: 10000 });
    c.label('FB', [32, 10]);
    vert(c, 'RL', 'res', 36, 4, 16, { r: 5 });
    c.wire([2, 16], [36, 16]);
    c.gnd([8, 16]);
    const u1 = mcuPart(c, 'U1', [14, 28], [
      '// Digital PI voltage loop: 12 V -> 5 V buck.',
      '// VOUT goes through the divider RA 30 k, RB 10 k into VOUT_SENSE, so the pin sees VOUT / 4.',
      '// GATE is the PWM to the isolated gate driver E1.',
      'const DIVIDER = 4.0                      // (RA + RB) / RB, named here instead of a magic number in the loop',
      'pin VOUT_SENSE = PA0 analog 12bit        // the name in the code, the chip pin it is wired to',
      'pin GATE       = PA8 pwm 100kHz',
      '',
      'let target = 5.0        // output set point, volts',
      'let kp = 0.005          // proportional gain, duty per volt of error',
      'let ki = 150.0          // integral gain, duty per volt-second',
      'let integ = 0.35        // start below the expected duty (5/12) for a soft start',
      '',
      'every(50us) {           // the 20 kHz sample, dt is this period in seconds',
      '  let vout = volts(VOUT_SENSE) * DIVIDER                    // undo the divider',
      '  let err = target - vout',
      '  integ = constrain(integ + ki * err * dt, 0, 0.9)          // integrator with anti-windup clamp',
      '  duty(GATE, constrain(integ + kp * err, 0, 0.9))           // never 100 %: keeps the driver model honest',
      '}',
      '',
      'every(1ms) { Serial.println("t", time, "duty", duty(GATE), "Vout", vout) }   // every 1 ms to the Console',
    ], { VOUT_SENSE: 'FB', GATE: 'PWM' }, 3.3, 'V3', [26, 28], 'VCC');
    c.label('SW', [18, 4]).label('VOUT', [36, 4]);
    c.v('V out', [36, 4]).v('V SW', [18, 4]).v('PWM', u1.GATE).i('I L1', 'L1');
  });

  def({ slug: 'adc-led-dimmer', category: cat, name: 'ADC-feedback LED current dimmer',
    description: 'U1 measures the LED current on RS (10 Ω) and integrates the error into a DAC voltage on M1’s gate, so the current tracks a 2-second dimming ramp from 0 to 20 mA and back. The three LEDs fade together. The MOSFET absorbs the spare voltage.',
    sim: { dt: 1e-5, speed: 0.5, vRange: 12, simulate: { stop: 4, maxStep: 1e-4 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 22, { v: 12 });
    c.wire([2, 2], [14, 2]);
    c.add('D1', 'led', [[14, 2], [14, 5]], { color: 'red' });
    c.add('D2', 'led', [[14, 5], [14, 8]], { color: 'red' });
    c.add('D3', 'led', [[14, 8], [14, 11]], { color: 'red' });
    c.wire([14, 11], [14, 12]);
    c.sym('M1', 'nmos', [13, 14], 'r', IRLZ44N, 'power'); // d (14,12), g (11,14), s (14,16)
    c.add('RS', 'res', [[14, 16], [14, 22]], { r: 10 });
    c.wire([14, 16], [18, 16]); c.label('ISENSE', [18, 16]);
    horz(c, 'RG', 'res', 14, 5, 11, { r: 100 });
    c.label('GATE', [5, 14]);
    c.wire([2, 22], [14, 22]);
    c.gnd([8, 22]);
    controller(c, 'U1', [28, 6], ['ISENSE'], ['GATE'], { fs: 10000, bits: 12, vref: 3.3, vhi: 3.3, code: [
      '// LED current regulator with a slow dimming ramp.',
      '// ain[0] = V(RS) = I_LED * 10 ohm. out0 = DAC voltage to the MOSFET gate (through RG).',
      'fn init(s) {',
      '    s.vg = 1.0;               // gate voltage, volts (starts below threshold)',
      '    s.k = 2.0;                // integral gain: volts of gate per amp of error per sample',
      '    s.n = 0;',
      '}',
      'fn step(s, t, ain) {',
      '    // target: triangle 0 -> 20 mA -> 0 over 2 s',
      '    let phase = (t % 2.0) / 2.0;',
      '    let target = if phase < 0.5 { phase * 2.0 * 0.020 } else { (1.0 - phase) * 2.0 * 0.020 };',
      '    let i_led = ain[0] / 10.0;                               // R_SENSE = 10 ohm',
      '    s.vg = clamp(s.vg + s.k * (target - i_led), 0.0, 3.3);   // integrate the current error',
      '    dac(0, s.vg);',
      '    s.n += 1;',
      '    if s.n >= 1000 { s.n = 0; log("target " + target + " A  I_LED " + i_led + " A  gate " + s.vg + " V"); }   // every 0.1 s',
      '}',
    ].join('\n') });
    c.v('V gate', [11, 14]).v('V sense', [14, 16]).i('I LED', 'D1');
  });

  def({ slug: 'mppt-boost', category: cat, name: 'Perturb-and-observe MPPT boost into a 24 V battery',
    description: 'The "solar panel" is 20 V behind 10 Ω, so it delivers most power (10 W) at 10 V. U1 is a microcontroller whose pins are named in its code. It measures panel voltage (VSENSE, through the 90 k / 10 k divider) and current (ISENSE), nudges the boost duty on GATE every millisecond and reverses when the power drops. Watch V panel walk from 15 V down to about 10 V and the power settle near 10 W.',
    sim: { dt: 5e-8, speed: 2e-3, vRange: 26, simulate: { stop: 0.1, maxStep: 1e-7 } } }, c => {
    vert(c, 'VPV', 'vdc', 2, 2, 10, { v: 20 });
    horz(c, 'RPV', 'res', 2, 2, 8, { r: 10 });
    c.wire([8, 2], [12, 2]);
    vert(c, 'CIN', 'cap', 10, 2, 14, { c: 100e-6 });
    horz(c, 'L1', 'ind', 2, 12, 18, { l: 47e-6, dcr: 0.03 });
    c.wire([18, 2], [18, 4]);
    c.sym('M1', 'nmos', [17, 6], 'r', IRLZ44N, 'power'); // d (18,4), g (15,6), s (18,8)
    c.wire([18, 8], [18, 14]);
    c.wire([15, 6], [13, 6]); c.label('PWM', [13, 6]);
    horz(c, 'D1', 'diode', 2, 18, 24, SK, { variant: 'schottky' });
    c.wire([24, 2], [30, 2]);
    vert(c, 'COUT', 'cap', 26, 2, 14, { c: 47e-6 });
    c.add('VB', 'vdc', [[30, 6], [30, 10]], { v: 24 });
    c.add('RBAT', 'res', [[30, 2], [30, 6]], { r: 0.1 }); // battery: 24 V behind 0.1 ohm
    c.wire([30, 10], [30, 14]);
    // panel return through the current shunt
    c.add('RS', 'res', [[2, 10], [2, 14]], { r: 0.05 });
    c.wire([2, 10], [4, 10]); c.label('PVN', [4, 10]);
    c.wire([2, 14], [30, 14]);
    c.gnd([20, 14]);
    // sense: divider for voltage, vcvs as a current-sense amplifier: 20 × (0 − V(PVN)) = 20 × I·RS
    c.add('RA', 'res', [[36, 2], [36, 6]], { r: 90000 });
    c.add('RB', 'res', [[36, 6], [36, 10]], { r: 10000 });
    c.wire([36, 2], [34, 2]); c.label('PV', [34, 2]);
    c.wire([36, 10], [36, 12]); c.gnd([36, 12]);
    c.wire([36, 6], [38, 6]); c.label('VSENSE', [38, 6]);
    c.sym('E1', 'vcvs', [46, 16], 'r', { gain: 20 }); // + (46,14), − (46,18), c+ (44,15), c− (44,17)
    c.wire([44, 15], [42, 15]); c.gnd([42, 15]);
    c.wire([44, 17], [42, 17], [42, 19]); c.label('PVN', [42, 19]);
    c.wire([46, 18], [46, 20]); c.gnd([46, 20]);
    c.wire([46, 14], [48, 14]); c.label('ISENSE', [48, 14]);
    c.label('PV', [10, 2]);
    mcuPart(c, 'U1', [56, 26], [
      '// Perturb-and-observe maximum power point tracking.',
      '// VSENSE = V_PV / 10 (RA 90 k, RB 10 k). ISENSE = 20 * I_PV * 0.05 ohm (the E1 sense amplifier).',
      '// GATE is the PWM to the boost switch M1. Boost: V_PV = V_BAT * (1 - duty), so more duty = lower panel voltage.',
      'const V_DIVIDER = 10.0',
      'const I_PER_VOLT = 1.0 / (20.0 * 0.05)  // amps per volt at ISENSE',
      'pin VSENSE = PA0 analog 12bit',
      'pin ISENSE = PA1 analog 12bit',
      'pin GATE   = PA8 pwm 100kHz',
      '',
      'let d = 0.30             // duty: start with the panel near open circuit',
      'let p_last = 0',
      'let dir = 1              // +1 = increase duty',
      'let n = 0',
      '',
      'setup { duty(GATE, d) }',
      '',
      'every(1ms) {             // perturb every 1 ms so the converter settles first',
      '  let v = volts(VSENSE) * V_DIVIDER',
      '  let i = volts(ISENSE) * I_PER_VOLT',
      '  let p = v * i',
      '  if (p < p_last) { dir = -dir }            // power fell: go the other way',
      '  p_last = p',
      '  d = constrain(d + 0.01 * dir, 0.05, 0.90)',
      '  duty(GATE, d)',
      '  n++',
      '  if (n >= 10) { n = 0; Serial.println("P_PV", p, "W  V_PV", v, "V  duty", d) }   // every 10 ms',
      '}',
    ], { VSENSE: 'VSENSE', ISENSE: 'ISENSE', GATE: 'PWM' }, 5, 'V5', [66, 26], 'VCC');
    c.v('V panel', [10, 2]).v('I panel (sense)', [48, 14]).i('I battery', 'VB').i('I L1', 'L1');
  });

  def({ slug: 'pwm-motor-speed-loop', category: cat, name: 'PWM motor speed loop (PI)',
    description: 'The DC motor is RA + LA + back-EMF E1. Its mechanics are an RC: E2 turns the current (via RS) into torque/B, RM-CM give the inertia time constant J/B = 0.1 s, and the SPEED node reads ω/100 (the 100 k divider leg makes TACH = SPEED / 4). U1 is a microcontroller whose pins are named in its code. It runs a PI loop on TACH and drives GATE, a 5 kHz PWM, and steps the speed target between 400 and 800 rad/s every second.',
    sim: { dt: 1e-5, speed: 0.2, vRange: 12, simulate: { stop: 3, maxStep: 1e-5 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 2, 22, { v: 12 });
    c.wire([2, 2], [16, 2]);
    // motor: RA, LA, E1 in series from +12 V down to the switch
    c.add('RA', 'res', [[16, 2], [16, 5]], { r: 1 });
    c.add('LA', 'ind', [[16, 5], [16, 8]], { l: 1e-3 });
    c.sym('E1', 'vcvs', [16, 10], 'r', { gain: 1 }); // + (16,8), − (16,12), c+ (14,9), c− (14,11)
    c.wire([14, 9], [12, 9]); c.label('SPEED', [12, 9]);
    c.wire([14, 11], [12, 11]); c.gnd([12, 11]);
    c.wire([16, 12], [16, 13], [16, 14]);
    // RC snubber across the switch: damps LA ringing with the MOSFET capacitances in discontinuous conduction
    c.wire([16, 13], [10, 13]);
    vert(c, 'RSN', 'res', 10, 13, 17, { r: 10 });
    vert(c, 'CSN', 'cap', 10, 17, 22, { c: 100e-9 });
    c.add('DF', 'diode', [[16, 14], [20, 14]], SK, 'schottky');
    c.wire([20, 14], [20, 2]);
    c.wire([16, 2], [20, 2]);
    c.sym('M1', 'nmos', [15, 16], 'r', IRLZ44N, 'power'); // d (16,14), g (13,16), s (16,18)
    c.wire([13, 16], [11, 16]); c.label('PWM', [11, 16]);
    c.add('RS', 'res', [[16, 18], [16, 22]], { r: 0.1 });
    c.wire([16, 18], [18, 18]); c.label('IM', [18, 18]);
    c.wire([2, 22], [16, 22]);
    c.gnd([8, 22]);
    // mechanics: E2 = (Kt/B) * I = 50 V/A * I in scaled units (SPEED volts = rad/s / 100)
    c.sym('E2', 'vcvs', [30, 6], 'r', { gain: 500 }); // + (30,4), − (30,8), c+ (28,5), c− (28,7)
    c.wire([28, 5], [26, 5]); c.label('IM', [26, 5]);
    c.wire([28, 7], [26, 7], [26, 9]); c.gnd([26, 9]);
    c.wire([30, 8], [30, 10]); c.gnd([30, 10]);
    c.wire([30, 4], [32, 4]);
    horz(c, 'RM', 'res', 4, 32, 38, { r: 10000 });
    c.wire([38, 4], [42, 4]);
    vert(c, 'CM', 'cap', 38, 4, 10, { c: 10e-6 });
    c.gnd([38, 10]);
    c.label('SPEED', [42, 4]);
    c.add('RT', 'res', [[42, 4], [42, 8]], { r: 300000 });
    c.add('RB', 'res', [[42, 8], [42, 12]], { r: 100000 });
    c.gnd([42, 12]);
    c.wire([42, 8], [44, 8]); c.label('TACH', [44, 8]);
    const u1 = mcuPart(c, 'U1', [34, 22], [
      '// PI speed loop. TACH = SPEED / 4 (RT 300 k, RB 100 k). SPEED volts = rad/s / 100.',
      '// GATE is a 5 kHz PWM to the low-side switch M1.',
      'const DIVIDER = 4.0',
      'pin TACH = PA0 analog 12bit',
      'pin GATE = PA8 pwm 5kHz',
      '',
      'let kp = 0.05           // duty per (rad/s / 100) of error',
      'let ki = 0.8            // duty per (rad/s / 100) per second',
      'let integ = 0.0',
      'let n = 0',
      '',
      'every(1ms) {            // the 1 kHz control loop',
      '  let target = 4.0                                   // 400 rad/s',
      '  if (time % 2.0 >= 1.0) { target = 8.0 }            // 800 rad/s in the second half of every 2 s',
      '  let speed = volts(TACH) * DIVIDER',
      '  let err = target - speed',
      '  integ = constrain(integ + ki * err * dt, 0, 1.0)',
      '  let d = constrain(integ + kp * err, 0, 0.98)',
      '  duty(GATE, d)',
      '  n++',
      '  if (n >= 100) { n = 0; Serial.println("target", target * 100, "rad/s  speed", speed * 100, "rad/s  duty", d) }   // every 0.1 s',
      '}',
    ], { TACH: 'TACH', GATE: 'PWM' }, 5, 'V5', [44, 22], 'VCC');
    c.v('Speed (rad/s ÷ 100)', [42, 4]).i('I motor', 'RA').v('PWM', u1.GATE);
  });

  def({ slug: 'sigma-delta-modulator', category: cat, name: 'First-order sigma-delta modulator',
    description: 'U1 accumulates the difference between the input and its own 1-bit output and outputs 1 whenever the sum is positive. The bit density follows the input sine. R1-C1 (and R2-C2) average the bit stream back into an analog copy.',
    sim: { dt: 2e-7, speed: 5e-3, vRange: 3.3, simulate: { stop: 0.02, maxStep: 5e-7 } } }, c => {
    vert(c, 'V1', 'vsin', 2, 4, 12, { amp: 1.2, freq: 200, offset: 1.65 });
    c.wire([2, 4], [4, 4]); c.label('AIN', [4, 4]);
    c.wire([2, 12], [6, 12]); c.gnd([6, 12]);
    controller(c, 'U1', [16, 4], ['AIN'], ['BITS'], { fs: 200000, bits: 12, vref: 3.3, vhi: 3.3, code: [
      '// First-order sigma-delta modulator at 200 kHz.',
      '// ain[0] = analog input 0..3.3 V. out0 = 1-bit stream (3.3 V = 1).',
      'fn init(s) {',
      '    s.integ = 0.0;',
      '    s.bit = false;',
      '    s.n = 0;',
      '    s.ones = 0.0;',
      '}',
      'fn step(s, t, ain) {',
      '    let fb = if s.bit { 3.3 } else { 0.0 };   // 1-bit DAC in the feedback path',
      '    s.integ += ain[0] - fb;                    // sigma of the delta',
      '    s.bit = s.integ > 0.0;                     // 1-bit quantizer',
      '    dout(0, s.bit);',
      '    if s.bit { s.ones += 1.0; }',
      '    s.n += 1;',
      '    if s.n >= 400 { log("bit density " + s.ones / 400.0 + "  (input " + ain[0] + " V)"); s.n = 0; s.ones = 0.0; }   // every 2 ms',
      '}',
    ].join('\n') });
    c.wire([22, 4], [24, 4]);
    horz(c, 'R1', 'res', 4, 24, 30, { r: 1000 });
    vert(c, 'C1', 'cap', 30, 4, 10, { c: 470e-9 });
    horz(c, 'R2', 'res', 4, 30, 36, { r: 1000 });
    vert(c, 'C2', 'cap', 36, 4, 10, { c: 470e-9 });
    c.wire([30, 10], [36, 10]);
    c.gnd([33, 10]);
    c.label('AOUT', [36, 4]);
    c.v('V in', [2, 4]).v('Bit stream', [22, 4]).v('V out (filtered)', [36, 4]);
  });

  def({ slug: 'analog-pwm-loop', category: cat, name: 'Analog voltage-mode buck: op-amp error amp + PWM modulator',
    description: 'The classic analog loop: U1 integrates the difference between 1.25 V and the divided output (CF sets a 200 Hz crossover). U2 compares that control voltage with a 0 to 3 V sawtooth to make the 100 kHz PWM. E1 drives the high-side switch. VOUT regulates at 5 V.',
    sim: { dt: 5e-8, speed: 2e-4, vRange: 12, simulate: { stop: 0.02, maxStep: 5e-8 } } }, c => {
    vert(c, 'V1', 'vdc', 2, 4, 16, { v: 12 });
    c.wire([2, 4], [12, 4]);
    highSideDriven(c, 'M1', 'E1', 14, 4, 'PWM');
    c.wire([16, 4], [20, 4]);
    vert(c, 'D1', 'diode', 20, 4, 16, SK, { variant: 'schottky', flip: true });
    horz(c, 'L1', 'ind', 4, 20, 28, { l: 47e-6, dcr: 0.03 });
    c.wire([28, 4], [36, 4]);
    vert(c, 'C1', 'cap', 28, 4, 16, { c: 100e-6, esr: 0.1 });
    c.add('RA', 'res', [[32, 4], [32, 10]], { r: 30000 });
    c.add('RB', 'res', [[32, 10], [32, 16]], { r: 10000 });
    c.label('FB', [32, 10]);
    vert(c, 'RL', 'res', 36, 4, 16, { r: 5 });
    c.wire([2, 16], [36, 16]);
    c.gnd([8, 16]);
    // error amplifier (integrator) on a 5 V supply
    c.sym('U1', 'opamp', [13, 23], 'r', OPA, '5pin'); // in- (10,22), in+ (10,24), out (16,23), v+ (13,21), v- (13,25)
    horz(c, 'RI', 'res', 22, 2, 8, { r: 7500 });
    c.label('FB', [2, 22]);
    c.wire([8, 22], [10, 22]);
    c.wire([8, 22], [8, 19]);
    horz(c, 'CF', 'cap', 19, 8, 16, { c: 100e-9 });
    c.wire([16, 19], [16, 23]);
    c.wire([16, 23], [18, 23]);
    c.add('VR', 'vref', [[6, 24], [6, 28]], { v: 1.25, rout: 0.1 });
    c.wire([6, 24], [10, 24]);
    c.wire([13, 25], [13, 28]);
    c.wire([6, 28], [13, 28]);
    c.gnd([9, 28]);
    c.wire([13, 21], [13, 20]); c.label('V5', [13, 20]);
    c.add('V5', 'vdc', [[40, 20], [40, 24]], { v: 5 });
    c.label('V5', [40, 20]);
    c.wire([40, 24], [40, 26]); c.gnd([40, 26]);
    // PWM modulator
    c.sym('U2', 'pwmgen', [22, 23], 'r', { freq: 100000, vramp_lo: 0, vramp_hi: 3, vhi: 3.3, rout: 10 }); // ctrl (18,23) out (26,23) gnd (22,26)
    c.gnd([22, 26]);
    c.wire([26, 23], [28, 23]); c.label('PWM', [28, 23]);
    c.label('VCTRL', [18, 23]);
    c.label('VOUT', [36, 4]);
    c.v('V out', [36, 4]).v('V ctrl', [18, 23]).v('PWM', [28, 23]).i('I L1', 'L1');
  });
}
