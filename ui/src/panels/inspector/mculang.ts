// The MCU language in the code tab: colouring, the syntax list and the templates.
// Engine: crates/bs-engine/src/devices/ext/mcu_lang.rs; reference: docs/MCU_PERIPHERALS.md.
import type { Tok } from './rhai';

const KW = new Set(['pin', 'bus', 'loop', 'every', 'when', 'end', 'if', 'else', 'while', 'repeat', 'wait', 'print', 'send', 'read', 'into',
  'and', 'or', 'not', 'is', 'rises', 'falls', 'changes', 'gets', 'fn', 'let', 'const', 'setup', 'return', 'void', 'int', 'float', 'long', 'bool', 'byte']);
const WORDS = new Set(['on', 'off', 'toggle', 'high', 'low', 'true', 'false', 'time', 'font', 'out', 'in', 'analog', 'dac', 'pwm', 'complement', 'dead', 'pullup',
  'pulldown', 'opendrain', 'bits', 'uart', 'i2c', 'spi', 'can', 'min', 'max', 'abs', 'clamp', 'round', 'floor', 'map',
  'pinMode', 'digitalWrite', 'digitalRead', 'analogRead', 'analogWrite', 'analogReadResolution', 'volts', 'duty', 'toggle', 'millis', 'micros', 'delay',
  'delayMicroseconds', 'attachInterrupt', 'constrain', 'Serial', 'println', 'HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'INPUT_PULLDOWN',
  'RISING', 'FALLING', 'CHANGE', 'LED_BUILTIN', 'debounce', 'dt']);

