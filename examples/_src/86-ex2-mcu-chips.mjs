import { h2 } from './_ex2.mjs';

// EX2 round 2, batch 86: microcontroller programs (docs/MCU_PERIPHERALS.md) talking to the chip and display parts, hand-placed.
// mcu pins sit by declaration: buses and outputs on the right, inputs on the left, VDD above and GND below.
const sim = (stop, speed, dt = 5e-7, vRange = 3.3) => ({ dt: 2e-7, speed, vRange, simulate: { stop, maxStep: dt } });
const lines = (...l) => l.join('\n') + '\n';


// MAX232 / MAX3232 core at [50, 24]: top stubs to the pump capacitors (a block with 100 MOhm bleeders that give the flying nodes
// a DC reference), reservoir capacitors on V+ and V-, supply and ground. Digital pins on the left, RS-232 pins on the right.
const rs232Core = (c, H, variant) => {
  c.sym('U2', 'rs232', [50, 24], 'r', {}, variant);
  H.stubs('U2', { 'c1+': 'C1P', 'c1-': 'C1N', 'c2+': 'C2P', 'c2-': 'C2N' });
  H.up('U2.vcc', 2, 'VCC'); H.down('U2.gnd');
  H.w('U2.v+', [66, 19]); c.two('C3', 'cap', [66, 19], 'd', 4, { c: 1e-6 }); H.gnd([66, 23]);
  H.w('U2.v-', [64, 21]); c.two('C4', 'cap', [64, 21], 'd', 4, { c: 1e-6 }); H.gnd([64, 25]);
  c.two('C1', 'cap', [72, 8], 'r', 4, { c: 1e-6 }); H.lab('C1P', [72, 8]); H.lab('C1N', [76, 8]);
  c.two('C2', 'cap', [80, 8], 'r', 4, { c: 1e-6 }); H.lab('C2P', [80, 8]); H.lab('C2N', [84, 8]);
  [72, 76, 80, 84].forEach((x, i) => { c.two('RB' + i, 'res', [x, 8], 'd', 4, { r: 1e8 }); H.gnd([x, 12]); });
};


// RS-232 line waveform of one UART byte stream: idle and stop at -v, start bit and 0 bits at +v (8N1, LSB first)
const uartPwl = (frames, baud, v, end) => {
  const pts = [[0, -v]], tb = 1 / baud, tr = 2e-6;
  const lvl = (t, x) => { const last = pts[pts.length - 1]; if (last[1] !== x) pts.push([t, last[1]], [t + tr, x]); };
  for (const [t0, b] of frames) {
    lvl(t0, v);
    for (let i = 0; i < 8; i++) lvl(t0 + (i + 1) * tb, ((b >> i) & 1) ? -v : v);
    lvl(t0 + 9 * tb, -v);
  }
  pts.push([end, pts[pts.length - 1][1]]);
  return pts.map(q => [+q[0].toFixed(9), q[1]]);
};

