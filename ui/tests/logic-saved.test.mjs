// Logic analyser decoders saved in the circuit file as `logic.decoders` (ui/src/logic/saved.ts).
// Run: node --test ui/tests/logic-saved.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
register('./ts-hooks.mjs', import.meta.url);
const L = await import('../src/logic/saved.ts');
const D = await import('../src/logic/decoders.ts');

let n = 0;
const id = () => 'x' + ++n;

test('decoders round-trip through the file form: ids dropped, only the settings of their kind kept', () => {
  const cfgs = [
    { id: 'd1', kind: 'uart', ch: { line: 'U1.out0' }, uart: { ...D.UART_DEFAULT, baud: 9600, parity: 'odd' }, spi: { ...D.SPI_DEFAULT } },
    { id: 'd2', kind: 'i2c', ch: { scl: 'SCL', sda: 'SDA' }, uart: { ...D.UART_DEFAULT }, spi: { ...D.SPI_DEFAULT } },
    { id: 'd3', kind: 'spi', ch: { clk: 'U1.out1', mosi: 'U1.out2', miso: '', cs: 'U1.out0' }, uart: { ...D.UART_DEFAULT }, spi: { ...D.SPI_DEFAULT, cpha: 1, bits: 16 } },
  ];
  const saved = L.decodersToDoc(cfgs);
  assert.deepEqual(saved, [
    { kind: 'uart', ch: { line: 'U1.out0' }, uart: { baud: 9600, bits: 8, parity: 'odd', stop: 1, invert: false, msbFirst: false } },
    { kind: 'i2c', ch: { scl: 'SCL', sda: 'SDA' } },
    { kind: 'spi', ch: { clk: 'U1.out1', mosi: 'U1.out2', cs: 'U1.out0' }, spi: { cpol: 0, cpha: 1, bits: 16, msbFirst: true, csActiveLow: true } },
  ]);
  // through JSON, as a saved .bsc
  const back = L.decodersFromDoc(JSON.parse(JSON.stringify({ decoders: saved })), id);
  assert.deepEqual(back.map(({ id: _, ...c }) => c), cfgs.map(({ id: _, ...c }) => c));
  assert.equal(new Set(back.map(c => c.id)).size, 3);
});

test('a hand-written or partial logic value loads with defaults, and junk is skipped', () => {
  const back = L.decodersFromDoc({ decoders: [
    { kind: 'uart', ch: { line: 'TX' }, uart: { baud: 9600 } },
    { kind: 'can', ch: {} }, null, 7, 'uart',
    { kind: 'spi', ch: { clk: 5 }, spi: { bits: 99, cpol: 3 } },
    { kind: 'uart', uart: { bits: 12, parity: 'mark', stop: 3, baud: -1, invert: 'yes' } },
  ] }, id);
  assert.equal(back.length, 3);
  assert.deepEqual(back[0].uart, { ...D.UART_DEFAULT, baud: 9600 });
  assert.deepEqual(back[1].ch, { clk: '', mosi: '', miso: '', cs: '' });
  assert.equal(back[1].spi.bits, 32); assert.equal(back[1].spi.cpol, 0);
  assert.deepEqual(back[2].ch, { line: '' });
  assert.deepEqual(back[2].uart, D.UART_DEFAULT);
  for (const bad of [undefined, null, 3, [], { decoders: 'x' }, { decoders: {} }]) assert.deepEqual(L.decodersFromDoc(bad, id), []);
});

test('logicWithDecoders keeps other keys of the logic value and drops the key when nothing is left', () => {
  const c = { id: 'd1', kind: 'uart', ch: { line: 'TX' }, uart: { ...D.UART_DEFAULT }, spi: { ...D.SPI_DEFAULT } };
  assert.deepEqual(L.logicWithDecoders(undefined, [c]), { decoders: L.decodersToDoc([c]) });
  assert.deepEqual(L.logicWithDecoders({ later: 1, decoders: [] }, [c]), { later: 1, decoders: L.decodersToDoc([c]) });
  assert.equal(L.logicWithDecoders({ decoders: [{ kind: 'uart' }] }, []), undefined);
  assert.equal(L.logicWithDecoders(undefined, []), undefined);
  assert.deepEqual(L.logicWithDecoders({ later: 1, decoders: [{ kind: 'uart' }] }, []), { later: 1 });
});

test('the serial examples carry decoders that load, on channels of their own parts or logic probes', () => {
  const files = ['interface/uart-transmit-8n1-ctrl.bsc', 'interface/i2c-master-write-byte.bsc', 'interface/spi-master-mode0-byte.bsc',
    'digital-control/mcu-uart-two-mcus.bsc', 'digital-control/mcu-i2c-oled.bsc'];
  // (mcu-i2c-rtc-clock has none: at its 0.5 s/s the live view samples the nets every 8 us, too coarse for 100 kHz I2C)
  for (const f of files) {
    const doc = JSON.parse(readFileSync(new URL('../../examples/' + f, import.meta.url), 'utf8'));
    const decs = L.decodersFromDoc(doc.logic, id);
    assert.ok(decs.length >= 1, `${f} has no decoder`);
    assert.equal(decs.length, doc.logic.decoders.length, `${f}: a saved decoder did not load`);
    const parts = new Set(doc.parts.map(p => p.id)), probes = new Set(doc.probes.filter(p => p.logic).map(p => p.label));
    for (const d of decs) for (const [role, ch] of Object.entries(d.ch)) {
      if (!ch) continue;
      assert.ok(probes.has(ch) || parts.has(ch.split('.')[0]), `${f}: ${d.kind} ${role} channel ${ch} is neither a part's channel nor a logic probe`);
    }
  }
});
