// Starting state of the LC Advanced view: a series circuit like the Simple view (the first opening takes only values the user changed
// there), 10 uH and 100 pF at 5 MHz with the datasheet-style part
// figures the model needs (inductor Q, SRF, DCR, tolerance; capacitor DF, ESL, dielectric).
export const defaultsLC = (): any => ({
  tab: 'tank',
  head: { topo: 'series', solve: 'f' },
  v: { l: 10e-6, c: 100e-12, f: 5e6, cs: 2e-12 },
  ind: { tol: 5, q: 50, dcr: 0.3, srf: 60e6, tc: 100, irat: 0.5 },
  cap: { tol: 2, diel: 'c0g', df: 0.1, esl: 0.6e-9, vr: 50 },
  ckt: { mode: 'series', rs: 50, rl: 50, vs: 1, bw: 1.5e6, tmin: -20, tmax: 70 },
});
