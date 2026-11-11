// More microcontroller examples in the MCU language (docs/MCU_PERIPHERALS.md): DAC sine from a timer interrupt, servo
// pulses from a pot, a stepper through a dual H-bridge, an NTC thermostat with hysteresis, a debounced short / long
// press, a 74HC595 driving a 7-segment digit over SPI, a UART command parser and an RC-timing touch sensor.
// Same helpers as 46-mcu.mjs: every MCU pin gets a short stub with a net label.

const cat = 'Digital control';

/** Stubs with net labels (or a ground symbol for net 0) on the named pins of a placed multi-pin part. */
function stubs(c, id, nets, len = 2) {
  const ends = {};
  const part = c.byId.get(id);
  const xs = part.pins.map(q => q[0]), ys = part.pins.map(q => q[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (const [pin, net] of Object.entries(nets)) {
    const q = c.pin(id, pin.toLowerCase());
    const d = q[0] === x0 ? [-1, 0] : q[0] === x1 ? [1, 0] : q[1] === y0 ? [0, -1] : [0, 1];
    const e = [q[0] + d[0] * len, q[1] + d[1] * len];
    c.wire(q, e);
    ends[pin] = e;
    if (net === 0) c.gnd(e); else c.label(net, e);
  }
  return ends;
}

/** Two-pin part between two labelled nets, drawn downwards from `a` (net 0 = ground at the bottom end). */
function down(c, id, type, a, top, bottom, p, variant, len = 4) {
  c.two(id, type, a, 'd', len, p, variant);
  const b = [a[0], a[1] + len];
  c.wire([a[0], a[1] - 1], a); c.wire(b, [b[0], b[1] + 1]);
  if (top === 0) c.gnd([a[0], a[1] - 1]); else c.label(top, [a[0], a[1] - 1]);
  if (bottom === 0) c.gnd([b[0], b[1] + 1]); else c.label(bottom, [b[0], b[1] + 1]);
}

/** 3.3 V supply on net 3V3. */
function supply(c, x = 2, y = 2, v = 3.3, net = '3V3', id = 'V1') {
  down(c, id, 'vdc', [x, y], net, 0, { v });
}

/** A generic MCU running `code` at `origin`, VDD on 3V3 and GND on ground; `nets` maps the declared pins to nets. */
function mcu(c, id, origin, code, nets) {
  c.sym(id, 'mcu', origin, 'r', { code: code.join('\n') + '\n' });
  return stubs(c, id, { VDD: '3V3', GND: 0, ...nets });
}

/** Series resistor and LED from net `net` (label at the top) down to ground at column x. */
function ledTo(c, rid, did, x, y, net, color = 'red', r = 330) {
  c.wire([x, y - 1], [x, y]); c.label(net, [x, y - 1]);
  c.two(rid, 'res', [x, y], 'd', 4, { r });
  c.wire([x, y + 4], [x, y + 6]);
  c.two(did, 'led', [x, y + 6], 'd', 4, { color });
  c.wire([x, y + 10], [x, y + 11]); c.gnd([x, y + 11]);
}

/** PWL points of a button press with contact bounce: closed (1) from t1 to t2, `n` bounces of 0.2 ms at each edge. */
function press(t1, t2, n = 3) {
  const pts = [];
  const edge = (t, to) => {
    for (let k = 0; k < n; k++) {
      const a = t + k * 0.4e-3;
      pts.push([a, 1 - to], [a + 1e-5, to], [a + 0.2e-3, to], [a + 0.2e-3 + 1e-5, 1 - to]);
    }
    const a = t + n * 0.4e-3;
    pts.push([a, 1 - to], [a + 1e-5, to]);
  };
  edge(t1, 1); edge(t2, 0);
  return pts;
}

/** Logic analyser decoders saved with the circuit (`logic.decoders`, read by ui/src/logic/saved.ts). */
function decoders(c, list) {
  const build = c.build.bind(c);
  c.build = () => ({ ...build(), logic: { decoders: list } });
}

export default function (def) {
  def({ slug: 'mcu-dac-sine', category: cat, name: 'MCU makes a 500 Hz sine with its DAC',
    description: 'A 20 kHz timer interrupt (every 50 us) steps a two-term recurrence that gives the next sample of a sine, and the 12-bit DAC puts it out: a 500 Hz staircase of 40 steps per period. R1 and C1 (2.2 kHz) smooth the steps into a clean sine on OUT.',
    sim: { dt: 2e-6, speed: 0.01, vRange: 3.3, simulate: { stop: 0.02, maxStep: 5e-6 } } }, c => {
    supply(c);
    const e = mcu(c, 'U1', [16, 10], [
      '# 500 Hz sine: one sample per 50 us timer interrupt, 40 samples a period',
      'pin OUT dac bits 12',
      'k = 1.97537668     # 2 cos(2 pi 500 Hz / 20 kHz)',
      'y1 = 0             # last sample',
      'y2 = -0.15643447   # the one before: sin(-2 pi / 40), so the sine starts at 0',
      '',
      'every 50us',
      '  y = k * y1 - y2  # next sample of sin(2 pi 500 Hz t)',
      '  y2 = y1',
      '  y1 = y',
      '  OUT = 1.65V + 1.5V * y',
      'end',
    ], {});
    // OUT pin -> R1 -> OUT node with C1 to ground; the labels sit on stubs of their own
    const p = c.pin('U1', 'out'), dac = [p[0] + 3, p[1]];
    c.wire(p, [dac[0] + 1, dac[1]]);
    c.wire(dac, [dac[0], dac[1] - 2]); c.label('DAC', [dac[0], dac[1] - 2]);
    c.two('R1', 'res', [dac[0] + 1, dac[1]], 'r', 4, { r: 3300 });
    const q = [dac[0] + 7, dac[1]];
    c.wire([dac[0] + 5, dac[1]], [q[0] + 3, q[1]]); c.label('OUT', [q[0] + 3, q[1]]);
    c.two('C1', 'cap', q, 'd', 4, { c: 22e-9 });
    c.wire([q[0], q[1] + 4], [q[0], q[1] + 5]); c.gnd([q[0], q[1] + 5]);
    c.v('V DAC', dac).v('V OUT', q);
  });

  def({ slug: 'mcu-servo-pot', category: cat, name: 'MCU drives a hobby servo from a pot',
    description: 'U1 reads the pot and makes the servo pulse: 1 ms (0 degrees) to 2 ms (180 degrees), repeated every 20 ms by a 50 Hz PWM. With the wiper at 75 % the pulse is 1.75 ms and the horn turns from 90 to 135 degrees.',
    sim: { dt: 1e-5, speed: 0.5, vRange: 5, simulate: { stop: 0.3, maxStep: 2e-5 } } }, c => {
    supply(c);
    down(c, 'V2', 'vdc', [8, 2], 'V5', 0, { v: 5 });
    c.add('RV1', 'pot', [[2, 20], [6, 20], [4, 18]], { r: 10000, pos: 0.75 });
    stubs(c, 'RV1', { a: 0, b: '3V3', wiper: 'POT' });
    mcu(c, 'U1', [16, 14], [
      '# Servo pulse from a pot: 1 ms to 2 ms, every 20 ms',
      'pin POT analog',
      'pin SERVO pwm 50Hz',
      '',
      'loop',
      '  SERVO = (1ms + 1ms * POT / 3.3V) / 20ms   # pulse width over period',
      '  wait 20ms',
      'end',
    ], { POT: 'POT', SERVO: 'SERVO' });
    c.sym('M1', 'servo', [34, 14], 'r', {});
    stubs(c, 'M1', { sig: 'SERVO', gnd: 0 });
    // R1 is the supply lead (0.1 ohm): its current is the servo's supply current
    const vcc = c.pin('M1', 'vcc');
    c.two('R1', 'res', [vcc[0], vcc[1] - 4], 'd', 4, { r: 0.1 });
    c.wire([vcc[0], vcc[1] - 5], [vcc[0], vcc[1] - 4]); c.label('V5', [vcc[0], vcc[1] - 5]);
    c.v('V POT', [4, 16]).v('V SERVO', [28, 14]).i('I servo', 'R1');
  });

  def({ slug: 'mcu-stepper-driver', category: cat, name: 'MCU steps a stepper motor through a dual H-bridge',
    description: 'U1 runs the full-step sequence (both phases on, four states) on AIN1, AIN2, BIN1 and BIN2, one step every 5 ms. U2, a DRV8833-class dual H-bridge, turns them into plus and minus 12 V across the two windings of M1, a 200-step motor: 200 steps a second is one turn a second, 60 rpm.',
    sim: { dt: 1e-5, speed: 0.2, vRange: 12, simulate: { stop: 0.1, maxStep: 2e-5 } } }, c => {
    supply(c);
    down(c, 'V2', 'vdc', [8, 2], 'V12', 0, { v: 12 });
    mcu(c, 'U1', [16, 15], [
      '# Full steps, both phases on: A+B+, A-B+, A-B-, A+B-',
      'pin AIN1 out',
      'pin AIN2 out',
      'pin BIN1 out',
      'pin BIN2 out',
      's = 0',
      '',
      'every 5ms           # 200 steps a second',
      '  AIN1 = s == 0 or s == 3',
      '  AIN2 = s == 1 or s == 2',
      '  BIN1 = s == 0 or s == 1',
      '  BIN2 = s == 2 or s == 3',
      '  s = (s + 1) % 4',
      'end',
    ], { AIN1: 'AIN1', AIN2: 'AIN2', BIN1: 'BIN1', BIN2: 'BIN2' });
    c.sym('U2', 'hbridge2', [36, 16], 'r', {}, 'in_in');
    stubs(c, 'U2', { ain1: 'AIN1', ain2: 'AIN2', bin1: 'BIN1', bin2: 'BIN2', nsleep: '3V3', vm: 'V12', gnd: 0 });
    c.sym('M1', 'stepper', [52, 16], 'r', { r_phase: 30, l_phase: 0.03, i_rated: 0.4, t_hold: 0.26 }, 'bipolar');
    // RA and RB (0.5 ohm) are the motor leads of the two phases: the current probes sit on them
    for (const [o, m, r] of [['aout1', 'a+', 'RA'], ['aout2', 'a-'], ['bout1', 'b+', 'RB'], ['bout2', 'b-']]) {
      const a = c.pin('U2', o), b = c.pin('M1', m);
      if (!r) { c.wire(a, b); continue; }
      c.two(r, 'res', [a[0] + 1, a[1]], 'r', 4, { r: 0.5 });
      c.wire(a, [a[0] + 1, a[1]]); c.wire([a[0] + 5, a[1]], b);
    }
    c.v('V AIN1', [21, 12]).i('I phase A', 'RA').i('I phase B', 'RB');
  });

  def({ slug: 'mcu-ntc-thermostat', category: cat, name: 'MCU thermostat: NTC sensor, relay and fan with hysteresis',
    description: 'R1 and the 10 kohm NTC TH1 make a voltage that falls as the temperature rises. U1 reads it ten times a second, turns it into degrees with a straight-line table, and switches the relay K1 (and with it the 12 V fan) on above 30 C and off below 27 C. TH1 is at 32 C, so the fan runs.',
    sim: { dt: 1e-5, speed: 0.5, vRange: 12, simulate: { stop: 0.5, maxStep: 1e-4 } } }, c => {
    supply(c);
    down(c, 'V2', 'vdc', [8, 2], 'V12', 0, { v: 12 });
    down(c, 'R1', 'res', [4, 12], '3V3', 'TEMP', { r: 10000 });
    down(c, 'TH1', 'ntc', [4, 20], 'TEMP', 0, { r25: 10000, beta: 3950, t_amb: 32, tau: 1 });
    mcu(c, 'U1', [18, 16], [
      '# Thermostat: fan on above 30 C, off below 27 C',
      '# TH1 is a 10 k NTC (B 3950) under the 10 k R1, so TEMP falls as it warms:',
      '# 2.206 V at 10 C, 1.836 V at 20 C, 1.470 V at 30 C, 1.143 V at 40 C',
      'pin TEMP analog bits 12',
      'pin FAN out',
      'fan = 0',
      '',
      'every 100ms',
      '  v = TEMP',
      '  if v > 1.836V',
      '    t = map(v, 2.206V, 1.836V, 10, 20)',
      '  else if v > 1.470V',
      '    t = map(v, 1.836V, 1.470V, 20, 30)',
      '  else',
      '    t = map(v, 1.470V, 1.143V, 30, 40)',
      '  end',
      '  if t >= 30',
      '    fan = 1',
      '  else if t <= 27',
      '    fan = 0',
      '  end',
      '  FAN = fan',
      '  if time < 0.15',
      '    print "TEMP" v "V, temperature" t "C, fan" fan',
      '  end',
      'end',
    ], { TEMP: 'TEMP', FAN: 'RLY' });
    // relay driver: K1's coil from V12 to M1's drain, D1 across the coil, R2 holds the gate low during reset
    c.sym('K1', 'relay', [44, 14], 'r', { vcoil: 12, rcoil: 400 }, 'spst_no');
    const cp = c.pin('K1', 'coil+'), cm = c.pin('K1', 'coil-'), com = c.pin('K1', 'com'), no = c.pin('K1', 'no');
    c.wire(cp, [cp[0], cp[1] - 2], [cp[0] - 4, cp[1] - 2]);
    c.wire([cp[0], cp[1] - 2], [cp[0], cp[1] - 3]); c.label('V12', [cp[0], cp[1] - 3]);
    c.two('D1', 'diode', [cp[0] - 4, cp[1] + 4], 'u', 4, {}); // anode at the drain side, cathode at V12
    c.wire([cp[0] - 4, cp[1]], [cp[0] - 4, cp[1] - 2]);
    c.wire([cp[0] - 4, cp[1] + 4], [cp[0] - 4, cm[1] + 2], [cm[0], cm[1] + 2], cm);
    c.sym('M1', 'nmos', [cm[0] - 1, cm[1] + 4], 'r', { vto: 1.2, kp: 0.5 });
    const g = c.pin('M1', 'g'), s = c.pin('M1', 's');
    c.wire(s, [s[0], s[1] + 1]); c.gnd([s[0], s[1] + 1]);
    const rl = [g[0] - 6, g[1]];
    c.wire(rl, g); c.label('RLY', rl);
    c.two('R2', 'res', [g[0] - 3, g[1]], 'd', 4, { r: 100000 });
    c.wire([g[0] - 3, g[1] + 4], [g[0] - 3, g[1] + 5]); c.gnd([g[0] - 3, g[1] + 5]);
    // contact: V12 on com, no feeds the fan M2 with D2 across it
    c.wire(com, [com[0] + 2, com[1]]); c.label('V12', [com[0] + 2, com[1]]);
    const f = [no[0] + 6, no[1] - 2];
    c.wire(no, [no[0], f[1]], [f[0] + 4, f[1]]);
    c.two('M2', 'dcmotor', [f[0], f[1] + 1], 'd', 4, { v_rated: 12, rpm_noload: 3000, i_stall: 1, tau_mech: 0.01 }, 'fan');
    c.wire(f, [f[0], f[1] + 1]); c.wire([f[0], f[1] + 5], [f[0], f[1] + 6]); c.gnd([f[0], f[1] + 6]);
    c.two('D2', 'diode', [f[0] + 4, f[1] + 5], 'u', 4, {}); // the fan current's path when the contact opens
    c.wire([f[0] + 4, f[1]], [f[0] + 4, f[1] + 1]); c.wire([f[0] + 4, f[1] + 5], [f[0] + 4, f[1] + 6]); c.gnd([f[0] + 4, f[1] + 6]);
    c.v('V TEMP', [4, 16]).v('V RLY', rl).i('I coil', 'K1', 'coil+').i('I fan', 'M2');
  });

  def({ slug: 'mcu-button-short-long', category: cat, name: 'MCU debounces a button: short press and long press',
    description: 'U1 samples BTN every 1 ms and takes a new level only after 10 equal samples in a row, so contact bounce is ignored. A press shorter than 0.8 s toggles LED1 when it is released, a press held for 0.8 s toggles LED2 at once. V2 and S1 play the finger: a short press at 0.2 s and a long one at 1.0 s, each edge bouncing for about 1 ms.',
    sim: { dt: 1e-5, speed: 0.5, vRange: 3.3, simulate: { stop: 2.5, maxStep: 5e-5 } } }, c => {
    supply(c);
    // V2 drives S1's control input: closed (1 V) while the finger presses, with bounce at each edge
    c.add('V2', 'vpwl', [[8, 17], [8, 21]], { points: [[0, 0], ...press(0.2, 0.35), ...press(1.0, 2.2), [3, 0]], r: 0 });
    c.sym('S1', 'vswitch', [14, 18], 'd', {});
    c.wire([8, 17], [12, 17]);
    c.wire([12, 19], [12, 22], [14, 22], [14, 20]);
    c.wire([8, 21], [8, 22], [12, 22]); c.wire([11, 22], [11, 23]); c.gnd([11, 23]);
    c.wire([14, 16], [14, 14]); c.label('BTN', [14, 14]);
    const sw = { a: [14, 14] };
    mcu(c, 'U1', [24, 14], [
      '# Short press toggles LED1, a press held 0.8 s toggles LED2',
      'pin BTN in pullup',
      'pin LED1 out',
      'pin LED2 out',
      'stable = 1        # debounced level of BTN (1 = released)',
      'count = 0         # equal samples in a row',
      'held = 0          # ms the button has been down',
      '',
      'every 1ms',
      '  if BTN != stable',
      '    count = count + 1',
      '    if count >= 10                # 10 ms without bounce: a new level',
      '      stable = BTN',
      '      count = 0',
      '      if stable == 0',
      '        held = 0                  # pressed',
      '      else if held < 800',
      '        LED1 toggle               # released before 0.8 s: short press',
      '        print "short press," held "ms"',
      '      end',
      '    end',
      '  else',
      '    count = 0                     # bounce: start counting again',
      '  end',
      '  if stable == 0',
      '    held = held + 1',
      '    if held == 800',
      '      LED2 toggle                 # long press: acts while still held',
      '      print "long press"',
      '    end',
      '  end',
      'end',
    ], { BTN: 'BTN', LED1: 'LED1', LED2: 'LED2' });
    ledTo(c, 'R1', 'D1', 36, 6, 'LED1', 'green');
    ledTo(c, 'R2', 'D2', 42, 6, 'LED2', 'red');
    c.v('V BTN', sw.a).i('I LED1', 'D1').i('I LED2', 'D2');
  });

  def({ slug: 'mcu-spi-595-seven-segment', category: cat, name: 'MCU counts on a 7-segment display through a 74HC595',
    description: 'U1 sends one byte over SPI every 100 ms: the segment pattern of the digit 0 to 9. The 74HC595 U2 shifts it in on SCK and copies it to its outputs when CS goes high again, so the display changes in one step. Its serial output QH\' goes back to MISO: what U1 reads is the byte it sent the time before.',
    sim: { dt: 2e-6, speed: 0.1, vRange: 3.3, simulate: { stop: 1.1, maxStep: 1e-4 } } }, c => {
    supply(c);
    mcu(c, 'U1', [14, 16], [
      '# Digit 0 to 9 on a 7-segment display: bit 0 = segment a ... bit 6 = g',
      'bus S spi SCK MOSI MISO CS 100kHz',
      'n = 0',
      '',
      'loop',
      '  if n == 0',
      '    p = 0x3F',
      '  else if n == 1',
      '    p = 0x06',
      '  else if n == 2',
      '    p = 0x5B',
      '  else if n == 3',
      '    p = 0x4F',
      '  else if n == 4',
      '    p = 0x66',
      '  else if n == 5',
      '    p = 0x6D',
      '  else if n == 6',
      '    p = 0x7D',
      '  else if n == 7',
      '    p = 0x07',
      '  else if n == 8',
      '    p = 0x7F',
      '  else',
      '    p = 0x6F',
      '  end',
      '  send S p into r            # r = what came back on MISO',
      '  print "digit" n "sent" p "read back" r',
      '  n = (n + 1) % 10',
      '  wait 100ms',
      'end',
    ], {});
    stubs(c, 'U1', { SCK: 'SCK', MOSI: 'MOSI', CS: 'LATCH' }, 3);
    stubs(c, 'U1', { MISO: 'QH7' });
    c.sym('U2', 'logic', [36, 16], 'r', { family: 'hc' }, '595');
    stubs(c, 'U2', { nsrclr: '3V3', noe: 0, vcc: '3V3', gnd: 0,
      qa: 'QA', qb: 'QB', qc: 'QC', qd: 'QD', qe: 'QE', qf: 'QF', qg: 'QG', qh: 'QH', "qh'": 'QH7' });
    stubs(c, 'U2', { srclk: 'SCK', rclk: 'LATCH', ser: 'MOSI' }, 3);
    down(c, 'R9', 'res', [24, 6], '3V3', 'LATCH', { r: 10000 }); // holds CS high while U1 is in reset
    c.sym('U3', 'seg7', [60, 16], 'r', { color: 'red' }, 'cc');
    const segs = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'], qs = ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'];
    segs.forEach((s, k) => {
      const p = c.pin('U3', s);
      c.two('R' + (k + 1), 'res', [p[0] - 6, p[1]], 'r', 4, { r: 330 });
      c.wire([p[0] - 2, p[1]], p);
      c.wire([p[0] - 8, p[1]], [p[0] - 6, p[1]]); c.label(qs[k], [p[0] - 8, p[1]]);
    });
    stubs(c, 'U3', { com: 0 });
    c.v('V QA', [49, 9]).i('I seg a', 'R1');
    c.probes.push({ label: 'V MISO', kind: 'v', at: [8, 16], logic: true, thr: 1.65 });
    decoders(c, [{ kind: 'spi', ch: { clk: 'U1.SCK', mosi: 'U1.MOSI', miso: 'V MISO', cs: 'U1.CS' } }]);
  });

  def({ slug: 'mcu-uart-command-pwm', category: cat, name: 'MCU UART command parser sets a PWM',
    description: 'U1 sends text commands at 9600 baud, D10, D50 and D90 each followed by a newline, one every 50 ms. U2 reads them a byte at a time: D starts a command, the digits build the number, the newline sets the duty of its 1 kHz LED PWM to that many percent. Anything else is ignored.',
    sim: { dt: 2e-6, speed: 0.05, vRange: 3.3, simulate: { stop: 0.2, maxStep: 1e-5 } } }, c => {
    supply(c);
    const u1 = mcu(c, 'U1', [16, 14], [
      '# Sender: a text command every 50 ms',
      'bus U uart TX RX 9600',
      'k = 0',
      '',
      'loop',
      '  if k == 0',
      '    send U "D10" 10      # 10 = newline',
      '  else if k == 1',
      '    send U "D50" 10',
      '  else',
      '    send U "D90" 10',
      '  end',
      '  k = (k + 1) % 3',
      '  wait 50ms',
      'end',
    ], { TX: 'U1TX', RX: 'U2TX' });
    mcu(c, 'U2', [40, 14], [
      '# Parser: D, then digits, then a newline',
      'bus U uart TX RX 9600',
      'pin LED pwm 1kHz',
      'n = 0',
      'ok = 0',
      '',
      'when U gets',
      '  c = U.byte',
      '  if c == 68                     # D: a new command',
      '    n = 0',
      '    ok = 1',
      '  else if c >= 48 and c <= 57   # a digit 0 to 9',
      '    n = n * 10 + c - 48',
      '  else if c == 10 and ok == 1   # newline: carry it out',
      '    LED = clamp(n, 0, 100) / 100',
      '    print "duty" n "%"',
      '    ok = 0',
      '  else',
      '    ok = 0                       # not a command: wait for the next D',
      '  end',
      'end',
    ], { TX: 'U2TX', RX: 'U1TX', LED: 'LED' });
    ledTo(c, 'R1', 'D1', 50, 8, 'LED', 'red');
    c.v('V TX', u1.TX).v('V LED', [50, 7]).i('I LED', 'D1');
    decoders(c, [{ kind: 'uart', ch: { line: 'U1.TX' }, uart: { baud: 9600, bits: 8, parity: 'none', stop: 1, invert: false, msbFirst: false } }]);
  });

  def({ slug: 'mcu-touch-rc-timing', category: cat, name: 'MCU touch sensor by RC timing',
    description: 'Every 1 ms U1 empties the pad, then charges it through R1 (1 Mohm) and times how long PAD takes to read high. The bare pad (C1, 10 pF) takes 12 us, a finger (C2, 20 pF more) makes it 36 us, so above 24 us the LED goes on. V2 and S1 play the finger: on for 5 ms of every 10 ms.',
    sim: { dt: 1e-7, speed: 0.002, vRange: 3.3, simulate: { stop: 0.025, maxStep: 1e-6 } } }, c => {
    supply(c);
    mcu(c, 'U1', [30, 14], [
      '# Touch: charge time of the pad through R1, one measurement per ms',
      'pin PAD in',
      'pin CHG out',
      'pin LED out',
      't0 = 0',
      'dt = 0',
      'touched = 0',
      '',
      'every 1ms',
      '  CHG off            # empty the pad through R1',
      '  wait 200us',
      '  t0 = time',
      '  CHG on             # start charging it',
      'end',
      '',
      'when PAD rises       # PAD crossed the input threshold, 0.7 VDD',
      '  dt = time - t0',
      '  if dt > 24us and touched == 0',
      '    touched = 1',
      '    print "touched, charge time" round(dt * 1e7) / 10 "us"',
      '  else if dt < 24us and touched == 1',
      '    touched = 0',
      '    print "released, charge time" round(dt * 1e7) / 10 "us"',
      '  end',
      '  LED = touched',
      'end',
    ], { PAD: 'PAD', CHG: 'CHG', LED: 'LED' });
    // CHG -> R1 -> pad (C1); S1 adds the finger C2 while V2 is high
    c.wire([2, 10], [4, 10]); c.label('CHG', [2, 10]);
    c.two('R1', 'res', [4, 10], 'r', 4, { r: 1e6 });
    c.wire([8, 10], [16, 10]); c.label('PAD', [16, 10]);
    c.two('C1', 'cap', [10, 10], 'd', 4, { c: 10e-12 });
    c.wire([10, 14], [10, 15]); c.gnd([10, 15]);
    c.sym('S1', 'vswitch', [13, 13], 'md', {});
    c.wire([13, 10], [13, 11]);
    c.two('C2', 'cap', [13, 15], 'd', 4, { c: 20e-12 });
    c.wire([13, 19], [13, 20]); c.gnd([13, 20]);
    c.two('V2', 'vpulse', [19, 12], 'd', 4, { v1: 0, v2: 1, delay: 2.5e-3, rise: 1e-6, fall: 1e-6, width: 5e-3, period: 10e-3 });
    c.wire([15, 12], [19, 12]);
    c.wire([15, 14], [15, 17], [19, 17], [19, 16]); c.wire([17, 17], [17, 18]); c.gnd([17, 18]);
    ledTo(c, 'R2', 'D1', 42, 6, 'LED', 'red');
    c.v('V PAD', [10, 10]).v('V CHG', [2, 10]).i('I LED', 'D1');
  });
}
