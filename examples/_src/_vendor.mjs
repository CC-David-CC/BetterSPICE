// Vendor-chip helper for the "Vendor-chip regulators" examples: places a real vendor controller model from the model library
// as a `subckt` part. _vendor.json (written by tools/validate-examples/vendor-pick.py from the catalog) holds the model name, the
// library file, its source and the catalog id; `pins` lists the chip's pins in the order of the vendor's .subckt line.
import fs from 'node:fs';
const V = JSON.parse(fs.readFileSync(new URL('./_vendor.json', import.meta.url), 'utf8'));

/** chip(S, id, mpn, col, row, [[pinName, net, side], ...], extra, orientation): pins in the vendor's subckt order. */
export function chip(S, id, mpn, col, row, pins, extra = {}, ori = 'r') {
  // extra.accurateOnly: leave out the catalog id, so the live view finds no stored stand-in (a generic loading model of an
  // averaged model would draw nonsense) and says "accurate-only" while Simulate still runs the model from lib / libSource
  const { accurateOnly, ...rest } = extra;
  const v = V[mpn];
  if (!v) throw new Error(`no vendor entry for ${mpn}: run tools/validate-examples/vendor-pick.py ${mpn}`);
  if (pins.length !== v.pins.length) throw new Error(`${mpn}: ${pins.length} pins given, the model has ${v.pins.length}`);
  return S.p(id, 'subckt', col, row, ori, pins.map(p => p[1]), {
    title: mpn.replace(/_TRANS$/, ''), model: v.model, lib: v.lib, libSource: v.libSource, ...(accurateOnly ? {} : { modelId: v.modelId }),
    pinout: pins.map(p => `${p[0]}:${p[2]}`).join(' '), ...rest,
  });
}
export const vendor = V;
