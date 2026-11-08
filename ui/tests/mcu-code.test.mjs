// Run: node --test ui/tests/mcu-code.test.mjs
// The editor-side mirror of the MCU language detection and pin scan (ui/src/editor/symbols/mcu-code.ts). The same cases are
// in crates/bs-engine/tests/mcu_arduino.rs and crates/bs-engine/src/devices/ext/mcu_syntax.rs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { detectLang, mcuSpecs, boardAlias, presetBindings, needsLowering, didYouMean } = await import('../src/editor/symbols/mcu-code.ts');

test('a word in a comment or a string never switches the language', () => {
  assert.equal(detectLang('// fn foo(x) is not used\npin LED out\nloop\n  LED toggle\n  wait 1ms\nend\n'), 'mcu');
  assert.equal(detectLang('pin LED out\nprint "fn foo("\nloop\n  wait 1ms\nend\n'), 'mcu');
  assert.equal(detectLang('/* fn step(s, t, ain) */\npin LED out\n'), 'mcu');
});

test('legacy Rhai programs stay Rhai, user functions in the MCU language are MCU', () => {
  assert.equal(detectLang('fn init(s) { }\nfn step(s, t, ain) {\n  dout(0, true);\n}\n'), 'rhai');
  assert.equal(detectLang('fn helper(x) { x * 2 }\nfn step(s, t, ain) { pwm(0, 1e5, helper(0.2)); }\n'), 'rhai');
  assert.equal(detectLang('fn go(x) { x }\n'), 'rhai');
  assert.equal(detectLang('pin LED out\nfn blinkOnce() {\n  toggle(LED)\n}\nloop { blinkOnce(); delay(5ms) }\n'), 'mcu');
  assert.equal(detectLang('fn clamp01(x) { return clamp(x, 0, 1) }\nloop { digitalWrite(PA1, clamp01(0.3)) }\n'), 'mcu');
});

test('the tag wins', () => {
  assert.equal(detectLang('pin LED out\nloop\nend\n', 'rhai'), 'rhai');
  assert.equal(detectLang('fn init(s) { }\nfn step(s, t, ain) { }\n', 'mcu'), 'mcu');
  assert.equal(detectLang('fn init(s) { }\nfn step(s, t, ain) { }\n', 'auto'), 'rhai');
});

test('old style programs are left alone, new style needs lowering', () => {
  assert.equal(needsLowering('pin LED out\npin BTN in pullup\nloop\n  if BTN is low\n    LED on\n  else\n    LED off\n  end\n  wait 10ms\nend\n'), false);
  assert.equal(needsLowering('pin LED out\nloop\n  LED on\n  digitalWrite(LED, 1)\nend\n'), true);
});

test('pins in order of appearance, with aliases and roles', () => {
  const p = mcuSpecs('pin A = PA0 analog\nloop {\n  digitalWrite(B, 1 +\n}\n');
  assert.deepEqual(p.map(x => [x.name, x.side, x.phys]), [['A', 'l', 'PA0'], ['B', 'r', undefined]]);
  const q = mcuSpecs('loop {\n  a = analogRead(AIN)\n  digitalWrite(OUT1, a > 100)\n  if (digitalRead(BTN) == LOW) pwm(FAN, 20kHz, 0.5)\n}\nconst LED = PA5\nsetup { pinMode(LED, OUTPUT); pinMode(IN2, INPUT_PULLUP) }\n');
  assert.deepEqual(q.map(x => x.name), ['AIN', 'OUT1', 'BTN', 'FAN', 'LED', 'IN2']);
  assert.equal(q.map(x => x.side).join(''), 'lrlrrl');
  assert.equal(q[4].phys, 'PA5');
  assert.deepEqual(mcuSpecs('pin LED out\nbus U uart TX RX 9600 # c\nbus S spi SCK MOSI MISO CS\n').map(x => x.name), ['LED', 'TX', 'RX', 'SCK', 'MOSI', 'MISO', 'CS']);
});