export default function (def) {
  def({ slug: 'mcu-i2c-eeprom-24c02-write-and-verify', category: 'Digital control', name: 'Microcontroller writes a 24C02 EEPROM and reads the bytes back',
    description: 'A microcontroller writes two bytes to address 0x10 of a 24C02 I2C EEPROM, waits out the 5 ms internal write cycle, sets the address pointer again, reads the two bytes back and lights a lamp only if they match. The EEPROM answers at address 0x50 because its three address pins are grounded, and write protect is tied low so the write is accepted. SDA and SCL are open drain lines with 4.7 kΩ pull-ups.',
    tags: ['eeprom', 'i2c', 'chip', 'mcu', 'memory'],
    sim: sim(9e-3, 9e-4) }, c => {
    const H = h2(c);
    H.rail('V1', 4, 8, 3.3);
    c.sym('U1', 'mcu', [24, 14], 'r', { code: lines(
      '# write 0xA5 0x5A at address 0x10 of the 24C02 (I2C address 0x50), then read it back',
      'bus EE i2c SDA SCL 400kHz',
      'pin OK out',
      'send EE 0x50 0x10 0xA5 0x5A',
      'wait 6ms',
      'send EE 0x50 0x10',
      'read EE 0x50 2 into v',
      'if v == 0xA55A',
      '  OK on',
      '  print "verify ok" v',
      'else',
      '  print "verify failed" v',
      'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.sym('U2', 'chip', [52, 14], 'ml', { idd: 1e-3 }, 'eeprom');
    H.up('U2.vcc', 2, 'VCC'); H.down('U2.vss');
    H.w('U1.sda', [40, 12], [40, 13], 'U2.sda');
    H.w('U1.scl', [44, 14], [44, 15], 'U2.scl');
    c.two('R1', 'res', [34, 6], 'd', 4, { r: 4700 }); H.lab('VCC', [34, 6]); H.w([34, 10], [34, 12]);
    c.two('R2', 'res', [42, 14], 'd', 4, { r: 4700 }); H.lab('VCC', [42, 18]);
    H.lamp('D1', 'U1.ok', 'green');
    ['a0', 'a1', 'a2', 'wp'].forEach(n => H.w('U2.' + n, [57, c.pin('U2', n)[1]]));
    c.wire([57, 11], [57, 19]); H.gnd([57, 19]);
    H.pr('SDA', [36, 12]); H.pr('SCL', [40, 14]); H.pr('OK', [29, 16]);
  });

  def({ slug: 'mcu-spi-flash-w25q-id-and-page-program', category: 'Digital control', name: 'Microcontroller reads the ID of an SPI flash and programs one page',
    description: 'A microcontroller reads the JEDEC ID of a W25Q16-class SPI flash (0xEF 0x40 0x15), sets the write enable latch, programs two bytes at address 0x000100, waits for the 0.7 ms page program time and reads them back. The lamp lights only if the ID and the data are right. Chip select has a 10 kΩ pull-up so the flash stays deselected while the microcontroller starts, and write protect and hold are tied high.',
    tags: ['spi', 'flash', 'chip', 'mcu', 'memory'],
    sim: sim(3e-3, 3e-4, 2e-7) }, c => {
    const H = h2(c);
    H.rail('V1', 4, 8, 3.3);
    c.sym('U1', 'mcu', [24, 14], 'r', { code: lines(
      '# read the JEDEC ID, then write and read back two bytes at 0x000100',
      'bus F spi SCK MOSI MISO CS 1MHz',
      'pin OK out',
      'send F 0x9F 0 0 0',
      'if F.byte(1) == 0xEF and F.byte(2) == 0x40 and F.byte(3) == 0x15',
      '  send F 0x06',
      '  send F 0x02 0 1 0 0xA5 0x3C',
      '  wait 1ms',
      '  send F 0x03 0 1 0 0 0',
      '  if F.byte(4) == 0xA5 and F.byte(5) == 0x3C',
      '    OK on',
      '  end',
      'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.sym('U2', 'chip', [56, 14], 'r', { idd: 1e-3 }, 'spi_flash');
    H.up('U2.vcc', 2, 'VCC'); H.down('U2.gnd');
    H.stubs('U1', { sck: 'SCK', mosi: 'MOSI', miso: 'MISO', cs: 'CS' });
    H.stubs('U2', { clk: 'SCK', di: 'MOSI', do: 'MISO', ncs: 'CS' });
    H.vcc('U2.nwp'); H.vcc('U2.nhold');
    c.two('R1', 'res', [50, 6], 'd', 4, { r: 10000 }); H.lab('VCC', [50, 6]);
    H.lamp('D1', 'U1.ok', 'green');
    H.pr('SCK', [30, 11]); H.pr('MOSI', [30, 13]); H.pr('MISO', [18, 14]); H.pr('CS', [30, 15]); H.pr('OK', [30, 17]);
  });

  def({ slug: 'mcu-hd44780-lcd-4bit-hello', category: 'Displays', name: 'Microcontroller shows text on a character LCD over a 4-bit bus',
    description: 'A microcontroller runs the HD44780 start-up sequence (three 0x3 nibbles, then 0x2 to switch to the 4-bit bus, function set, display on, entry mode and clear) and then writes HELLO on the first line. Each byte goes out as two nibbles on D4 to D7, with RS choosing command or character and a pulse on E latching every nibble. RW is grounded because the program never reads, the contrast pin is grounded for full contrast and the backlight has a 150 ohm resistor.',
    tags: ['lcd', 'hd44780', 'display', 'mcu', '4-bit'],
    sim: { dt: 2e-6, speed: 3e-3, vRange: 5, simulate: { stop: 0.014, maxStep: 2e-6 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 12, 5);
    // every nibble is written out as plain statements: RS, the four data lines, then a pulse on E
    const nib = (rs, n, after) => [`RS ${rs ? 'on' : 'off'}`, ...[0, 1, 2, 3].map(k => `D${4 + k} ${(n >> k) & 1 ? 'on' : 'off'}`), 'E on', 'wait 2us', 'E off', `wait ${after}`];
    const put = (rs, v) => [...nib(rs, v >> 4, '5us'), ...nib(rs, v & 15, '50us')];
    c.sym('U1', 'mcu', [24, 22], 'r', { code: lines(
      '# HD44780 in 4-bit mode: RS = command or character, E latches a nibble on its falling edge',
      'pin RS out', 'pin E out', 'pin D4 out', 'pin D5 out', 'pin D6 out', 'pin D7 out',
      'wait 2ms',
      ...nib(0, 3, '5ms'), ...nib(0, 3, '200us'), ...nib(0, 3, '200us'), ...nib(0, 2, '200us'),
      ...put(0, 0x28), ...put(0, 0x0C), ...put(0, 0x06), ...put(0, 0x01), 'wait 3ms',
      ...[72, 69, 76, 76, 79].flatMap(ch => put(1, ch))) });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.sym('U2', 'display', [58, 22], 'r', {}, 'hd44780');
    H.up('U2.vdd', 2, 'VCC'); H.down('U2.vss');
    H.w('U1.rs', [42, 17], [42, 13], 'U2.rs');
    H.w('U1.e', [44, 19], [44, 17], 'U2.e');
    H.w('U1.d4', [40, 21], [40, 27], 'U2.d4');
    H.w('U1.d5', [38, 23], [38, 29], 'U2.d5');
    H.w('U1.d6', [36, 25], [36, 31], 'U2.d6');
    H.w('U1.d7', [34, 27], [34, 33], 'U2.d7');
    H.stub('U2.v0', 'GND'); H.stub('U2.rw', 'GND'); ['d0', 'd1', 'd2', 'd3'].forEach(n => H.stub('U2.' + n, 'GND'));
    c.two('RB', 'res', [64, 17], 'd', 4, { r: 150 }); H.lab('VCC', [64, 17]); H.w('U2.a', [64, 21]);
    H.w('U2.k', [64, 23], [64, 25]); H.gnd([64, 25]);
    H.pr('RS', [42, 17]); H.pr('E', [44, 19]); H.pr('D4', [40, 21]); H.pr('D7', [34, 27]);
  });

  def({ slug: 'mcu-spi-oled-text-with-dc-and-reset-pins', category: 'Displays', name: 'Microcontroller drives an SPI OLED: reset pulse, commands, then text',
    description: 'A 4-wire SPI OLED needs two lines besides the SPI bus: RES for a reset pulse at start-up and DC, which tells the controller whether the next byte is a command (low) or display data (high). The microcontroller pulses RES, sends the SSD1306 start-up commands with DC low (charge pump on, horizontal addressing, display on), then switches DC high and sends the 5 by 7 font columns of the text SPI OK. Chip select is shared by every byte of a transfer.',
    tags: ['oled', 'ssd1306', 'spi', 'display', 'mcu'],
    sim: { dt: 2e-7, speed: 1e-3, vRange: 3.3, simulate: { stop: 0.003, maxStep: 2e-7 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 12, 3.3);
    c.sym('U1', 'mcu', [24, 22], 'r', { code: lines(
      '# SSD1306 over 4-wire SPI: DC low = command, DC high = display data',
      'bus D spi SCK MOSI MISO CS 4MHz',
      'pin RES out high',
      'pin DC out',
      'RES low',
      'wait 100us',
      'RES high',
      'wait 100us',
      'DC low',
      'send D 0x8D 0x14 0x20 0x00 0xAF',
      'DC high',
      'send D font "SPI OK"') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.sym('U2', 'display', [56, 22], 'r', {}, 'oled_spi');
    H.up('U2.vcc', 2, 'VCC'); H.down('U2.gnd');
    H.w('U1.sck', 'U2.d0'); H.w('U1.mosi', 'U2.d1');
    H.w('U1.res', [40, 24], [40, 22], 'U2.res');
    H.w('U1.dc', [44, 26], [44, 24], 'U2.dc');
    H.stubR('U1.cs', 'CS'); H.stub('U2.cs', 'CS');
    H.stub('U1.miso', 'GND');
    c.two('R1', 'res', [50, 26], 'd', 4, { r: 10000 }); H.lab('VCC', [50, 30]);
    H.pr('SCK', [34, 18]); H.pr('MOSI', [34, 20]); H.pr('RES', [36, 24]); H.pr('DC', [36, 26]);
  });

  def({ slug: 'isolated-i2c-temperature-sensor-ground-shift', category: 'Interface', name: 'Isolated I2C temperature sensor: the sensor side sits 50 V above the controller ground',
    description: 'A microcontroller reads a TMP102-style temperature sensor through an I2C isolator. The sensor side has its own 3.3 V supply and its own ground, which here sits 50 V above the controller ground, as it could on a floating or high-voltage measurement point. The isolator carries SDA and SCL in both directions without any galvanic path. The microcontroller reads the temperature register, 16 counts per degree, and raises HOT above 30 degrees, while the sensor lights its own alert lamp.',
    tags: ['isolator', 'i2c', 'chip', 'temperature', 'isolation'],
    sim: { dt: 2e-7, speed: 1e-3, vRange: 55, simulate: { stop: 4e-3, maxStep: 5e-7 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 10, 3.3);
    c.sym('U1', 'mcu', [22, 18], 'r', { code: lines(
      '# read the 16 bit temperature register (16 counts per degree) and flag more than 30 degrees',
      'bus T i2c SDA SCL 400kHz',
      'pin HOT out',
      'loop',
      '  send T 0x48 0x00',
      '  read T 0x48 2 into raw',
      '  if raw > 480',
      '    HOT on',
      '  else',
      '    HOT off',
      '  end',
      '  wait 1ms',
      'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    c.sym('U2', 'isolator', [44, 18], 'r', {}, 'i2c');
    H.up('U2.vcc1', 2, 'VCC'); H.down('U2.gnd1'); H.up('U2.vcc2', 2, 'VCC2');
    H.w('U1.sda', [34, 16], [34, 17], 'U2.sda1'); H.w('U1.scl', [36, 18], [36, 19], 'U2.scl1');
    c.two('R1', 'res', [30, 10], 'd', 4, { r: 4700 }); H.lab('VCC', [30, 10]); H.w([30, 14], [30, 16]);
    c.two('R2', 'res', [32, 18], 'd', 4, { r: 4700 }); H.lab('VCC', [32, 22]);
    H.lamp('D1', 'U1.hot', 'red', 6);
    c.sym('U3', 'chip', [66, 18], 'r', { addr: 72, value: 25, scale: 16, value_reg: 0, int_above: 30, idd: 1e-3 }, 'i2c_dev');
    H.up('U3.vdd', 2, 'VCC2');
    H.w('U2.scl2', [54, 17], [54, 16], 'U3.scl'); H.w('U2.sda2', [56, 19], [56, 18], 'U3.sda');
    c.two('R3', 'res', [58, 10], 'd', 4, { r: 4700 }); H.lab('VCC2', [58, 10]); H.w([58, 14], [58, 16]);
    c.two('R4', 'res', [59, 18], 'd', 4, { r: 4700 }); H.lab('VCC2', [59, 22]);
    H.w('U2.gnd2', [45, 28], [66, 28]); H.w('U3.gnd', [66, 28]); H.w('U3.addr', [60, 20], [60, 28]);
    c.two('V2', 'vdc', [56, 24], 'd', 4, { v: 3.3 }); H.lab('VCC2', [56, 24]);
    c.two('VS', 'vdc', [62, 28], 'd', 4, { v: 50 }); H.gnd([62, 32]);
    c.two('D2', 'led', [76, 18], 'l', 4, { color: 'red' }); c.two('R5', 'res', [76, 18], 'r', 3, { r: 330 }); H.lab('VCC2', [79, 18]);
    H.w('U3.int', [72, 18]);
    H.pr('SDA', [31, 16]); H.pr('SCL', [33, 18]); H.pr('SDA2', [57, 18]); H.pr('GND2', [50, 28]); H.pr('HOT', [27, 20]); H.pr('INT', [71, 18]);
  });

  def({ slug: 'rs232-max232-5v-uart-loopback-with-handshake-line', category: 'Interface', name: 'MAX232 on a 5 V board: UART and handshake line looped back through the RS-232 levels',
    description: 'A MAX232 makes the plus and minus 10 V that RS-232 needs from a single 5 V supply with four 1 µF charge pump capacitors. The microcontroller sends a byte on TX and a level on a handshake output, both go through the two drivers onto the RS-232 side, are wired straight back into the two receivers, and come back inverted twice, so the microcontroller reads exactly what it sent. The lamp lights when both the byte and the handshake level came back right.',
    tags: ['rs232', 'max232', 'uart', 'level shifter', 'loopback'],
    sim: { dt: 2e-6, speed: 1e-3, vRange: 12, simulate: { stop: 7e-3, maxStep: 2e-6 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 12, 5);
    c.sym('U1', 'mcu', [22, 24], 'ml', { code: lines(
      '# 9600 baud loopback: byte 0x55 on TX and the handshake line DTR, both read back through the MAX232',
      'pin DSR in',
      'bus U uart TX RX 9600',
      'pin DTR out',
      'pin OK out',
      'DTR on',
      'wait 1ms',
      'send U 0x55',
      'read U into c',
      'if c == 0x55 and DSR is high',
      '  OK on',
      'end',
      'wait 1ms',
      'DTR off',
      'wait 1ms',
      'if DSR is low',
      '  print "handshake follows"',
      'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    rs232Core(c, H, 'max232');
    H.stub('U1.tx', 'TX'); H.stub('U2.t1in', 'TX'); H.stub('U1.dtr', 'DTR'); H.stub('U2.t2in', 'DTR');
    H.w('U2.r2out', [34, 21], [34, 23], 'U1.dsr'); H.w('U2.r1out', [34, 27], [34, 25], 'U1.rx');
    H.w('U2.t1out', [58, 29], [58, 27], 'U2.r1in'); H.w('U2.t2out', [60, 23], [60, 25], 'U2.r2in');
    H.lampL('D1', 'U1.ok', 'green');
    H.pr('TX', [17, c.pin('U1', 'tx')[1]]); H.pr('LINE', [58, 28]); H.pr('LINE2', [60, 24]); H.pr('RX', [34, 27]); H.pr('VP', [60, 19]); H.pr('VM', [60, 21]); H.pr('OK', [17, c.pin('U1', 'ok')[1]]);
  });

  def({ slug: 'rs232-max3232-pc-link-with-rts-cts-flow-control', category: 'Interface', name: 'MAX3232 between a 3.3 V microcontroller and a PC: echo only while CTS allows it',
    description: 'A 3.3 V microcontroller talks to a PC through a MAX3232. The PC side is modelled by its signal levels: TXD swings between plus and minus 8 V, CTS is a plain level and the PC inputs load the lines with 3 kΩ. The microcontroller echoes every received byte, but only while the PC holds CTS asserted, so the first byte, which arrives before CTS, is ignored and the second one comes back. Its own RTS output is asserted from the start through the second driver.',
    tags: ['rs232', 'max3232', 'uart', 'flow control', 'cts', 'rts'],
    sim: { dt: 2e-6, speed: 1e-3, vRange: 12, simulate: { stop: 8e-3, maxStep: 2e-6 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 12, 3.3);
    c.sym('U1', 'mcu', [22, 24], 'ml', { code: lines(
      '# echo each received byte, but only while the PC asserts CTS (CTS is low at the pin, the receiver inverts)',
      'pin CTS in',
      'bus U uart TX RX 9600',
      'pin RTS out',
      'RTS off',
      'when U gets',
      '  c = U.byte',
      '  if CTS is low',
      '    send U c',
      '  end',
      'end') });
    H.up('U1.vdd', 2, 'VCC'); H.down('U1.gnd');
    rs232Core(c, H, 'max3232');
    H.stub('U1.tx', 'TX'); H.stub('U2.t1in', 'TX'); H.stub('U1.rts', 'RTS'); H.stub('U2.t2in', 'RTS');
    H.w('U2.r2out', [34, 21], [34, 23], 'U1.cts'); H.w('U2.r1out', [34, 27], [34, 25], 'U1.rx');
    H.stubR('U2.t2out', 'RTS232'); H.stubR('U2.r2in', 'CTS232'); H.stubR('U2.r1in', 'TXD232'); H.stubR('U2.t1out', 'RXD232');
    c.two('VT', 'vpwl', [88, 22], 'd', 4, { points: uartPwl([[1e-3, 0x41], [5e-3, 0x42]], 9600, 8, 8e-3) }); H.lab('TXD232', [88, 22]); H.gnd([88, 26]);
    c.two('VC', 'vpwl', [94, 22], 'd', 4, { points: [[0, -8], [3e-3, -8], [3.000002e-3, 8], [8e-3, 8]] }); H.lab('CTS232', [94, 22]); H.gnd([94, 26]);
    c.two('RL1', 'res', [100, 22], 'd', 4, { r: 3000 }); H.lab('RXD232', [100, 22]); H.gnd([100, 26]);
    c.two('RL2', 'res', [106, 22], 'd', 4, { r: 3000 }); H.lab('RTS232', [106, 22]); H.gnd([106, 26]);
    H.pr('TXD', [57, 27]); H.pr('CTS', [57, 25]); H.pr('RXD', [57, 29]); H.pr('RTS', [57, 23]);
    H.pr('MTX', [17, c.pin('U1', 'tx')[1]]); H.pr('MRX', [34, 27]); H.pr('MCTS', [34, 23]);
  });

  def({ slug: 'can-bus-silent-mode-switch-listen-only-node', category: 'Interface', name: 'CAN node with a silent-mode switch: transmitter on or off at the S pin',
    description: 'Two CAN transceivers share a bus with a 120 Ω termination at each end. Node 1 sends a dominant pulse every 5 µs on TXD. Its S pin is held low by a 10 kΩ resistor, so the transmitter is enabled, and a switch to 5 V puts the node into silent mode, where the transmitter is off and the node only listens. With the switch open the bus carries about 1 V of differential signal and node 2 copies the pulses on RXD, with the switch closed the bus stays recessive at 2.5 V.',
    tags: ['can', 'transceiver', 'silent mode', 'switch', 'termination'],
    sim: { dt: 1e-9, speed: 5e-6, vRange: 5, simulate: { stop: 2e-5, maxStep: 5e-9 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 22, 5);
    c.sym('U1', 'can', [26, 12], 'r', { v_dom: 2, tpd: 1e-7 }, '5v');
    c.sym('U2', 'can', [52, 12], 'ml', { v_dom: 2, tpd: 1e-7 }, '5v');
    H.up('U1.vcc', 2, 'VCC'); H.down('U1.gnd'); H.up('U2.vcc', 2, 'VCC'); H.down('U2.gnd');
    H.w('U1.canl', 'U2.canl'); H.w('U1.canh', 'U2.canh');
    c.two('RT1', 'res', [32, 12], 'd', 2, { r: 120 }); c.two('RT2', 'res', [46, 12], 'd', 2, { r: 120 });
    H.lab('VREF1', 'U1.vref'); H.lab('VREF2', 'U2.vref');
    c.two('VTX', 'vpulse', [4, 10], 'd', 4, { v1: 5, v2: 0, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 2e-6, period: 5e-6 }); H.gnd([4, 14]);
    H.w([4, 10], 'U1.txd');
    H.lampL('D1', 'U1.rxd', 'yellow');
    H.stub('U1.s', 'SIL');
    H.stubR('U2.txd', 'VCC'); H.lamp('D2', 'U2.rxd', 'green');
    H.w('U2.s', [58, 14], [58, 16]); H.gnd([58, 16]);
    c.two('SW1', 'switch', [20, 26], 'd', 4, { closed: 0 }); H.lab('VCC', [20, 26]);
    c.two('R1', 'res', [20, 30], 'd', 4, { r: 10000 }); H.gnd([20, 34]);
    H.stubR([20, 30], 'SIL');
    H.pr('TX', [12, 10]); H.pr('RX1', [21, 12]); H.pr('CANH', [40, 14]); H.pr('CANL', [40, 12]); H.pr('RX2', [57, 12]); H.pr('SIL', [22, 30]);
  });

  def({ slug: 'rs485-multidrop-three-nodes-termination-and-bias', category: 'Interface', name: 'RS-485 multidrop bus: one driver, two listening nodes, termination and bias',
    description: 'Three RS-485 transceivers share one twisted pair. Node 1 drives a 500 kbit/s test pattern while the other two only listen. The bus is terminated with 120 Ω at both ends, and 680 Ω bias resistors to 5 V and to ground hold A above B when no one drives, so an idle bus reads as a clean logic 1 instead of noise. Each node sits between the two bus lines so that its A and B pins tap the right line without crossing.',
    tags: ['rs485', 'multidrop', 'termination', 'bias', 'differential'],
    sim: { dt: 1e-9, speed: 2e-6, vRange: 5, simulate: { stop: 2.4e-5, maxStep: 5e-9 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 12, 5);
    const bits = [0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0];
    const pts = [[0, 5]]; bits.forEach((b, i) => { const t = 2e-6 + i * 1.8e-6; const v = b ? 5 : 0; if (pts[pts.length - 1][1] !== v) pts.push([t, pts[pts.length - 1][1]], [t + 5e-9, v]); });
    pts.push([2.4e-5, pts[pts.length - 1][1]]);
    [[24, 'U1', true], [46, 'U2', false], [68, 'U3', false]].forEach(([x, id, master], i) => {
      c.sym(id, 'rs485', [x, 22], 'r', { vod: 2, tpd: 5e-8 });
      H.up(id + '.vcc', 2, 'VCC'); H.down(id + '.gnd');
      H.w(id + '.a', [x + 5, 21], [x + 5, 10]); H.w(id + '.b', [x + 5, 23], [x + 5, 34]);
      H.lampL('D' + (i + 1), id + '.ro', ['yellow', 'green', 'green'][i]);
      H.stub(id + '.nre', 'GND');
      if (master) { H.stub(id + '.de', 'VCC'); H.w([x - 5, 25], id + '.di'); }
      else { H.stub(id + '.de', 'GND'); H.stub(id + '.di', 'GND'); }
    });
    H.pw('VTX', 19, 25, 'DI', pts);
    c.wire([8, 10], [73, 10]); c.wire([8, 34], [73, 34]);
    c.two('RT1', 'res', [8, 20], 'd', 4, { r: 120 }); H.w([8, 10], [8, 20]); H.w([8, 24], [8, 34]);
    c.two('RT2', 'res', [78, 20], 'd', 4, { r: 120 }); H.w([73, 10], [78, 10], [78, 20]); H.w([78, 24], [78, 34], [73, 34]);
    c.two('RU', 'res', [12, 6], 'd', 4, { r: 680 }); H.lab('VCC', [12, 6]);
    c.two('RD', 'res', [12, 34], 'd', 4, { r: 680 }); H.gnd([12, 38]);
    H.pr('DI', [20, 25]); H.pr('A', [40, 10]); H.pr('B', [40, 34]); H.pr('RO1', [c.pin('U1', 'ro')[0] - 1, c.pin('U1', 'ro')[1]]);
    H.pr('RO2', [c.pin('U2', 'ro')[0] - 1, c.pin('U2', 'ro')[1]]); H.pr('RO3', [c.pin('U3', 'ro')[0] - 1, c.pin('U3', 'ro')[1]]);
  });

  def({ slug: 'isolated-rs485-transmitter-iso7721-ground-shift', category: 'Interface', name: 'Isolated RS-485 transmitter: an isolator carries data and driver enable across 40 V of ground shift',
    description: 'A 3.3 V controller sends data and driver enable through a two-channel digital isolator to an RS-485 transceiver that has its own 5 V supply and its own ground, here 40 V above the controller ground. The transceiver drives a terminated twisted pair to a remote listening node on the same isolated ground. The isolator has no galvanic path, so the controller never sees the 40 V, and the bus signal is a clean differential copy of the data.',
    tags: ['isolator', 'rs485', 'isolation', 'ground shift', 'transmitter'],
    sim: { dt: 1e-9, speed: 2e-6, vRange: 50, simulate: { stop: 2.4e-5, maxStep: 5e-9 } } }, c => {
    const H = h2(c);
    H.rail('V1', 4, 10, 3.3);
    const bits = [0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0];
    const pts = [[0, 3.3]]; bits.forEach((b, i) => { const t = 2e-6 + i * 1.8e-6; const v = b ? 3.3 : 0; if (pts[pts.length - 1][1] !== v) pts.push([t, pts[pts.length - 1][1]], [t + 5e-9, v]); });
    pts.push([2.4e-5, pts[pts.length - 1][1]]);
    H.pw('VTX', 20, 19, 'DI', pts);
    c.sym('U1', 'isolator', [28, 20], 'r', { tpd: 1e-8 }, '2ch');
    H.w([20, 19], 'U1.ina'); H.stub('U1.inb', 'VCC');
    H.up('U1.vcc1', 2, 'VCC'); H.down('U1.gnd1'); H.up('U1.vcc2', 2, 'VCC2');
    c.sym('U2', 'rs485', [54, 20], 'r', { vod: 2, tpd: 5e-8 });
    H.w('U1.outa', [40, 21], [40, 23], 'U2.di'); H.w('U1.outb', [44, 19], [44, 21], 'U2.de');
    H.up('U2.vcc', 2, 'VCC2'); H.stub('U2.nre', 'GND2'); H.lampL('D1', 'U2.ro', 'yellow', -3);
    c.sym('U3', 'rs485', [78, 20], 'ml', { vod: 2, tpd: 5e-8 });
    H.up('U3.vcc', 2, 'VCC2'); H.lamp('D2', 'U3.ro', 'green', -3);
    H.stubR('U3.nre', 'GND2'); H.stubR('U3.de', 'GND2'); H.stubR('U3.di', 'GND2');
    c.wire([83, 19], [83, 23]);
    H.w('U2.a', 'U3.a'); H.w('U2.b', 'U3.b');
    c.two('RT1', 'res', [60, 19], 'd', 2, { r: 120 }); c.two('RT2', 'res', [72, 19], 'd', 2, { r: 120 });
    H.w('U1.gnd2', [29, 30], [78, 30]); H.w('U2.gnd', [54, 30]); H.w('U3.gnd', [78, 30]); H.lab('GND2', [69, 30]);
    c.two('V2', 'vdc', [40, 26], 'd', 4, { v: 5 }); H.lab('VCC2', [40, 26]);
    c.two('VS', 'vdc', [46, 30], 'd', 4, { v: 40 }); H.gnd([46, 34]);
    H.pr('DI', [22, 19]); H.pr('DE', [38, 19]); H.pr('A', [66, 19]); H.pr('B', [66, 21]); H.pr('GND2', [62, 30]);
  });
}
