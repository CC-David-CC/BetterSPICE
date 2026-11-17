// Starting state of the LC Advanced view: a parallel tank at 5 MHz (10 uH, 100 pF) with the datasheet-style part
// figures the model needs (inductor Q, SRF, DCR, tolerance; capacitor DF, ESL, dielectric).
export const defaultsLC = (): any => ({
  tab: 'tank',
  head: { topo: 'parallel', solve: 'f' },
  v: { l: 10e-6, c: 100e-12, f: 5e6, cs: 2e-12 },
  ind: { tol: 5, q: 50, dcr: 0.3, srf: 60e6, tc: 100, irat: 0.5 },
  cap: { tol: 2, diel: 'c0g', df: 0.1, esl: 0.6e-9, vr: 50 },
  ckt: { mode: 'parallel', rs: 10e3, rl: 10e3, vs: 1, bw: 300e3, tmin: -20, tmax: 70 },
});
