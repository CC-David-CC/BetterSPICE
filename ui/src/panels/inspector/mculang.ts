// The MCU language in the code tab: colouring, the syntax list and the templates.
// Engine: crates/bs-engine/src/devices/ext/mcu_lang.rs; reference: docs/MCU_PERIPHERALS.md.
import type { Tok } from './rhai';

const KW = new Set(['pin', 'bus', 'loop', 'every', 'when', 'end', 'if', 'else', 'while', 'repeat', 'wait', 'print', 'send', 'read', 'into',
  'and', 'or', 'not', 'is', 'rises', 'falls', 'changes', 'gets']);
const WORDS = new Set(['on', 'off', 'toggle', 'high', 'low', 'true', 'false', 'time', 'font', 'out', 'in', 'analog', 'dac', 'pwm', 'complement', 'dead', 'pullup',
  'pulldown', 'opendrain', 'bits', 'uart', 'i2c', 'spi', 'can', 'min', 'max', 'abs', 'clamp', 'round', 'floor', 'map']);

export function tokenizeMcu(line: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    let m: RegExpExecArray | null;
    if (rest.startsWith('//') || rest.startsWith('#')) { out.push({ t: 'com', s: rest }); break; }
    if ((m = /^\s+/.exec(rest))) out.push({ t: 'ws', s: m[0] });
    else if ((m = /^"(?:[^"\\]|\\.)*"?/.exec(rest))) out.push({ t: 'str', s: m[0] });
    else if ((m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:e[-+]?\d+)?(?:[pnumkKMGR]\d+)?[A-Za-zµΩ%]*)/.exec(rest))) out.push({ t: 'num', s: m[0] });
    else if ((m = /^[A-Za-z_]\w*/.exec(rest))) out.push({ t: KW.has(m[0]) ? 'kw' : WORDS.has(m[0]) ? 'fn' : 'id', s: m[0] });
    else { m = /^./.exec(rest)!; out.push({ t: 'op', s: m[0] }); }
    i += m![0].length;
  }
  return out;
}

/** The syntax list shown in the code tab: [what you write, what it does]. */
export const SYNTAX: [string, string][] = [
  ['pin LED out', 'digital output (out opendrain, out high = starts high)'],
  ['pin BTN in pullup', 'digital input (in, in pullup, in pulldown)'],
  ['pin POT analog', 'ADC input, reads volts (POT.counts = raw code; bits 10)'],
  ['pin OUT dac', 'analog output: OUT = 1.2V'],
  ['pin FAN pwm 25kHz', 'PWM output: FAN = 0.5 is 50 % duty'],
  ['pin LO complement HI dead 200ns', 'complementary output of pwm pin HI with dead time (LO follows HI; set HI)'],
  ['bus U uart TX RX 115200', 'UART on new pins TX, RX'],
  ['bus I i2c SDA SCL 400kHz', 'I2C master (needs pull-ups)'],
  ['bus S spi SCK MOSI MISO CS 1MHz', 'SPI master, mode 0'],
  ['bus C can TX RX 500k', 'CAN, standard frames'],
  ['loop … end', 'repeats forever (lines above it run once)'],
  ['every 1ms … end', 'runs periodically'],
  ['when BTN falls … end', 'on an edge: rises, falls, changes'],
  ['when U gets … end', 'on received data: U.byte, C.id, C.byte(k), C.len'],
  ['wait 10ms', 'pause this block'],
  ['if … else if … else … end', 'condition; while … end, repeat 8 … end'],
  ['LED on / off / toggle', 'set an output; LED = x also works'],
  ['x = POT * 2', 'variable (+ - * / % & | << >>, == != < >, and or not)'],
  ['BTN is low', 'a pin test; time = seconds since start'],
  ['print "v =" x', 'to the Console'],
  ['send U "hi" 10', 'UART text and bytes'],
  ['send I 0x3C 0x00 0xAF', 'I2C write to an address; I.ack = 1 if it answered'],
  ['read I 0x48 2 into x', 'I2C read of 2 bytes; read U into x waits for a byte'],
  ['send S 0x12 0x34 into r', 'SPI transfer; r = the bytes read'],
  ['send C 0x123 1 2 3', 'CAN frame: id, up to 8 bytes'],
  ['font "HI"', 'in a send: 5×7 font columns for a display'],
  ['min max abs clamp round floor map', 'functions: map(x, 0, 3.3, 0, 255)'],
];

const RECEIVER_UART = `# --- paste into the second MCU ---
# bus U uart TX RX 9600
# pin FAN pwm 25kHz
# when U gets
#   FAN = U.byte / 255
# end`;

const RECEIVER_CAN = `# --- paste into the second MCU ---
# bus CAN can TX RX 500k
# pin LED out
# when CAN gets
#   if CAN.id == 0x100
#     LED = CAN.byte(0) > 127
#   end
# end`;

export const TEMPLATES: { name: string; code: string }[] = [
  { name: 'Blink', code: `# Blink an LED: wire LED -> 330 Ω -> LED -> GND
pin LED out

loop
  LED toggle
  wait 500ms
end
` },
  { name: 'Button to LED', code: `# A button to GND on BTN; the internal pull-up holds it high
pin BTN in pullup
pin LED out

loop
  if BTN is low
    LED on
  else
    LED off
  end
  wait 10ms
end
` },
  { name: 'Pot to PWM fan', code: `# Pot wiper on POT (0 .. 3.3 V) sets the fan duty
pin POT analog
pin FAN pwm 25kHz

loop
  FAN = POT / 3.3V
  wait 5ms
end
` },
  { name: 'Read a sensor and print it', code: `# An analog sensor (e.g. a thermistor divider) printed every 100 ms
pin SENSOR analog bits 12

every 100ms
  print "sensor" SENSOR "V," SENSOR.counts "counts"
end
` },
  { name: 'I2C OLED text', code: `# SSD1306 OLED at 0x3C; SDA and SCL need pull-ups (4.7 kΩ to VDD)
bus OLED i2c SDA SCL 400kHz

send OLED 0x3C 0x00 0x8D 0x14 0x20 0x00 0xAF   # charge pump, horizontal mode, display on
send OLED 0x3C 0x40 font "HELLO"
if OLED.ack == 0
  print "no answer from the OLED: check address and pull-ups"
end
` },
  { name: 'SPI DAC sweep', code: `# Sweep an SPI digipot (MCP4131) wired as a DAC: P0A to VDD, P0B to GND, wiper = output
bus DAC spi SCK MOSI MISO CS 1MHz
code = 0

loop
  send DAC 0x00 code
  code = (code + 1) % 129
  wait 1ms
end
` },
  { name: 'Two MCUs on UART', code: `# Sender: wire TX to the other MCU's RX (and RX to its TX)
bus U uart TX RX 9600
pin POT analog

loop
  send U round(POT / 3.3V * 255)
  wait 20ms
end

${RECEIVER_UART}
` },
  { name: 'Two MCUs on CAN', code: `# Node A: TX/RX to a CAN transceiver (or cross-wired to node B for a logic-level bus)
bus CAN can TX RX 500k
pin BTN in pullup

loop
  send CAN 0x100 (BTN is low) * 255
  wait 10ms
end

${RECEIVER_CAN}
` },
];

export const DEFAULT_MCU_CODE = TEMPLATES[0].code;
