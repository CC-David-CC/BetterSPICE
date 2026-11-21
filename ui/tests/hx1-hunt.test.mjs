// Hunt HX1 (1.0.0, schematic editor, labels, panels): regression tests for the bugs it fixed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const here = path.dirname(fileURLToPath(import.meta.url));
// a minimal browser for modules that touch window / document / storage when they load (the library's catalog.ts)
const noop = () => {};
const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'style' ? {} : stub()), apply: () => stub(), set: () => true });
if (!globalThis.window) {
  globalThis.window = globalThis;
  Object.assign(globalThis, { addEventListener: noop, removeEventListener: noop, document: stub(), localStorage: { getItem: () => null, setItem: noop, removeItem: noop }, sessionStorage: { getItem: () => null, setItem: noop }, matchMedia: () => ({ matches: false, addEventListener: noop }), requestAnimationFrame: noop, location: { search: '', href: 'http://localhost/', hash: '', pathname: '/', origin: 'http://localhost' } });
}
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
// the app modules loaded here leave timers running (the catalog loader): end the process once the tests are done
after(async () => { await vite.close(); setTimeout(() => process.exit(), 500).unref(); });
const load = f => vite.ssrLoadModule(f);
const plain = s => s.replace(/[\u2060\s]+/g, ' ').trim();

// HX1-1: a capacitor or inductor saved without its value runs the engine's default (1 µF, 1 mH: passive_x.rs, passive.rs),
// which the canvas label and the Inspector show; the Measurements row showed the palette's placing default (10 µF, 10 mH).
test('HX1-1 Measurements shows the value that runs for a part without one', async () => {
  const { valueOf } = await load('/src/panels/measurements/valueOf.ts');
  const { valueText } = await load('/src/editor/geometry.ts');
  for (const [type, want] of [['cap', '1 µF'], ['ind', '1 mH'], ['res', '1 kΩ'], ['vdc', '5 V']]) {
    const part = { id: 'X1', type, pins: [[0, 0], [4, 0]], p: {} };
    assert.equal(plain(valueOf(part)), want, type);
    assert.equal(plain(valueOf(part)), plain(valueText(part)), type + ' against the canvas label');
  }
  assert.equal(plain(valueOf({ id: 'C1', type: 'cap', p: { c: 4.7e-6 } })), '4.7 µF');
});

// HX1-2: the library search found 284 models for "10uF" and none for "10µF" (the app writes values with µ); "µA741"
// found the UA741 models only through the typo pass. The micro sign (µ, μ) now searches as the u it is typed as.
test('HX1-2 library search: µ, μ and u find the same models', async () => {
  const cat = await load('/src/panels/library/catalog.ts');
  const saved = cat.models.peek();
  try {
    cat.models.value = [
      { mpn: 'GRM21BR61E106KA73', desc: 'Ceramic capacitor 10uF 25V X5R 0805', mfr: 'Murata', dialect: 'SPICE', type: 'cap' },
      { mpn: 'C0805X106', desc: 'MLCC 10 µF 16 V', mfr: 'Kemet', dialect: 'SPICE', type: 'cap' },
      { mpn: 'UA741', desc: 'Op-amp', mfr: 'TI', dialect: 'PSpice', type: 'opamp' },
      { mpn: 'µA709', desc: 'Op-amp', mfr: 'Fairchild', dialect: 'SPICE', type: 'opamp' },
    ].map(cat.normalise);
    const hits = q => cat.filterModels(q, null, ['All']).map(m => m.mpn);
    assert.deepEqual(hits('10µF'), hits('10uF'));
    assert.deepEqual(hits('10μF'), hits('10uF'));
    assert.deepEqual(hits('10uF'), ['GRM21BR61E106KA73']);
    assert.deepEqual(hits('10 µF'), hits('10 uF'));
    assert.ok(hits('10 µF').includes('C0805X106'));
    assert.equal(hits('µA741')[0], 'UA741');
    assert.equal(hits('ua709')[0], 'µA709');
  } finally { cat.models.value = saved; }
});
