// Vendor-chip helper for the "Vendor-chip regulators" examples: places a real vendor controller model from the model library
// as a `subckt` part. _vendor.json (written by tools/validate-examples/vendor-pick.py from the catalog) holds the model name, the
// library file, its source and the catalog id; `pins` lists the chip's pins in the order of the vendor's .subckt line.
import fs from 'node:fs';
const V = JSON.parse(fs.readFileSync(new URL('./_vendor.json', import.meta.url), 'utf8'));

/** The live view's stand-ins for vendor models (p.equiv, devices/subckt.rs): Simulate keeps running the vendor model, the live
 *  view runs these, and says so (W_LIVE_GENERIC with the `how`). Fitted to the vendor model in ngspice (beta D15, report
 *  .claude/agent-reports/p3-f9-live-leftovers.md); LV-VS1 in tools/qa/live checks them against it. The averaged TI models have none. */
export const STANDIN = {
  uc3843: {"type":"uc384x","pins":[0,1,2,3,4,5,6,7],"approx":true,"p":{"uvlo_on":8.5,"uvlo_off":7.9,"iq_off":0.0002,"iq_on":0.0106,"vz":34,"rz":22,"vref":4.994,"ref_rout":0.28,"ref_ilim":0.1,"ref_roff":480,"ref_lnr":0.00025,"ref_vnom":12,"ea_gm":5,"ea_rout":25000.0,"ea_cout":5e-12,"ea_isrc":0.001,"ea_isink":0.006,"ea_vhi":6,"ea_vlo":0.7,"ea_ratio":0.5,"cs_off":1.3,"cs_gain":3,"cs_max":1.0,"tpd":2.1e-07,"td_on":5.1e-08,"osc_hi":2.6,"osc_lo":0.9,"idis":0.0083,"osc_td":0,"vser":1.2,"ron_hi":2,"ron_lo":6,"roff_hi":100000.0,"roff_lo":300000.0,"out_tr":2e-08,"osc_tau":4.545e-08,"osc_tau_off":4.545e-08},"how":"a UC384x controller with the vendor model's numbers (UVLO 8.5 / 7.9 V, 5 V reference with 0.25 mV/V line regulation, RT/CT oscillator 2.6 / 0.9 V with 8.3 mA discharge and its 45 ns lag, current sense (COMP - 1.3 V) / 3 up to 1 V, 10.6 mA supply current, the output 51 ns after the discharge and 210 ns after the current trip), output and inductor currents within 0.5 %, the flyback's bias supply within 1.5 % and the switching frequency within 0.3 % of it in the boost, SEPIC and flyback examples, the PFC output within 0.2 %"},
  TL431_G: {"type":"vref","variant":"shunt","pins":[0,1,2],"approx":true,"p":{"v":2.49635,"zka":0.337},"how":"a TL431 shunt reference fitted to the vendor model (2.4964 V, 0.337 ohm), within 1.3 mV from 0.5 to 27 mA"},
  SFH615A_4: {"type":"opto","variant":"transistor","pins":[0,1,2,3],"approx":true,"p":{"ctr":1.91,"vf":1.101,"if_test":0.01,"ctr_exp":-0.16},"how":"a phototransistor optocoupler fitted to the vendor model (CTR 191 % at 10 mA, scaled by (IF / 10 mA)^-0.16, VF 1.10 V), CTR within 5 % from 1 to 16 mA"},
};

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
    pinout: pins.map(p => `${p[0]}:${p[2]}`).join(' '), ...rest, ...(STANDIN[mpn] && !accurateOnly && rest.equiv === undefined ? { equiv: STANDIN[mpn] } : {}),
  });
}
export const vendor = V;
