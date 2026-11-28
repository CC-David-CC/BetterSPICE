import { withLay } from './_lay.mjs';

// Interface and communication circuits. Open-drain buses use gates with od = 1 and a pull-up resistor.
const sim = (stop, speed, dt = 1e-6) => ({ dt, speed, vRange: 5, simulate: { stop, maxStep: dt * 2.5 } });
const probes = (L, ...n) => n.flat().forEach(k => L.probe(k, k));
const bus = (p, n) => Array.from({ length: n }, (_, i) => p + i);
/** pwl from a bit string, one bit per T, bits change at t0 + k T with an edge of `e` */
const bits = (str, T, t0 = 0, e = 1e-9, v = 5) => {
  const pts = [[0, str[0] === '1' ? v : 0]];
  for (let i = 1; i < str.length; i++) if (str[i] !== str[i - 1]) pts.push([t0 + i * T - e, str[i - 1] === '1' ? v : 0], [t0 + i * T, str[i] === '1' ? v : 0]);
  pts.push([t0 + str.length * T + 1e-9, str[str.length - 1] === '1' ? v : 0]);
  return pts.filter((p, i, a) => i === 0 || p[0] > a[i - 1][0]);
};

export default function (def0) {
  const def = withLay(def0);
  const cat = 'Interface';

  def({ slug: 'i2c-bus-pull-ups-rise-time', category: cat, name: 'I2C bus: open-drain lines, pull-ups and rise time',
    description: 'I2C lines are open drain: devices only pull the wire low and 4.7 kΩ pull-ups bring it high, so the rising edges are slow RC curves set by the bus capacitance (100 pF here: 10-90 % rise of about 1 µs). The slave acknowledges by pulling SDA low during the ninth clock. The wired-AND of the two drivers shows it. SCL runs at 100 kHz.',
    sim: sim(100e-6, 1e-5, 5e-8) }, L => {
    L.supply(3, 4);
    L.vsq('VC', 9, 4, 'SCLD', 100000);
    L.vpl('VM', 15, 4, 'MD', bits('101001101', 10e-6, 5e-6)); // master drives 8 bits, releases the ninth
    L.vpl('VSL', 21, 4, 'ACK', [[0, 0], [85e-6, 0], [85.01e-6, 5], [95e-6, 5], [95.01e-6, 0], [100e-6, 0]]); // slave pulls SDA low in the ninth bit
    L.gate('GC', 'buf', [30, 16], ['SCLD', 'SCL'], { od: 1 });
    L.gate('GM', 'buf', [30, 26], ['MD', 'SDA'], { od: 1 });
    L.gate('GS', 'inv', [30, 34], ['ACK', 'SDA'], { od: 1 });
    L.two('R1', 'res', [42, 10], 'd', 4, { r: 4700 }, undefined, ['VCC', 'SCL']);
    L.two('R2', 'res', [50, 10], 'd', 4, { r: 4700 }, undefined, ['VCC', 'SDA']);
    L.two('C1', 'cap', [58, 14], 'd', 4, { c: 100e-12 }, undefined, ['SCL', 'GND']);
    L.two('C2', 'cap', [64, 14], 'd', 4, { c: 100e-12 }, undefined, ['SDA', 'GND']);
    probes(L, 'SCL', 'SDA', 'ACK');
  });

  const i2cCode = `fn init(s) {
  s.n = 0; s.seq = [];
  for i in 0..4 { s.seq.push([1, 1, 0]); }
  s.seq.push([1, 0, 0]); s.seq.push([1, 0, 0]); s.seq.push([0, 0, 0]); s.seq.push([0, 0, 0]);
  for byte in [0x90, 0x5A] {
    for i in 0..8 {
      let b = (byte >> (7 - i)) & 1;
      s.seq.push([0, b, 0]); s.seq.push([1, b, 0]); s.seq.push([1, b, 0]); s.seq.push([0, b, 0]);
    }
    s.seq.push([0, 1, 1]); s.seq.push([1, 1, 1]); s.seq.push([1, 1, 1]); s.seq.push([0, 1, 1]);
  }
  s.seq.push([0, 0, 0]); s.seq.push([1, 0, 0]); s.seq.push([1, 0, 0]); s.seq.push([1, 1, 0]); s.seq.push([1, 1, 0]);
  for i in 0..8 { s.seq.push([1, 1, 0]); }
}
fn step(s, t, ain) {
  let k = if s.n < s.seq.len() { s.n } else { s.seq.len() - 1 };
  let x = s.seq[k];
  dout(0, x[0] == 1); dout(1, x[1] == 1); dout(2, x[2] == 1);
  s.n += 1;
}`;
  def({ slug: 'i2c-master-write-byte', category: cat, name: 'I2C master writing a byte (bit-banged)',
    description: 'A controller bit-bangs an I2C write: START (SDA falls while SCL is high), the address byte 0x90 (device 0x48, write), the data byte 0x5A, and STOP, each byte followed by a ninth clock in which the slave pulls SDA low to acknowledge. Both lines go through open-drain drivers with 4.7 kΩ pull-ups. The logic analyzer shows the framing.',
    sim: sim(260e-6, 2e-5, 1e-7) }, L => {
    L.supply(3, 4);
    L.sym('U1', 'ctrl', [22, 20], 'r', { inputs: 1, outputs: 3, fs: 400000, vhi: 5, vref: 5, code: i2cCode }, undefined, ['GND', 'SCLO', 'SDAO', 'ACKD', 'GND']);
    L.gate('GC', 'buf', [42, 16], ['SCLO', 'SCL'], { od: 1 });
    L.gate('GM', 'buf', [42, 24], ['SDAO', 'SDA'], { od: 1 });
    L.gate('GS', 'inv', [42, 32], ['ACKD', 'SDA'], { od: 1 });
    L.two('R1', 'res', [54, 10], 'd', 4, { r: 4700 }, undefined, ['VCC', 'SCL']);
    L.two('R2', 'res', [62, 10], 'd', 4, { r: 4700 }, undefined, ['VCC', 'SDA']);
    probes(L, 'SCL', 'SDA', 'ACKD');
  });

  const spiCode = `fn init(s) {
  s.n = 0; s.seq = [];
  for i in 0..3 { s.seq.push([1, 0, 0]); }
  s.seq.push([0, 0, 1]); s.seq.push([0, 0, 1]);
  for i in 0..8 {
    let b = (0xA5 >> (7 - i)) & 1;
    s.seq.push([0, 0, b]); s.seq.push([0, 1, b]); s.seq.push([0, 1, b]); s.seq.push([0, 0, b]);
  }
  s.seq.push([0, 0, 0]); s.seq.push([1, 0, 0]);
  for i in 0..6 { s.seq.push([1, 0, 0]); }
}
fn step(s, t, ain) {
  let k = if s.n < s.seq.len() { s.n } else { s.seq.len() - 1 };
  let x = s.seq[k];
  dout(0, x[0] == 1); dout(1, x[1] == 1); dout(2, x[2] == 1);
  s.n += 1;
}`;
  def({ slug: 'spi-master-mode0-byte', category: cat, name: 'SPI master sending a byte in mode 0',
    description: 'A controller sends 0xA5 over SPI mode 0: chip select goes low, MOSI changes while SCK is low and the slave samples it on each rising SCK edge, most significant bit first. A 74HC164 shift register plays the slave: after eight clocks its parallel outputs hold 10100101.',
    sim: sim(60e-6, 6e-6, 5e-8) }, L => {
    L.supply(3, 4);
    L.sym('U1', 'ctrl', [22, 22], 'r', { inputs: 1, outputs: 3, fs: 1000000, vhi: 5, vref: 5, code: spiCode }, undefined, ['GND', 'CS', 'SCK', 'MOSI', 'GND']);
    const n = { a: 'MOSI', b: 'MOSI', clk: 'SCK', nclr: 'VCC', gnd: 'GND', vcc: 'VCC' };
    'abcdefgh'.split('').forEach((c, i) => { n['q' + c] = 'Q' + i; });
    L.logic('U2', '164', [46, 26], n);
    for (let i = 0; i < 8; i++) L.ledh('D' + i, 54, 17 + i * 4, 'Q' + i, 'green');
    probes(L, 'CS', 'SCK', 'MOSI', bus('Q', 8));
  });

  const uartCode = `fn init(s) {
  s.n = 0; s.seq = [];
  for i in 0..30 { s.seq.push(1); }
  let frame = [0];
  for i in 0..8 { frame.push((0x41 >> i) & 1); }
  frame.push(1);
  for b in frame { for j in 0..10 { s.seq.push(b); } }
  for i in 0..30 { s.seq.push(1); }
}
fn step(s, t, ain) {
  let k = s.n % s.seq.len();
  dout(0, s.seq[k] == 1);
  s.n += 1;
}`;
  def({ slug: 'uart-transmit-8n1-ctrl', category: cat, name: 'UART transmitter (9600 baud, 8N1, letter A)',
    description: 'A controller shifts out the ASCII letter "A" (0x41) as a UART frame: an idle-high line, a low start bit, eight data bits LSB first (1, 0, 0, 0, 0, 0, 1, 0) and a high stop bit, 104 µs per bit at 9600 baud. The frame repeats. The logic analyzer decodes it as 0x41.',
    sim: sim(1.5e-3, 1.5e-4, 2e-6) }, L => {
    L.sym('U1', 'ctrl', [22, 14], 'r', { inputs: 1, outputs: 1, fs: 96000, vhi: 5, vref: 5, code: uartCode }, undefined, ['GND', 'TX', 'GND']);
    L.ledh('D1', 32, 14, 'TX', 'green', 1000);
    probes(L, 'TX');
  });

  def({ slug: 'rs232-level-shifter-max3232', category: cat, name: 'RS-232 level shifting with a MAX3232',
    description: 'RS-232 uses ±3 to ±15 V with inverted logic. The MAX3232 makes the negative and boosted positive rails from 3.3 V with four 100 nF pump capacitors (watch V+ and V− settle at about ±5.5 V) and the driver inverts the 3.3 V logic into ±5 V. The receiver in the same package inverts it back through the loopback cable: R1OUT repeats TX.',
    sim: sim(6e-3, 6e-4, 1e-6) }, L => {
    L.vdc('V3', 3, 4, 3.3, 'VCC'); L.vsq('VT', 9, 4, 'TX', 5000, { vhi: 3.3 });
    L.sym('U1', 'rs232', [34, 28], 'r', {}, 'max3232', ['C1P', 'VP', 'C1N', 'C2P', 'C2N', 'VM', 'L2', 'L2', 'RX2', 'GND', 'TX', 'RX', 'LINE', 'LINE', 'GND', 'VCC']);
    L.two('C1', 'cap', [20, 8], 'r', 6, { c: 100e-9 }, undefined, ['C1P', 'C1N']);
    L.two('C2', 'cap', [40, 8], 'r', 6, { c: 100e-9 }, undefined, ['C2P', 'C2N']);
    L.two('C3', 'cap', [50, 22], 'd', 4, { c: 100e-9 }, undefined, ['VP', 'GND']);
    L.two('C4', 'cap', [56, 22], 'd', 4, { c: 100e-9 }, undefined, ['VM', 'GND']);
    L.two('RR', 'res', [62, 32], 'd', 4, { r: 3000 }, undefined, ['LINE', 'GND']);
    // the behavioural pump has no DC path through its flying capacitors: bleed resistors give the nets a reference
    ['C1P', 'C1N', 'C2P', 'C2N'].forEach((n, i) => L.two('RB' + i, 'res', [70 + i * 6, 8], 'd', 4, { r: 1e8 }, undefined, [n, 'GND']));
    probes(L, 'TX', 'LINE', 'VP', 'VM');
  });

  def({ slug: 'optocoupler-24v-plc-input', category: cat, name: 'Optocoupler 24 V digital input (PLC style)',
    description: 'Industrial inputs are 24 V and must be isolated from the logic. A 4.7 kΩ resistor limits the LED current of an optocoupler to about 5 mA when the 24 V field signal is on. The transistor side pulls the 5 V logic line low. The logic output is therefore the inverted, isolated copy of the input. A 1 MΩ resistor stands for the isolation barrier and gives the field side a reference.',
    sim: sim(30e-3, 3e-3, 1e-5) }, L => {
    L.supply(3, 4);
    L.two('VF', 'vsquare', [9, 4], 'd', 4, { vlo: 0, vhi: 24, freq: 50 }, undefined, ['FIELD', 'GNDF']);
    L.two('RB', 'res', [14, 22], 'd', 4, { r: 1000000 }, undefined, ['GNDF', 'GND']);
    L.two('R1', 'res', [22, 14], 'r', 6, { r: 4700 }, undefined, ['FIELD', 'A']);
    L.sym('U1', 'opto', [38, 16], 'r', { ctr: 1 }, 'transistor', ['A', 'GNDF', 'LOGIC', 'GND']);
    L.two('R2', 'res', [48, 6], 'd', 4, { r: 10000 }, undefined, ['VCC', 'LOGIC']);
    probes(L, 'FIELD', 'LOGIC');
  });

  def({ slug: 'optocoupler-6n137-high-speed', category: cat, name: 'High-speed logic optocoupler (6N137)',
    description: 'The 6N137 is a logic-output optocoupler built for fast serial links: a 11 mA LED current from the 330 Ω resistor switches its open-collector output, which the 1 kΩ pull-up turns into a logic level. OUT is the inverted, isolated copy of the 200 kHz input, delayed by the optocoupler: with the LED filter at 25 ns and a 48 ns propagation delay, OUT falls 0.74 µs after IN rises and rises 0.38 µs after it falls (the output stage of the model is slower than a real 6N137, whose datasheet gives about 50 ns, the default 4 µs LED filter, made for phototransistors, gave 1.4 µs).',
    sim: sim(60e-6, 6e-6, 2e-8) }, L => {
    L.supply(3, 4); L.vsq('VI', 9, 4, 'IN', 200000);
    L.two('R1', 'res', [18, 14], 'r', 6, { r: 330 }, undefined, ['IN', 'A']);
    L.sym('U1', 'opto', [38, 18], 'r', { tr: 2.5e-8, tp: 4.8e-8 }, 'logic', ['A', 'GND', 'VCC', 'OUT', 'GND', 'VCC']); // tr: the LED current filter at the 6N137's 25 ns, tp: its 48 ns propagation delay
    L.two('R2', 'res', [48, 8], 'd', 4, { r: 1000 }, undefined, ['VCC', 'OUT']);
    probes(L, 'IN', 'OUT');
  });

  // drawn by hand: the layout helper only knows the main ground
  def0({ slug: 'isolated-grounds-transformer-opto', category: cat, name: 'Isolated grounds: transformer and optocoupler',
    description: 'One main ground and two isolated grounds. T1 carries 1 kHz across to the ISO1 side, where D1 and C1 make an isolated rail VISO1 of about 4 V (0.4 V of ripple) against ISO1. U1 carries a 2 kHz logic signal to the ISO2 side, whose own 5 V supply and RC give an inverted copy at OUT. Each isolated ground (the open triangle) has its name in the inspector. Symbols with the same name are one net, tied to the main ground only through its isolation barrier (1 GΩ and 10 pF). The probes read each side against its own ground.',
    sim: { dt: 1e-6, speed: 5e-4, vRange: 10, simulate: { stop: 10e-3, maxStep: 5e-6 } } }, c => {
    c.add('V1', 'vsin', [[2, 4], [2, 8]], { amp: 10, freq: 1000 });
    c.add('T1', 'xfmr', [[6, 4], [6, 8], [10, 4], [10, 8]], { lp: 0.01, ratio: 0.5, k: 0.999 });
    c.wire([2, 4], [6, 4]); c.wire([2, 8], [6, 8]); c.wire([2, 8], [2, 9]); c.gnd([2, 9]);
    // ISO1: half-wave rectifier on the secondary
    c.add('D1', 'diode', [[12, 4], [16, 4]], { is: 1e-9, n: 1.8 }, 'rectifier');
    c.add('C1', 'cap', [[18, 4], [18, 8]], { c: 10e-6 });
    c.add('RL', 'res', [[22, 4], [22, 8]], { r: 1000 });
    c.wire([10, 4], [12, 4]); c.wire([16, 4], [18, 4], [22, 4]); c.wire([10, 8], [14, 8], [18, 8], [22, 8]); c.wire([14, 8], [14, 9]);
    c.add('GNDI1', 'gnd', [[14, 9]], { net: 'ISO1' }, 'iso');
    // main side drives the optocoupler LED
    c.add('VP', 'vsquare', [[2, 18], [2, 22]], { vlo: 0, vhi: 5, freq: 2000, duty: 0.5 });
    c.add('R1', 'res', [[6, 16], [10, 16]], { r: 380 });
    c.add('U1', 'opto', [[14, 16], [14, 18], [20, 16], [20, 18]], { ctr: 1 }, 'transistor');
    c.wire([2, 18], [2, 16], [6, 16]); c.wire([10, 16], [14, 16]); c.wire([14, 18], [14, 22]); c.wire([2, 22], [8, 22], [14, 22]); c.wire([8, 22], [8, 23]); c.gnd([8, 23]);
    // ISO2: the transistor side with its own supply
    c.add('V2', 'vdc', [[28, 14], [28, 18]], { v: 5 });
    c.add('RC', 'res', [[24, 12], [24, 16]], { r: 4700 });
    c.wire([20, 16], [24, 16]); c.wire([24, 12], [28, 12], [28, 14]); c.wire([20, 18], [24, 18], [28, 18]); c.wire([24, 18], [24, 19]);
    c.add('GNDI2', 'gnd', [[24, 19]], { net: 'ISO2' }, 'iso');
    c.label('VISO1', [22, 4]).label('OUT', [24, 16]).label('DRIVE', [2, 16]);
    c.vd('V secondary (ISO1)', [10, 4], [14, 8]).vd('VISO1 (ISO1)', [22, 4], [14, 8]).v('DRIVE', [2, 16]).vd('OUT (ISO2)', [24, 16], [24, 18]);
  });

  def({ slug: 'manchester-encoder-xor', category: cat, name: 'Manchester encoder from a single XOR gate',
    description: 'Manchester coding sends the data XOR the clock: every bit has a transition in its middle, so the receiver can recover the clock from the data stream itself. One XOR of the 10 kHz clock and the NRZ data does the encoding. In this circuit a 0 gives a low-to-high and a 1 a high-to-low transition in mid-bit (the opposite of the other common convention).',
    sim: sim(1.2e-3, 1.2e-4, 5e-7) }, L => {
    L.vpu('VC', 3, 4, 'CLK', { v1: 0, v2: 5, delay: 0, width: 50e-6, period: 100e-6, rise: 1e-9, fall: 1e-9 });
    L.vpl('VD', 9, 4, 'DATA', bits('110100101101', 100e-6, 50e-6));
    L.gate('X1', 'xor2', [26, 16], ['CLK', 'DATA', 'MAN']);
    L.ledh('D1', 32, 16, 'MAN', 'green', 1000);
    probes(L, 'CLK', 'DATA', 'MAN');
  });

  def({ slug: 'pwm-to-0-10v-converter', category: cat, name: 'PWM to 0-10 V analog output converter',
    description: 'Industrial controllers expect 0 to 10 V. A PWM signal (here made from a slow 0 to 1 V ramp by a modulator) is averaged by a two-stage RC filter and a gain-of-two op-amp stage scales the 0 to 5 V average to 0 to 10 V. The output follows the duty cycle with a lag of a few milliseconds.',
    sim: sim(0.1, 1e-2, 2e-6) }, L => {
    L.vpl('VC', 3, 4, 'CTRL', [[0, 0], [0.1, 1]]);
    L.sym('U1', 'pwmgen', [24, 16], 'r', { freq: 10000, vramp_lo: 0, vramp_hi: 1, vhi: 5 }, undefined, ['CTRL', 'PWM', 'GND']);
    L.two('R1', 'res', [32, 16], 'r', 6, { r: 10000 }, undefined, ['PWM', 'F1']);
    L.two('C1', 'cap', [38, 16], 'd', 4, { c: 100e-9 }, undefined, ['F1', 'GND']);
    L.two('R2', 'res', [44, 16], 'r', 6, { r: 10000 }, undefined, ['F1', 'F2']);
    L.two('C2', 'cap', [50, 16], 'd', 4, { c: 100e-9 }, undefined, ['F2', 'GND']);
    L.sym('U2', 'opamp', [66, 18], 'r', {}, '3pin', ['F2', 'FB', 'OUT']);
    L.two('RF', 'res', [62, 8], 'r', 10, { r: 10000 }, undefined, ['FB', 'OUT']);
    L.two('RG', 'res', [56, 26], 'd', 4, { r: 10000 }, undefined, ['FB', 'GND']);
    probes(L, 'CTRL', 'PWM', 'F2', 'OUT');
  });

  def({ slug: 'one-wire-reset-presence-pulse', category: cat, name: '1-Wire bus reset and presence pulse',
    description: 'A 1-Wire bus is one open-drain data line with a 4.7 kΩ pull-up. The master starts a transaction by pulling the line low for 480 µs (reset), releases it, and a slave answers 70 µs later by pulling it low for about 150 µs: the presence pulse. The line is the wired-AND of the two drivers.',
    sim: sim(1e-3, 1e-4, 2e-7) }, L => {
    L.supply(3, 4);
    L.vpl('VM', 9, 4, 'MR', [[0, 5], [100e-6, 5], [100.01e-6, 0], [580e-6, 0], [580.01e-6, 5], [1e-3, 5]]);
    L.vpl('VSL', 15, 4, 'SP', [[0, 0], [650e-6, 0], [650.01e-6, 5], [800e-6, 5], [800.01e-6, 0], [1e-3, 0]]);
    L.gate('GM', 'buf', [30, 16], ['MR', 'BUS'], { od: 1 });
    L.gate('GS', 'inv', [30, 26], ['SP', 'BUS'], { od: 1 });
    L.two('RP', 'res', [42, 10], 'd', 4, { r: 4700 }, undefined, ['VCC', 'BUS']);
    L.two('CB', 'cap', [50, 14], 'd', 4, { c: 200e-12 }, undefined, ['BUS', 'GND']);
    probes(L, 'MR', 'SP', 'BUS');
  });

  def({ slug: 'level-shifter-74lvc1t45', category: cat, name: 'Dual-supply level translator (74LVC1T45)',
    description: 'A 74LVC1T45 translates between two supply domains: side A runs from 3.3 V, side B from 5 V, and with DIR high the 3.3 V logic on A appears with full 5 V levels on B. Each side has its own supply pin, which is why the part works for any pair of voltages from 1.65 V to 5.5 V.',
    sim: sim(30e-6, 3e-6, 2e-8) }, L => {
    L.vdc('VA', 3, 4, 3.3, 'VCCA'); L.vdc('VB', 9, 4, 5, 'VCCB'); L.vsq('VI', 15, 4, 'A', 100000, { vhi: 3.3 });
    L.sym('U1', 'lvlshift', [34, 22], 'r', {}, '1t45', ['VCCA', 'GND', 'A', 'B', 'VCCA', 'VCCB']);
    L.ledh('D1', 42, 22, 'B', 'green', 1000);
    probes(L, 'A', 'B');
  });
}

