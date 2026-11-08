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
  assert.match(r.text, /vout = \(analogRead\(VOUT_SENSE\) \* 3\.3 \/ 1023\.0\) \* DIVIDER;/);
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
  assert.match(r.error, /Arduino style/);
});

test('garbage never throws', () => {
  for (const c of ['loop {', '}}}', 'every( {', 'on(BTN {', 'pin\nLED', 'fn f( {', 'let', '"abc', 'setup { pinMode(', 'x = y % ', '% %']) {
    for (const k of ['arduino', 'stm32']) assert.doesNotThrow(() => exportFirmware(c, k), c);
  }
});