test('the three programs of the research report give their pins', () => {
  const buck = 'const DIVIDER = 4.0\npin VOUT_SENSE = PA0 analog 12bit\npin GATE       = PA8 pwm 100kHz\nlet target = 5.0\nevery(50us) {\n  let vout = volts(VOUT_SENSE) * DIVIDER\n}\n';
  assert.deepEqual(mcuSpecs(buck).map(x => [x.name, x.side, x.phys, x.role]), [['VOUT_SENSE', 'l', 'PA0', 'analog'], ['GATE', 'r', 'PA8', 'pwm']]);
  const fan = 'pin BTN = PB0 in pullup\npin FAN = PA8 pwm 25kHz\nlet level = 0\non(BTN, FALLING, debounce: 20ms) { level = 1 }\n';
  assert.deepEqual(mcuSpecs(fan).map(x => x.name), ['BTN', 'FAN']);
  const blink = 'const LED = PA5\nsetup { pinMode(LED, OUTPUT) }\nloop {\n  digitalWrite(LED, HIGH); delay(500ms)\n}\n';
  assert.deepEqual(mcuSpecs(blink).map(x => [x.name, x.phys, x.role]), [['LED', 'PA5', 'out']]);
});

test('board names of the preset chips', () => {
  assert.equal(boardAlias('atmega328p_tqfp32', 'D13'), 'PB5');
  assert.equal(boardAlias('atmega328p_tqfp32', 'A0'), 'PC0');
  assert.equal(boardAlias('atmega328p_tqfp32', 'D2'), 'PD2');
  assert.equal(boardAlias('attiny85_dip8', 'A0'), 'PB5');
  assert.equal(boardAlias('stm32f103c8_lqfp48', 'A3'), 'PA3');
  assert.equal(boardAlias('stm32f103c8_lqfp48', 'LED_BUILTIN'), 'PC13');
  assert.equal(boardAlias('atmega328p_tqfp32', 'Q9'), undefined);
});

test('a program binds to the chip pins of a preset', () => {
  const chip = ['PB5', 'PC0', 'PB0'];
  const m = presetBindings('atmega328p_tqfp32', chip, mcuSpecs('pin LED = D13 out\npin POT = A0 analog\npin BTN = PB0 in\n'));
  assert.equal(m.get('PB5').name, 'LED');
  assert.equal(m.get('PC0').name, 'POT');
  assert.equal(m.get('PB0').name, 'BTN');
});

test('did you mean', () => {
  assert.equal(didYouMean('LDE', ['LED', 'BTN']), 'LED');
  assert.equal(didYouMean('digitalWrit', ['digitalWrite', 'delay']), 'digitalWrite');
  assert.equal(didYouMean('zzzz', ['LED']), undefined);
});

// Hunt 3 (2026-11-08): the same answers as the engine for tricky programs
test('a program of functions and a new-style loop stays in the MCU language, a Rhai one does not', async () => {
  const M = await import('../src/editor/symbols/mcu-code.ts');
  assert.equal(M.detectLang('fn half(x) { return x / 2 }\nloop {\n  duty(P, half(0.2))\n  delay(1ms)\n}\n'), 'mcu');
  assert.equal(M.detectLang('fn half(x) { return x / 2 }\non(B, RISING) { n++ }\n'), 'mcu');
  assert.equal(M.detectLang('fn init(s) { }\nfn step(s, t, ain) { }\n'), 'rhai');
  assert.equal(M.detectLang('fn helper(x) { x * 2 }\n// loop {\n'), 'rhai');
});

test('7%3 is a remainder, 50% a percentage, and a character constant is its code', async () => {
  const M = await import('../src/editor/symbols/mcu-code.ts');
  assert.deepEqual(M.lexMcu('x = 7%3').map(t => t.s), ['x', '=', '7', '%', '3']);
  assert.deepEqual(M.lexMcu('duty(P, 50%)').map(t => t.s), ['duty', '(', 'P', ',', '50%', ')']);
  assert.deepEqual(M.lexMcu("c = 'A' + '\n'").map(t => t.s), ['c', '=', '65', '+', '10']);
  // a bad character in a program with braces is still a new-style program
  assert.equal(M.needsLowering('loop {\n  x = 5 @ 3\n}\n'), true);
});
