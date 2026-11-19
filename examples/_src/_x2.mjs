// EX2 helper: withLay as in _lay.mjs, plus per-part position offsets that nudge the automatic placement: the OFF environment
// variable ({"U1": [dx, dy], ...}, used by the layout search) or, for a slug, examples/_src/_x2-offsets.json (the result of a
// search, kept so a rebuild gives the same sheet). Keys are part ids, an LED by its id without the R.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Lay } from './_lay.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const baked = existsSync(join(here, '_x2-offsets.json')) ? JSON.parse(readFileSync(join(here, '_x2-offsets.json'), 'utf8')) : {};

export function withLay2(def) {
  return (meta, fn) => def({ ...meta, lay: true }, c => {
    const off = process.env.OFF ? JSON.parse(process.env.OFF) : (baked[meta.slug] || {});
    const mv = (id, p) => { const o = off[id] || off[id.replace(/^R(?=D)/, '')]; return o ? [p[0] + o[0], p[1] + o[1]] : p; };
    const L = new Lay(c);
    if (Object.keys(off).length) {
      const sym = L.sym.bind(L), two = L.two.bind(L);
      L.sym = (id, type, origin, ...r) => sym(id, type, mv(id, origin), ...r);
      L.two = (id, type, a, ...r) => two(id, type, mv(id, a), ...r);
    }
    fn(L, c); L.done();
  });
}
