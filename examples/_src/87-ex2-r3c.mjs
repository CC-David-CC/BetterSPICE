import { h2 } from './_ex2.mjs';

// EX2 round 3, batch C: encoder, servo and other microcontroller driven examples, hand-placed.
const lines = (...l) => l.join('\n') + '\n';
const sim = (stop, speed, dt = 5e-5, vRange = 3.3, maxStep = dt * 2) => ({ dt, speed, vRange, simulate: { stop, maxStep } });

export default function (def) {
  def({ slug: 'mcu-rotary-encoder-tachometer-with-meter-output', category: 'Digital control', name: 'Microcontroller tachometer: speed and direction from a quadrature encoder',
    description: 'A 20 pulse per revolution quadrature encoder turns at 120 rpm. The microcontroller times each rising edge of channel A, turns the period into rpm, reads channel B at that moment to tell the direction and drives a PWM output that an RC filter turns into a meter voltage, 3.3 V at 200 rpm. Two lamps show forward and reverse.',
    tags: ['encoder', 'tachometer', 'mcu', 'quadrature', 'pwm'],
    sim: sim(0.5, 0.05) }, c => {
    const H = h2(c);
    H.rail('V3', 4, 30, 3.3, 'VCC');
    c.sym('E1', 'encoder', [6, 12], 'l', { ppr: 20, rpm: 120 }, '3pin');
    H.w('E1.c', [11, 12]); H.gnd([11, 12]);
    c.two('RB', 'res', [14, 5], 'd', 4, { r: 10000 }); H.lab('VCC', 'RB.0'); H.w('RB.1', [14, 10], 'E1.b');
    c.two('RA', 'res', [14, 14], 'd', 4, { r: 10000 }); H.lab('VCC', 'RA.1'); H.w('E1.a', [9, 14], 'RA.0');
    c.sym('U1', 'mcu', [34, 14], 'r', { code: lines(
      '# rpm = 60 / (period * 20 pulses): time between rising edges of A, B tells the direction',
      'pin B in', 'pin A in', 'pin LEDF out', 'pin METER pwm 1kHz', 'pin LEDR out', 'last = 0',
      'when A rises', '  period = time - last', '  last = time', '  if period > 0.002', '    rpm = 60 / (period * 20)',
      '    METER = clamp(rpm / 200, 0, 1)', '    if B is low', '      LEDF on', '      LEDR off', '    else', '      LEDR on', '      LEDF off', '    end',
      '    print "rpm" round(rpm)', '  end', 'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    H.w([14, 10], [22, 10], [22, 13], 'U1.b'); H.w([14, 14], [18, 14], [18, 15], 'U1.a');
    c.two('RM', 'res', [40, 14], 'r', 4, { r: 10000 }); c.two('CM', 'cap', [46, 14], 'd', 4, { c: 1e-6 });
    H.w('U1.meter', 'RM.0'); H.w('RM.1', 'CM.0'); H.gnd('CM.1');
    H.lamp('D1', 'U1.ledf', 'green', -4); H.lamp('D2', 'U1.ledr', 'red', 4);
    H.tp('A', [16, 14]); H.tp('B', [16, 10]); H.tp('METER', [46, 14]); H.pr('LEDF', 'U1.ledf'); H.pr('LEDR', 'U1.ledr');
  });

  def({ slug: 'mcu-encoder-knob-positions-servo-with-end-stop-lamp', category: 'Digital control', name: 'Rotary encoder knob that positions a hobby servo, with an end-stop lamp',
    description: 'Every detent of an encoder moves a servo by 9 degrees, 20 detents covering the 180 degree travel. The microcontroller counts the detents from the two quadrature channels, limits the count to 0 to 20 and sets the PWM duty so the pulse is 1.0 ms at 0 degrees and 2.0 ms at 180 degrees. The push switch of the knob centres the servo. A lamp lights at either end stop. The encoder is turned continuously at 90 rpm.',
    tags: ['encoder', 'servo', 'mcu', 'pwm', 'push switch'],
    sim: sim(1.0, 0.1, 2e-5, 5, 5e-5) }, c => {
    const H = h2(c);
    H.rail('V3', 4, 30, 3.3, 'VCC'); H.rail('V5', 14, 30, 5, 'V5');
    c.sym('E1', 'encoder', [8, 12], 'l', { ppr: 20, detents: 20, rpm: 90 }, '5pin');
    H.w('E1.c', [13, 12]); H.gnd([13, 12]); H.w('E1.s2', [3, 11]); H.gnd([3, 11]);
    c.two('RB', 'res', [14, 5], 'd', 4, { r: 10000 }); H.lab('VCC', 'RB.0'); H.w('RB.1', [14, 10], 'E1.b');
    c.two('RA', 'res', [14, 14], 'd', 4, { r: 10000 }); H.lab('VCC', 'RA.1'); H.w('E1.a', 'RA.0');
    c.sym('U1', 'mcu', [34, 16], 'r', { code: lines(
      '# the knob positions the servo: 20 detents of 9 degrees, 1.0 ms to 2.0 ms pulses, push centres it',
      'pin B in', 'pin A in', 'pin CTR in pullup', 'pin SERVO pwm 50Hz', 'pin LIM out', 'pos = 0', 'SERVO = 0.05',
      'when A rises', '  if B is low', '    pos = pos + 1', '  else', '    pos = pos - 1', '  end', '  pos = clamp(pos, 0, 20)',
      '  SERVO = 0.05 + pos * 0.0025', '  if pos == 20 or pos == 0', '    LIM on', '  else', '    LIM off', '  end', 'end',
      'when CTR falls', '  pos = 10', '  SERVO = 0.0625', 'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    H.w([14, 10], [22, 10], [22, 14], 'U1.b'); H.w([14, 14], [18, 14], [18, 16], 'U1.a');
    H.w('E1.s1', [2, 13], [2, 22], [29, 22], [29, 18], 'U1.ctr');
    c.sym('M1', 'servo', [50, 12], 'r', { angle: 0 }, 'analog');
    H.w('U1.servo', [40, 15], [40, 12], 'M1.sig');
    H.up('M1.vcc', 2, 'V5'); H.down('M1.gnd');
    c.two('CS', 'cap', [56, 8], 'd', 4, { c: 470e-6 }); H.lab('V5', 'CS.0'); H.gnd('CS.1');
    H.lamp('D1', 'U1.lim', 'red', 4);
    H.tp('A', [16, 14]); H.tp('B', [16, 10]); H.tp('SERVO', [40, 15]); H.pr('LIM', 'U1.lim');
  });

  // stepper driver board: stepdrv U2 at [44, 22] with the motor, supplies and the VREF divider; MCU U1 on the left talks through labels
  const stepBoard = (c, H, variant, ms, code, r1, r2, slp = 'VCC') => {
    H.rail('V12', 4, 36, 12, 'V12'); H.rail('V3', 14, 36, 3.3, 'VCC');
    c.sym('U1', 'mcu', [14, 22], 'r', { code });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd'); H.stubs('U1', slp === 'VCC' ? { en: 'EN', step: 'STEP', dir: 'DIR' } : { en: 'EN', step: 'STEP', dir: 'DIR', slp: 'SLP' });
    c.sym('U2', 'stepdrv', [44, 22], 'r', { rsense: 0.1 }, variant);
    H.stubs('U2', { en: 'EN', step: 'STEP', dir: 'DIR', rst: 'VCC', slp, ms1: ms[0] ? 'VCC' : 0, ms2: ms[1] ? 'VCC' : 0, ms3: ms[2] ? 'VCC' : 0 });
    H.up('U2.vmot', 2, 'V12'); H.up('U2.vdd', 4, 'VCC'); H.down('U2.gnd');
    c.two('CV', 'cap', [38, 6], 'd', 4, { c: 100e-6, esr: 0.1 }); H.lab('V12', 'CV.0'); H.gnd('CV.1');
    c.sym('M1', 'stepper', [60, 21], 'r', { i_rated: 1, r_phase: 2.8, l_phase: 3e-3 }, 'bipolar');
    H.w('U2.1a', 'M1.a+'); H.w('U2.1b', 'M1.a-'); H.w('U2.2a', 'M1.b+'); H.w('U2.2b', 'M1.b-');
    H.w('U2.vref', [50, 26], [50, 28]);
    c.two('R2', 'res', [50, 28], 'd', 4, { r: r2 }); H.gnd('R2.1');
    c.two('R1', 'res', [50, 28], 'r', 4, { r: r1 }); H.lab('VCC', 'R1.1');
    H.pr('STEP', [38, 27]); H.i('I coil A', 'M1', 'a+'); H.i('I coil B', 'M1', 'b+');
  };

  const pulses = (n, hi, lo) => ['repeat ' + n, '  STEP on', '  wait ' + hi, '  STEP off', '  wait ' + lo, 'end'];
  def({ slug: 'mcu-stepper-drv8825-eighth-step-forward-and-back', category: 'Digital control', name: 'Microcontroller moves a stepper through a DRV8825 in eighth steps, forward and back',
    description: 'A microcontroller needs three pins for a stepper: STEP, DIR and EN. The driver board sets the winding currents itself. With MS1 and MS2 high and MS3 low the DRV8825 takes eight microsteps per full step. VREF from a 10 kΩ and 1.8 kΩ divider on 3.3 V is 0.50 V, which sets the current limit to 1 A. The program sends 64 pulses at 1 kHz with DIR high, waits 10 ms and sends 64 more with DIR low.',
    tags: ['stepdrv', 'stepper', 'drv8825', 'microstepping', 'mcu'],
    sim: sim(0.16, 0.016, 1e-5, 12, 2e-5) }, c => {
    const H = h2(c);
    stepBoard(c, H, 'drv8825', [1, 1, 0], lines('# 64 microsteps (8 full steps) forward, a pause, 64 back', 'pin EN out', 'pin STEP out', 'pin DIR out', 'DIR on', 'wait 5ms',
      ...pulses(64, '50us', '950us'), 'wait 10ms', 'DIR off', 'wait 1ms', ...pulses(64, '50us', '950us')), 10000, 1800);
  });

  def({ slug: 'mcu-stepper-a4988-acceleration-ramp-and-sleep', category: 'Digital control', name: 'Stepper move with an acceleration ramp on an A4988 driver that goes to sleep afterwards',
    description: 'A stepper cannot start at full speed, so the microcontroller shortens the time between STEP pulses in stages: 3 ms, 2 ms, 1.2 ms, then 0.7 ms for the cruise, and lengthens it again to stop. The A4988 is set to quarter steps (MS2 high) and VREF of 0.82 V from a 10 kΩ and 3.3 kΩ divider gives a limit of 1 A. After the move the program pulls SLP low, the outputs switch off and the motor takes no current.',
    tags: ['stepdrv', 'stepper', 'a4988', 'acceleration', 'sleep'],
    sim: sim(0.31, 0.031, 1e-5, 12, 2e-5) }, c => {
    const H = h2(c);
    const stage = (n, lo) => pulses(n, '50us', lo);
    stepBoard(c, H, 'a4988', [0, 1, 0], lines('# accelerate, cruise, brake, then sleep to cut the holding current', 'pin EN out', 'pin STEP out', 'pin DIR out', 'pin SLP out high', 'DIR on', 'wait 5ms',
      ...stage(20, '2950us'), ...stage(20, '1950us'), ...stage(20, '1150us'), ...stage(40, '650us'), ...stage(20, '1150us'), ...stage(20, '1950us'), ...stage(20, '2950us'), 'wait 20ms', 'SLP off'), 10000, 3300, 'SLP');
  });

  // colour wheel: six segments of 50 steps of 10 ms, brightness 0 to 1 per colour, the pins are active low (common anode)
  const wheel = lines('# colour wheel on a common anode RGB LED, the pins sink the current, duty 1 is off', 'pin R pwm 1kHz', 'pin G pwm 1kHz', 'pin B pwm 1kHz', 'h = 0',
    'every 10ms', '  h = (h + 1) % 300', '  s = floor(h / 50)', '  f = (h % 50) / 50',
    '  if s == 0', '    r = 1', '    g = f', '    b = 0', '  else if s == 1', '    r = 1 - f', '    g = 1', '    b = 0', '  else if s == 2', '    r = 0', '    g = 1', '    b = f',
    '  else if s == 3', '    r = 0', '    g = 1 - f', '    b = 1', '  else if s == 4', '    r = f', '    g = 0', '    b = 1', '  else', '    r = 1', '    g = 0', '    b = 1 - f', '  end',
    '  R = 1 - r', '  G = 1 - g', '  B = 1 - b', 'end');
  def({ slug: 'mcu-rgb-led-colour-wheel-common-anode-pwm', category: 'Hobby circuits', name: 'RGB LED colour wheel from three PWM pins, common-anode LED on 5 V',
    description: 'A common-anode RGB LED sits on 5 V and the three PWM pins of a 3.3 V microcontroller sink the colour currents through 150 Ω for red and 100 Ω for green and blue, so a low pin lights a colour. Every 10 ms the program moves a colour wheel one step through red, yellow, green, cyan, blue and magenta, a full turn in 3 s. A pin at 3.3 V keeps the LED off because 1.7 V is below the forward voltage of every colour.',
    tags: ['led_rgb', 'pwm', 'mcu', 'colour wheel', 'common anode'],
    sim: sim(3.1, 0.31, 5e-5, 5.5, 1e-4) }, c => {
    const H = h2(c);
    H.rail('V3', 4, 30, 3.3, 'VCC'); H.rail('V5', 14, 30, 5, 'V5');
    c.sym('U1', 'mcu', [14, 12], 'r', { code: wheel }); H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.sym('D1', 'led_rgb', [38, 12], 'r', {}, 'ca');
    [['r', 'RR', 150], ['g', 'RG', 100], ['b', 'RB', 100]].forEach(([k, id, r]) => { c.two(id, 'res', [24, c.pin('U1', k)[1]], 'r', 4, { r }); H.w('U1.' + k, id + '.0'); H.w(id + '.1', 'D1.' + k); });
    H.up('D1.com', 2, 'V5');
    H.pr('PR', 'U1.r'); H.pr('PG', 'U1.g'); H.pr('PB', 'U1.b'); H.i('I red', 'RR'); H.i('I green', 'RG'); H.i('I blue', 'RB');
  });
}
