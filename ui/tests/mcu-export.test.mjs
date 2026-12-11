// Run: node --test ui/tests/mcu-export.test.mjs
// Export of an MCU program as an Arduino sketch or an STM32 HAL file (ui/src/panels/inspector/mcuExport.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { exportFirmware, plainNumber } = await import('../src/panels/inspector/mcuExport.ts');

const BUCK = `const DIVIDER = 4.0
pin VOUT_SENSE = PA0 analog 12bit
pin GATE       = PA8 pwm 100kHz
let target = 5.0, kp = 0.005, ki = 150, integ = 0.35
every(50us) {
  let vout = volts(VOUT_SENSE) * DIVIDER
  let err = target - vout
  integ = constrain(integ + ki * err * dt, 0, 0.9)
  duty(GATE, constrain(integ + kp * err, 0, 0.9))
}
every(1ms) { Serial.println("Vout", vout, "duty", duty(GATE)) }
`;
const FAN = `pin BTN = PB0 in pullup
pin FAN = PA8 pwm 25kHz
let level = 0
on(BTN, FALLING, debounce: 20ms) {
  level = (level + 1) % 4
  duty(FAN, level / 3)
}
`;
const BLINK = `const LED = PA5
setup { pinMode(LED, OUTPUT) }
loop {
  digitalWrite(LED, HIGH); delay(500ms)
  digitalWrite(LED, LOW);  delay(500)
}
`;

test('units become plain numbers', () => {
  assert.equal(plainNumber('10ms'), '0.01');
  assert.equal(plainNumber('25kHz'), '25000');
  assert.equal(plainNumber('3.3V'), '3.3');
  assert.equal(plainNumber('50%'), '0.5');
  assert.equal(plainNumber('12bit'), '12');
  assert.equal(plainNumber('LED'), 'LED');
});

