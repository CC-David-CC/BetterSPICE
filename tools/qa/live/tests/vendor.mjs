// LV-VS6: every example with a vendor part (a subckt / a part with a model library): the live view names each such part
// it leaves open or approximates (a load diag with the part, E_MODEL / W_LIVE_GENERIC or another code), never silent.
// The live vs Simulate difference of these circuits is expected (Simulate runs the vendor model in ngspice): LV-ID2
// still runs them, against WASM Simulate, which takes the same stand-ins.
// LV-VS1 (stand-ins in a test circuit against the vendor model in ngspice) is not built yet: see the WP2 report.
import { examples, readText, short, check, loadWasm } from '../lib.mjs';

const vendorParts = doc => doc.parts.filter(p => p.type === 'subckt' || (p.p && p.p.model && (p.p.lib || p.p.modelId)));

export function items() {
  return [{ kind: 'vs6', files: examples().filter(f => vendorParts(JSON.parse(readText(f))).length) }];
}

export async function run(it) {
  const m = await loadWasm();
  const res = [];
  for (const f of it.files) {
    const json = readText(f); const doc = JSON.parse(json); const vp = vendorParts(doc);
    let e; try { e = new m.Engine(json); } catch (err) { res.push(check(`LV-VS6:${short(f)}`, true, `live refuses the circuit: ${String(err.message).slice(0, 160)}`)); continue; }
    const diags = e.diags() || []; e.free();
    const named = id => diags.filter(d => (d.parts || []).includes(id) || new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(d.message || ''));
    const silent = vp.filter(p => !named(p.id).length);
    const said = vp.filter(p => named(p.id).length).map(p => `${p.id} ${p.p?.model ?? ''}: ${[...new Set(named(p.id).map(d => d.code))].join(',')}`);
    const open = vp.filter(p => named(p.id).some(d => d.code === 'E_MODEL')).length;
    res.push(check(`LV-VS6:${short(f)}`, !silent.length, silent.length ? `silent about ${silent.map(p => `${p.id} (${p.p?.model ?? p.type})`).join(', ')}` : `${vp.length} vendor parts named (${open} left open, D15): ${said.join(' | ')}`));
  }
  return res;
}
