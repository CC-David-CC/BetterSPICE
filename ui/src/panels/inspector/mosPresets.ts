// "Set from rating" (GateCapsHint.tsx): an N-channel MOSFET's VDMOS values for a voltage and current class, each fitted to
// one named datasheet (Ciss, Coss, Crss at the datasheet bias, Rds(on), threshold, body diode, gate charge), so the
// capacitances, the on-resistance and the gate charge belong to the same real part. Checked with the datasheet gate-charge
// test in the engine and in ngspice (docs/DEVICES.md "Generic MOSFET and IGBT defaults"). Pure: the test loads it.

export interface MosPreset {
  id: string;
  /** the menu's words: the class */
  label: string;
  /** the datasheet the values come from */
  part: string;
  /** the symbol variant the preset belongs on (power, gan, sic) */
  variant: 'power' | 'gan' | 'sic';
  p: Record<string, number>;
}

export const MOS_PRESETS: MosPreset[] = [
  // AO3400A (Alpha and Omega, SOT-23): Ciss 630, Coss 75, Crss 50 pF at 15 V; Qg 6, Qgs 1.3, Qgd 1.8 nC at 4.5 V, 15 V,
  // 5.7 A; Rds(on) 18 / 19 / 24 mOhm typ at 10 / 4.5 / 2.5 V; Vth 1.05 V; RG 3 Ohm; VSD 0.7 V at 1 A; Qrr 2.6 nC.
  // Model: 18 / 22 / 32 mOhm, Qg 5.5, Qgd 1.8 nC.
  { id: '30v5a', label: '30 V 5 A', part: 'AO3400A', variant: 'power', p: {
    vdmos: 1, vto: 1, kp: 40, lambda: 0.01, rd: 0.01, rs: 0.005, rg: 3,
    cgs: 5.8e-10, cgdmin: 2e-11, cgdmax: 3.95e-10, a: 0.32, is: 1e-12, cjo: 1.11e-10, vj: 0.8, m: 0.5, tt: 5e-10 } },
  // FQP30N06L (onsemi, TO-220, logic level, 60 V 32 A): Ciss 800, Coss 270, Crss 50 pF at 25 V; Qg 15, Qgs 3.5, Qgd 8.5 nC
  // at 5 V, 48 V, 32 A; Rds(on) 27 / 35 mOhm typ at 10 / 5 V; Vth 1 to 2.5 V; Qrr 90 nC at 32 A.
  // Model: 25 / 37 mOhm, Qg 15.0, Qgd 9.2 nC.
  { id: '60v30a', label: '60 V 30 A', part: 'FQP30N06L', variant: 'power', p: {
    vdmos: 1, vto: 1.7, kp: 16, lambda: 0.01, rd: 0.012, rs: 0.006, rg: 1.5,
    cgs: 7.5e-10, cgdmin: 2e-11, cgdmax: 1.81e-9, a: 0.93, is: 1e-12, cjo: 1.25e-9, vj: 0.8, m: 0.5, tt: 3e-9 } },
  // IRF3710 (Infineon, TO-220, 100 V 57 A): Ciss 3130, Coss 410, Crss 72 pF at 25 V; Qg 130, Qgs 26, Qgd 43 nC max at 10 V,
  // 80 V, 28 A; Rds(on) 23 mOhm max at 10 V; Vth 2 to 4 V; gfs 32 S at 28 A; Qrr 670 nC at 28 A.
  // Model: 20 mOhm, gm 32 S at 28 A, Qg 101, Qgd 28.5 nC (typical, under the maximum).
  { id: '100v50a', label: '100 V 50 A', part: 'IRF3710', variant: 'power', p: {
    vdmos: 1, vto: 3, kp: 18, lambda: 0.01, rd: 0.008, rs: 0.004, rg: 1.5,
    cgs: 3.06e-9, cgdmin: 4e-11, cgdmax: 6.5e-9, a: 3.14, is: 1e-12, cjo: 1.92e-9, vj: 0.8, m: 0.5, tt: 2.4e-8 } },
  // C3M0060065D (Wolfspeed, 650 V 37 A, 29 A at 100 C): the SiC symbol's own fit (editor/symbols/catalog.ts MOS_SIC_N).
  { id: '650vsic30a', label: '650 V SiC 30 A', part: 'C3M0060065D', variant: 'sic', p: {
    vdmos: 1, vto: 2.3, kp: 0.5, mtriode: 4, rd: 0.012, rs: 0.005, rg: 3,
    cgs: 1.01e-9, cgdmin: 6e-12, cgdmax: 1.2e-9, a: 0.25, is: 1e-25, n: 3.2, cjo: 6e-10, vj: 3, m: 0.4, tt: 5e-9 } },
  // EPC2204 (EPC, 100 V 29 A eGaN): Ciss 644, Coss 304, Crss 2.3 pF at 50 V; Qg 5.7, Qgs 1.8, Qgd 0.8 nC at 5 V, 50 V,
  // 16 A; RG 0.4 Ohm; 4.4 mOhm typ at 5 V. The GaN symbol's EPC2045 fit scaled to these values; no body diode (it conducts
  // backwards through the channel). Model: Qg 4.7, Qgd 0.78 nC.
  { id: '100vgan30a', label: '100 V GaN 30 A', part: 'EPC2204', variant: 'gan', p: {
    vdmos: 1, vto: 1.4, kp: 41, mtriode: 2, rd: 0.00077, rs: 0.00023, rg: 0.4,
    cgs: 6.4e-10, cgdmin: 1e-12, cgdmax: 2e-10, a: 0.63, is: 1e-28, n: 2, cjo: 8.4e-10, vj: 5, m: 0.38 } },
];

/** Keys a preset may leave behind from another class or from a level-1 model: cleared when a preset is set. */
const CLEAR = ['cgd', 'bodyDiode', 'level', 'rds_on', 'lambda', 'mtriode', 'n', 'tt', 'bv', 'rb', 'ksubthres', 'subshift', 'theta', 'rq', 'vq', 'rds'];

/** The ops that give part `id` the preset: the symbol variant first (its own preset swap), then every preset key, and
 *  null for the keys of another class it would keep. One applyOps call: one undo step. */
export function presetOps(id: string, part: { variant?: string; p?: Record<string, unknown> }, pr: MosPreset): { op: 'set'; id: string; key: string; value: unknown }[] {
  const ops: { op: 'set'; id: string; key: string; value: unknown }[] = [];
  if (part.variant !== pr.variant) ops.push({ op: 'set', id, key: 'variant', value: pr.variant });
  for (const [k, v] of Object.entries(pr.p)) ops.push({ op: 'set', id, key: k, value: v });
  for (const k of CLEAR) if (!(k in pr.p)) ops.push({ op: 'set', id, key: k, value: null });
  return ops;
}

/** The preset whose values the part has now (the menu shows it, so the arrow keys step on from it), or undefined. */
export function presetOf(part: { p?: Record<string, unknown> }): MosPreset | undefined {
  const num = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : 0);
  return MOS_PRESETS.find(x => Object.entries(x.p).every(([k, v]) => num(part.p?.[k]) === v));
}

/** Whether a part gets the menu: an N-channel MOSFET without a vendor model (the presets are N-channel parts). */
export const presetsFor = (part: { type: string; p?: Record<string, unknown> }) => part.type === 'nmos' && !(typeof part.p?.model === 'string' && part.p.model);