export function tokenizeMcu(line: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    let m: RegExpExecArray | null;
    if (rest.startsWith('//') || rest.startsWith('#')) { out.push({ t: 'com', s: rest }); break; }
    if ((m = /^\/\*.*?(\*\/|$)/.exec(rest))) out.push({ t: 'com', s: m[0] });
    else if ((m = /^\s+/.exec(rest))) out.push({ t: 'ws', s: m[0] });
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
  ['pin POT analog', 'ADC input, reads volts (POT.counts = raw code, bits 10)'],
  ['pin OUT dac', 'analog output: OUT = 1.2V'],
  ['pin FAN pwm 25kHz', 'PWM output: FAN = 0.5 is 50 % duty'],
  ['pin LO complement HI dead 200ns', 'complementary output of pwm pin HI with dead time (LO follows HI, set HI)'],
  ['bus U uart TX RX 115200', 'UART on new pins TX, RX'],
  ['bus I i2c SDA SCL 400kHz', 'I2C master (needs pull-ups)'],
  ['bus S spi SCK MOSI MISO CS 1MHz', 'SPI master, mode 0'],
  ['bus C can TX RX 500k', 'CAN, standard frames'],
  ['loop … end', 'repeats forever (lines above it run once)'],
  ['every 1ms … end', 'runs periodically'],
  ['when BTN falls … end', 'on an edge: rises, falls, changes'],
  ['when U gets … end', 'on received data: U.byte, C.id, C.byte(k), C.len'],
  ['wait 10ms', 'pause this block'],
  ['if … else if … else … end', 'condition. While … end, repeat 8 … end'],
  ['LED on / off / toggle', 'set an output (LED = x also works)'],
  ['x = POT * 2', 'variable (+ - * / % & | << >>, == != < >, and or not)'],
  ['BTN is low', 'a pin test (time = seconds since start)'],
  ['print "v =" x', 'to the Console'],
  ['send U "hi" 10', 'UART text and bytes'],
  ['send I 0x3C 0x00 0xAF', 'I2C write to an address; I.ack = 1 if it answered'],
  ['read I 0x48 2 into x', 'I2C read of 2 bytes. Read U into x waits for a byte'],
  ['send S 0x12 0x34 into r', 'SPI transfer, r = the bytes read'],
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

const LINE_TEMPLATES: { name: string; code: string }[] = [
  { name: 'Blink (line style)', code: `# Blink an LED: wire LED -> 330 Ω -> LED -> GND
pin LED out

loop
  LED toggle
  wait 500ms
end
` },
  { name: 'Button to LED (line style)', code: `# A button to GND on BTN; the internal pull-up holds it high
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
  { name: 'Pot to PWM fan (line style)', code: `# Pot wiper on POT (0 .. 3.3 V) sets the fan duty
pin POT analog
pin FAN pwm 25kHz

loop
  FAN = POT / 3.3V
  wait 5ms
end
` },
  { name: 'Read a sensor and print it (line style)', code: `# An analog sensor (e.g. a thermistor divider) printed every 100 ms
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


/** Templates in the Arduino-flavoured style (pins by name, setup / loop, digitalWrite ...). */
const ARDUINO_TEMPLATES: { name: string; code: string }[] = [
  { name: 'Blink', code: `// Blink an LED: wire LED -> 330 Ω -> LED -> GND
// On the generic chip the pin is called LED (PA5 is the label next to it). On a preset, PA5 is the chip pin.
const LED = PA5

setup { pinMode(LED, OUTPUT) }

loop {
  digitalWrite(LED, HIGH)
  delay(500ms)
  digitalWrite(LED, LOW)
  delay(500ms)
}
` },
  { name: 'Button to LED', code: `// A button from BTN to GND: the internal pull-up holds it high
pin BTN in pullup
pin LED out

loop {
  digitalWrite(LED, digitalRead(BTN) == LOW)
  delay(10ms)
}
` },
  { name: 'Button steps a PWM fan', code: `// A button from BTN to GND steps the fan: off, 33 %, 66 %, 100 %.
// on(...) runs the block at each falling edge. debounce: ignores the contact bounce for 20 ms.
pin BTN in pullup
pin FAN pwm 25kHz
let level = 0

on(BTN, FALLING, debounce: 20ms) {
  level = (level + 1) % 4
  duty(FAN, level / 3)
  Serial.println("fan level", level)
}
` },
  { name: 'Pot sets the fan', code: `// Pot wiper on POT (0 .. 3.3 V) sets the fan duty. analogRead gives counts, volts gives volts.
pin POT analog 12bit
pin FAN pwm 25kHz

loop {
  duty(FAN, volts(POT) / 3.3V)
  delay(5ms)
}
` },
  { name: 'Digital PI voltage loop', code: `// A digital PI loop for a buck converter: the output through a divider (RA over RB) into VOUT_SENSE.
// VOUT_SENSE is the name in the code, PA0 the chip pin it is wired to. GATE drives the switch at 100 kHz.
const DIVIDER = 4.0                    // the divider ratio, so the loop works in output volts
pin VOUT_SENSE = PA0 analog 12bit
pin GATE       = PA8 pwm 100kHz

let target = 5.0, kp = 0.005, ki = 150, integ = 0.35

every(50us) {                           // dt is this period in seconds
  let vout = volts(VOUT_SENSE) * DIVIDER
  let err = target - vout
  integ = constrain(integ + ki * err * dt, 0, 0.9)
  duty(GATE, constrain(integ + kp * err, 0, 0.9))
}

every(1ms) { Serial.println("Vout", vout, "duty", duty(GATE)) }
` },
  { name: 'A function and a timer', code: `// fn makes a helper. Each call is copied in place, so a function cannot call itself.
pin LED out
pin SENSOR analog 12bit

fn hot(v) {
  return v > 2.0
}

every(100ms) {
  digitalWrite(LED, hot(volts(SENSOR)))
  Serial.println("sensor", volts(SENSOR), "V")
}
` },
];

/** Words offered by the autocomplete: the label, what it is and the text inserted. */
export interface Completion { label: string; detail: string; insert: string; kind: 'fn' | 'kw' | 'const' | 'pin' }
export const COMPLETIONS: Completion[] = [
  { label: 'pinMode', detail: 'pinMode(PIN, OUTPUT): OUTPUT, INPUT, INPUT_PULLUP', insert: 'pinMode(PIN, OUTPUT)', kind: 'fn' },
  { label: 'digitalWrite', detail: 'digitalWrite(PIN, HIGH): set an output', insert: 'digitalWrite(PIN, HIGH)', kind: 'fn' },
  { label: 'digitalRead', detail: 'digitalRead(PIN): 0 or 1', insert: 'digitalRead(PIN)', kind: 'fn' },
  { label: 'analogRead', detail: 'analogRead(PIN): ADC counts', insert: 'analogRead(PIN)', kind: 'fn' },
  { label: 'volts', detail: 'volts(PIN): the ADC reading in volts', insert: 'volts(PIN)', kind: 'fn' },
  { label: 'analogWrite', detail: 'analogWrite(PIN, 0..255): PWM duty', insert: 'analogWrite(PIN, 128)', kind: 'fn' },
  { label: 'pwm', detail: 'pwm(PIN, 25kHz, 0.5): frequency (fixed) and duty', insert: 'pwm(PIN, 25kHz, 0.5)', kind: 'fn' },
  { label: 'duty', detail: 'duty(PIN, 0.5) sets, duty(PIN) reads the PWM duty (0..1)', insert: 'duty(PIN, 0.5)', kind: 'fn' },
  { label: 'dac', detail: 'dac(PIN, 1.2V): DAC output', insert: 'dac(PIN, 1.2V)', kind: 'fn' },
  { label: 'toggle', detail: 'toggle(PIN): flip an output', insert: 'toggle(PIN)', kind: 'fn' },
  { label: 'delay', detail: 'delay(500) is milliseconds, delay(5ms) and delay(1s) carry a unit', insert: 'delay(10ms)', kind: 'fn' },
  { label: 'delayMicroseconds', detail: 'delayMicroseconds(50)', insert: 'delayMicroseconds(50)', kind: 'fn' },
  { label: 'millis', detail: 'millis(): milliseconds since start', insert: 'millis()', kind: 'fn' },
  { label: 'micros', detail: 'micros(): microseconds since start', insert: 'micros()', kind: 'fn' },
  { label: 'every', detail: 'every(50us) { ... } runs periodically, dt is the period', insert: 'every(1ms) {\n  \n}', kind: 'kw' },
  { label: 'on', detail: 'on(PIN, FALLING, debounce: 20ms) { ... } runs on an edge', insert: 'on(PIN, FALLING) {\n  \n}', kind: 'kw' },
  { label: 'attachInterrupt', detail: 'attachInterrupt(PIN, handler, FALLING): call fn handler on an edge', insert: 'attachInterrupt(PIN, handler, FALLING)', kind: 'fn' },
  { label: 'setup', detail: 'setup { ... } runs once', insert: 'setup {\n  \n}', kind: 'kw' },
  { label: 'loop', detail: 'loop { ... } repeats forever', insert: 'loop {\n  \n}', kind: 'kw' },
  { label: 'fn', detail: 'fn name(a, b) { return a + b }: a helper, copied in place at each call', insert: 'fn name(a) {\n  return a\n}', kind: 'kw' },
  { label: 'let', detail: 'let x = 0: a variable', insert: 'let x = 0', kind: 'kw' },
  { label: 'const', detail: 'const LED = PA5: a name for a chip pin, or a fixed value', insert: 'const NAME = ', kind: 'kw' },
  { label: 'pin', detail: 'pin NAME = PA0 analog 12bit: declare a pin and what it is', insert: 'pin NAME out', kind: 'kw' },
  { label: 'bus', detail: 'bus U uart TX RX 9600: uart, i2c, spi or can', insert: 'bus U uart TX RX 9600', kind: 'kw' },
  { label: 'if', detail: 'if (cond) { ... } else { ... }', insert: 'if () {\n  \n}', kind: 'kw' },
  { label: 'while', detail: 'while (cond) { ... }', insert: 'while () {\n  \n}', kind: 'kw' },
  { label: 'repeat', detail: 'repeat (8) { ... } runs a block a fixed number of times', insert: 'repeat (8) {\n  \n}', kind: 'kw' },
  { label: 'return', detail: 'return value: the last statement of a fn branch', insert: 'return ', kind: 'kw' },
  { label: 'wait', detail: 'wait 10ms: the line-style pause', insert: 'wait 10ms', kind: 'kw' },
  { label: 'print', detail: 'print "v =" x: to the Console', insert: 'print "x" x', kind: 'kw' },
  { label: 'Serial.println', detail: 'Serial.println("v", x): to the Console', insert: 'Serial.println("x", x)', kind: 'fn' },
  { label: 'clamp', detail: 'clamp(x, lo, hi), also constrain(x, lo, hi)', insert: 'clamp(x, 0, 1)', kind: 'fn' },
  { label: 'constrain', detail: 'constrain(x, lo, hi)', insert: 'constrain(x, 0, 1)', kind: 'fn' },
  { label: 'map', detail: 'map(x, in_lo, in_hi, out_lo, out_hi)', insert: 'map(x, 0, 3.3, 0, 255)', kind: 'fn' },
  { label: 'min', detail: 'min(a, b)', insert: 'min(a, b)', kind: 'fn' },
  { label: 'max', detail: 'max(a, b)', insert: 'max(a, b)', kind: 'fn' },
  { label: 'abs', detail: 'abs(x)', insert: 'abs(x)', kind: 'fn' },
  { label: 'round', detail: 'round(x)', insert: 'round(x)', kind: 'fn' },
  { label: 'floor', detail: 'floor(x)', insert: 'floor(x)', kind: 'fn' },
  ...['HIGH', 'LOW', 'OUTPUT', 'INPUT', 'INPUT_PULLUP', 'INPUT_PULLDOWN', 'RISING', 'FALLING', 'CHANGE'].map(l => ({ label: l, detail: 'constant', insert: l, kind: 'const' as const })),
];

/** One-line help for the words of the language (shown when the pointer rests on one). */
export const WORD_HELP: Record<string, string> = Object.fromEntries(COMPLETIONS.map(c => [c.label, c.detail]));

/** The cheat sheet: the same task in Arduino, MicroPython and BetterSPICE. */
export const CHEAT: [string, string, string][] = [
  ['pinMode(13, OUTPUT)', 'Pin("PA5", Pin.OUT)', 'pinMode(LED, OUTPUT)  or  pin LED out'],
  ['digitalWrite(13, HIGH)', 'p.value(1)', 'digitalWrite(LED, HIGH)  or  LED = HIGH'],
  ['digitalRead(2)', 'p.value()', 'digitalRead(BTN)  or just  BTN'],
  ['analogRead(A0)  (counts)', 'ADC(Pin(26)).read_u16()', 'analogRead(POT) counts, volts(POT) volts'],
  ['analogWrite(9, 128)  (0..255)', 'PWM(Pin(15), freq=1000, duty_u16=...)', 'duty(FAN, 0.5)  or  pwm(FAN, 25kHz, 0.5)'],
  ['millis()  micros()', 'time.ticks_ms()', 'millis()  micros()'],
  ['delay(10)  (ms)', 'time.sleep_ms(10)', 'delay(10)  or  delay(10ms)'],
  ['attachInterrupt(2, f, FALLING)', 'p.irq(f, Pin.IRQ_FALLING)', 'on(BTN, FALLING) { ... }  or  attachInterrupt(BTN, f, FALLING)'],
  ['Serial.println(x)', 'print(x)', 'Serial.println("x", x)'],
  ['void loop() { ... }', 'while True: ...', 'loop { ... }'],
  ['void setup() { ... }', 'code before the loop', 'setup { ... }'],
  ['a timer interrupt every 50 µs', 'Timer(period=..., callback=f)', 'every(50us) { ... }  (dt is the period)'],
];

export const TEMPLATES: { name: string; code: string }[] = [...ARDUINO_TEMPLATES, ...LINE_TEMPLATES];

export const DEFAULT_MCU_CODE = TEMPLATES[0].code;