test('the Arduino sketch keeps the pin names and the logic', () => {
  const r = exportFirmware(BUCK, 'arduino', { vdd: 3.3, title: 'U1' });
  assert.ok(r.ok);
  assert.equal(r.file, 'sketch.ino');
  assert.match(r.text, /#define VOUT_SENSE .*PA0/);
  assert.match(r.text, /vout = \(analogRead\(VOUT_SENSE\) \* 3\.3 \/ 4095\.0\) \* DIVIDER;/);
  // the pin says 12bit, so the sketch reads 12-bit counts as the simulation does (an Arduino reads 10 bits unless told)
  assert.match(r.text, /analogReadResolution\(12\);/);
  assert.match(r.text, /integ = fclamp\(integ \+ ki \* err \* \(50\.000 \* 1e-6f\), 0, 0\.9\);/);
  assert.match(r.text, /analogWrite\(GATE, duty_GATE \* 255\)/);
  assert.match(r.text, /void setup\(\)/);
  assert.match(r.text, /void loop\(\)/);
  assert.doesNotMatch(r.text, /;;/);
  // no engine-only words are left
  assert.doesNotMatch(r.text, /\bevery\b|\blet\b|\bvolts\(|\bduty\(/);
});

test('an interrupt with debounce, and % on floats', () => {
  const r = exportFirmware(FAN, 'arduino', { variant: 'atmega328p_tqfp32' });
  assert.ok(r.ok);
  assert.match(r.text, /#define BTN 8/);
  assert.match(r.text, /pinMode\(BTN, INPUT_PULLUP\)/);
  assert.match(r.text, /attachInterrupt\(digitalPinToInterrupt\(BTN\), on_BTN_0, FALLING\)/);
  assert.match(r.text, /fmodf/);
  assert.match(r.text, /millis\(\) - last < 20/);
});

test('blink: delays are milliseconds', () => {
  const r = exportFirmware(BLINK, 'arduino');
  assert.ok(r.ok);
  assert.match(r.text, /digitalWrite\(LED, HIGH\);\s+delay\(500\);/);
  assert.match(r.text, /pinMode\(LED, OUTPUT\)/);
});

test('the STM32 HAL file has the port and pin of each chip pin', () => {
  const r = exportFirmware(BUCK, 'stm32', {});
  assert.ok(r.ok);
  assert.equal(r.file, 'main_app.c');
  assert.match(r.text, /#define VOUT_SENSE_PORT GPIOA\n#define VOUT_SENSE_PIN GPIO_PIN_0/);
  assert.match(r.text, /#define GATE_PORT GPIOA\n#define GATE_PIN GPIO_PIN_8/);
  assert.match(r.text, /read_adc\(VOUT_SENSE\)/);
  assert.match(r.text, /set_pwm_duty\(GATE, duty_GATE\)/);
  assert.match(r.text, /void app_loop\(void\)/);
  assert.match(r.text, /printf\("%s %g %s %g\\n"/);
  const b = exportFirmware(BLINK, 'stm32');
  assert.match(b.text, /HAL_GPIO_WritePin\(LED_PORT, LED_PIN, \(HIGH\) \? GPIO_PIN_SET : GPIO_PIN_RESET\)/);
  assert.match(b.text, /HAL_Delay\(500\)/);
});

test('a line-style program is refused with a sentence', () => {
  const r = exportFirmware('pin LED out\nloop\n  LED on\n  wait 10ms\nend\n', 'arduino');
  assert.equal(r.ok, false);
  assert.match(r.error, /Arduino-style program/);
});

test('garbage never throws', () => {
  for (const c of ['loop {', '}}}', 'every( {', 'on(BTN {', 'pin\nLED', 'fn f( {', 'let', '"abc', 'setup { pinMode(', 'x = y % ', '% %']) {
    for (const k of ['arduino', 'stm32']) assert.doesNotThrow(() => exportFirmware(c, k), c);
  }
});

// Hunt 3 (2026-11-08): what the exporter wrote could not be compiled
const ISR = `pin B = PB0 in pullup
pin O = PA5 out
int n = 0
float f = 1.5
fn count() { n++; digitalWrite(O, n % 2) }
setup { attachInterrupt(B, count, FALLING) }
loop {
  if (n > 3) { n = 0 } else { f = f * 2 }
  if (digitalRead(B) == LOW) { toggle(O) }
}
`;

test('attachInterrupt takes the interrupt of the pin and a function that returns nothing', () => {
  const a = exportFirmware(ISR, 'arduino', {});
  assert.ok(a.ok);
  assert.match(a.text, /attachInterrupt\(digitalPinToInterrupt\(B\), count, FALLING\)/);
  assert.doesNotMatch(a.text, /attachInterrupt\s*\(digitalRead/);
  assert.match(a.text, /static void count\(void\) \{/);
  const h = exportFirmware(ISR, 'stm32', {});
  assert.ok(h.ok);
  assert.doesNotMatch(h.text, /attachInterrupt/);
  assert.match(h.text, /EXTI line of B/);
});

test('a block on one line ends its last statement with a semicolon', () => {
  const a = exportFirmware(ISR, 'arduino', {});
  assert.match(a.text, /if \(n > 3\) \{ n = 0; \} else \{ f = f \* 2; \}/);
  assert.match(a.text, /\{ digitalWrite\(O, !digitalRead\(O\)\); \}/);
});

test('int variables stay integers and the STM32 file defines HIGH and LOW', () => {
  const a = exportFirmware(ISR, 'arduino', {});
  assert.match(a.text, /static int32_t n = 0;/);
  assert.match(a.text, /static float f = 0;/);
  const h = exportFirmware(`pin O = PA5 out
loop { digitalWrite(O, HIGH); delay(5) }
`, 'stm32', {});
  assert.match(h.text, /#define HIGH 1/);
  assert.match(h.text, /#define LOW 0/);
});

test('an every block first runs one period after the start, as in the simulation', () => {
  const a = exportFirmware(`pin O = PA5 out
every(2ms) { toggle(O) }
loop { }
`, 'arduino', {});
  assert.match(a.text, /static uint32_t next0 = 2000;/);
});

test('two-word types (unsigned long) are declared once, and const int ledPin = 13 is the Arduino pin', () => {
  const code = `const int ledPin = 13;
int ledState = LOW;
unsigned long previousMillis = 0;
const long interval = 2;
void setup() { pinMode(ledPin, OUTPUT); }
void loop() {
  unsigned long currentMillis = millis();
  if (currentMillis - previousMillis >= interval) {
    previousMillis = currentMillis;
    digitalWrite(ledPin, ledState);
  }
}
`;
  const a = exportFirmware(code, 'arduino', {});
  assert.ok(a.ok);
  assert.match(a.text, /#define ledPin 13/);
  assert.match(a.text, /static uint32_t previousMillis = 0;/);
  assert.match(a.text, /static uint32_t currentMillis = 0;/);
  assert.doesNotMatch(a.text, /static [a-z0-9_]+ long\b/);
  assert.doesNotMatch(a.text, /^\s*(unsigned )?long [a-zA-Z]/m);
});

test('the STM32 file defines each pin name as the id that read_adc and set_pwm_duty take', () => {
  const h = exportFirmware('pin VS = PA0 analog 12bit\npin GATE = PA8 pwm 100kHz\nevery(50us) { duty(GATE, volts(VS) / 3.3) }\n', 'stm32', {});
  assert.ok(h.ok);
  assert.match(h.text, /#define VS 0 /);
  assert.match(h.text, /#define GATE 1 /);
  assert.match(h.text, /set_pwm_duty\(GATE, /);
});

test('Serial.print leaves the line open, Serial.println ends it, Serial.flush writes nothing', () => {
  const code = 'pin O = PA5 out\nloop {\n  Serial.print("T="); Serial.print(21.5); Serial.println(" C"); Serial.println(); Serial.flush()\n}\n';
  const a = exportFirmware(code, 'arduino', {});
  assert.ok(a.ok);
  assert.doesNotMatch(a.text, /Serial\.print\("T="\); Serial\.println\(\)/);
  assert.match(a.text, /Serial\.print\(" C"\); Serial\.println\(\);/);
  assert.doesNotMatch(a.text, /flush/);
  const h = exportFirmware(code, 'stm32', {});
  assert.match(h.text, /printf\("%s"/);
  assert.match(h.text, /printf\("%s\\n"/);
  assert.match(h.text, /printf\("\\n"\);/);
});

// HN2 (1.0.0 hunt): what the exported file does must be what the program does
test('x++ and x-- on a line of their own get their semicolon', () => {
  const code = 'let n = 0\nconst LED = PA5\nsetup { pinMode(LED, OUTPUT) }\nloop {\n  n++\n  n--\n  n += 2\n}\n';
  for (const kind of ['arduino', 'stm32']) {
    const r = exportFirmware(code, kind, {});
    assert.ok(r.ok);
    assert.match(r.text, /n \+\+;/);
    assert.match(r.text, /n --;/);
    assert.doesNotMatch(r.text, /n (\+\+|--)\s*$/m);
  }
});

test('a statement that ends in a /* note */ still gets its semicolon', () => {
  const r = exportFirmware('pin FAN = PA8 pwm 25kHz\nsetup { pwm(FAN, 25kHz, 0.4) }\nloop { delay(10) }\n', 'arduino', {});
  assert.ok(r.ok);
  assert.match(r.text, /analogWrite\(FAN, duty_FAN \* 255\)\);\s*\/\* Arduino fixes/);
});

test('statements at the top level of the program run once at the start of setup', () => {
  const code = 'pin BTN = PB0 in pullup\nlet n = 0\nn = 5\nattachInterrupt(BTN, isr, CHANGE)\nfn isr() { n++ }\nloop { delay(10) }\n';
  const a = exportFirmware(code, 'arduino', {});
  assert.ok(a.ok);
  assert.match(a.text, /n = 5;/);
  assert.match(a.text, /attachInterrupt\(digitalPinToInterrupt\(BTN\), isr, CHANGE\)/);
});

test('Serial.begin keeps the baud rate of the program', () => {
  const r = exportFirmware('setup { Serial.begin(9600) }\nloop { Serial.println("hi")\n delay(100) }\n', 'arduino', {});
  assert.ok(r.ok);
  assert.match(r.text, /Serial\.begin\(9600\);/);
  assert.doesNotMatch(r.text, /115200/);
});

test('the ADC resolution of the program reaches the sketch and the scaling', () => {
  const r = exportFirmware('analogReadResolution(10)\npin A = PA0 analog\nloop { Serial.println(volts(A))\n delay(5) }\n', 'arduino', { vdd: 5 });
  assert.ok(r.ok);
  assert.match(r.text, /analogReadResolution\(10\);/);
  assert.match(r.text, /analogRead\(A\) \* 5 \/ 1023\.0/);
  const d = exportFirmware('pin A = PA0 analog\nloop { Serial.println(volts(A))\n delay(5) }\n', 'stm32', {});
  assert.ok(d.ok);
  assert.match(d.text, /read_adc\(A\) \* 3\.3 \/ 4095\.0/);
});
