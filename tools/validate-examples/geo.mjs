// Prints body and pin offsets of device symbols: node tools/validate-examples/geo.mjs type[:variant[:{json params}]] ...
import { geometry, pinNames } from './lib/devices.mjs';
const specs = process.argv.slice(2);
for (const s of specs) {
  const i1 = s.indexOf(':'), i2 = i1 < 0 ? -1 : s.indexOf(':', i1 + 1); const type = i1 < 0 ? s : s.slice(0, i1), variant = i1 < 0 ? '' : s.slice(i1 + 1, i2 < 0 ? undefined : i2), pj = i2 < 0 ? '' : s.slice(i2 + 1);
  const part = { type, variant: variant || undefined, p: pj ? JSON.parse(pj) : {} };
  const g = geometry(part); const n = pinNames(part);
  if (!g) { console.log(s, 'none'); continue; }
  console.log(s, 'body', JSON.stringify(g.body), g.two ? 'two' : n.map((nm, i) => `${nm}(${g.pins[i]})`).join(' '));
}