// ---------------------------------------------------------------------------------------------------------------
const sampleBits = (R, clk, data, from = 0) => R.edges(clk, 'rise').filter(t => t > from).map(t => R.b(data, t));
export const checks = {
  'i2c-bus-pull-ups-rise-time': R => {
    const lo = R.edges('SCL', 'rise', 0.5), hi = R.edges('SCL', 'rise', 4.5); const bad = [];
    const dt = hi.find(t => t > lo[1]) - lo[1]; if (!(dt > 0.7e-6 && dt < 1.5e-6)) bad.push(`10-90 % rise ${(dt * 1e6).toFixed(2)} us, expected about 1.03 us`);
    const f = R.freq('SCL', 5e-6); if (Math.abs(f - 100000) > 3000) bad.push(`SCL ${f}`);
    return bad;
  },
  'i2c-master-write-byte': R => {
    const t0 = R.edges('SDA', 'fall')[0]; const b = sampleBits(R, 'SCL', 'SDA', t0).slice(0, 18).join('');
    const want = '10010000' + '0' + '01011010' + '0'; return b === want ? [] : [`bits ${b}, expected ${want}`];
  },
  'spi-master-mode0-byte': R => { const w = R.word(bus('Q', 8), 45e-6); return w === 0xA5 ? [] : [`slave register holds 0x${w.toString(16)}, expected 0xa5`]; },
  'uart-transmit-8n1-ctrl': R => {
    const fall = R.edges('TX', 'fall')[0], T = 1 / 9600; let w = 0; for (let i = 0; i < 8; i++) w |= R.b('TX', fall + (1.5 + i) * T) << i;
    return w === 0x41 && R.b('TX', fall + 9.5 * T) === 1 ? [] : [`decoded 0x${w.toString(16)}`];
  },
  'rs232-level-shifter-max3232': R => {
    const l = R.win('LINE', 4e-3, 6e-3), vp = R.win('VP', 4e-3, 6e-3), vm = R.win('VM', 4e-3, 6e-3); const bad = [];
    if (!(l.max > 3.5 && l.min < -3.5)) bad.push(`line swing ${l.min.toFixed(1)}..${l.max.toFixed(1)} V`);
    if (!(vp.mean > 4 && vm.mean < -4)) bad.push(`pump rails ${vp.mean.toFixed(1)} / ${vm.mean.toFixed(1)} V`);
    return bad;
  },
  'optocoupler-24v-plc-input': R => R.each(10e-3, 3, (t) => { const f = R.v('FIELD', t) > 12; const o = R.v('LOGIC', t); return (f ? o < 0.8 : o > 4) ? undefined : `field ${R.v('FIELD', t).toFixed(1)} V, logic ${o.toFixed(2)} V`; }, { phase: 0.4, t0: 1e-3 }),
  'isolated-grounds-transformer-opto': R => {
    const bad = [], iso = R.win('VISO1', 5e-3, 10e-3), g1 = R.win('ISO1', 0, 10e-3), out = R.win('OUT', 5e-3, 10e-3);
    if (!(iso.min - g1.max > 3.5 && iso.max - g1.min < 4.6)) bad.push(`VISO1 ${iso.min.toFixed(2)}..${iso.max.toFixed(2)} V against ISO1`);
    if (Math.max(Math.abs(g1.min), Math.abs(g1.max)) > 0.1) bad.push(`ISO1 drifts ${g1.max.toFixed(3)} V from the main ground`);
    if (!(out.min < 0.5 && out.max > 4.5)) bad.push(`OUT ${out.min.toFixed(2)}..${out.max.toFixed(2)} V`);
    return bad;
  },
  'optocoupler-6n137-high-speed': R => { const f = R.freq('OUT', 10e-6), lo = R.win('OUT', 10e-6, 60e-6); return Math.abs(f - 2e5) < 1e4 && lo.min < 0.6 && lo.max > 4.5 ? [] : [`OUT ${f.toFixed(0)} Hz ${lo.min.toFixed(2)}..${lo.max.toFixed(2)} V`]; },
  'manchester-encoder-xor': R => R.each(3.1e-6, 300, (t) => { const m = R.b('MAN', t), x = R.b('CLK', t) ^ R.b('DATA', t); return m === x ? undefined : `MAN=${m} CLK^DATA=${x}`; }, { phase: 0.5, t0: 5e-6 }).filter(Boolean).slice(0, 3),
  'pwm-to-0-10v-converter': R => R.each(20e-3, 4, (t) => { const want = 10 * R.v('CTRL', t - 3e-3), g = R.v('OUT', t); return Math.abs(g - want) < 0.5 ? undefined : `OUT ${g.toFixed(2)} V, expected ${want.toFixed(2)} V`; }, { phase: 1, t0: 15e-3 }),
  'one-wire-reset-presence-pulse': R => [...R.near('BUS', 300e-6, 0, 0.5, 'reset'), ...R.near('BUS', 620e-6, 5, 0.5, 'released'), ...R.near('BUS', 720e-6, 0, 0.5, 'presence'), ...R.near('BUS', 900e-6, 5, 0.5, 'idle')],
  'level-shifter-74lvc1t45': R => { const b = R.win('B', 10e-6, 30e-6); return b.max > 4.6 && b.min < 0.4 ? [] : [`B swings ${b.min.toFixed(2)}..${b.max.toFixed(2)} V`]; },
};
