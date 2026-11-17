// Starting state of the reactance Advanced view (the inductor, like the Simple view): a 100 nF 0603 X7R 16 V capacitor at 1 MHz and 3.3 V, an inductor
// with its SRF and Rp, and a second 1 nF capacitor for the parallel pair. ESL typical per case from vendor impedance data
// (Murata SimSurfing, KEMET K-SIM, TDK SEAT).
export const ESLPKG: Record<string, number> = { '0402': 0.4e-9, '0603': 0.6e-9, '0805': 0.8e-9, '1206': 1.1e-9, Radial: 5e-9 };
export const PKG_ORDER = ['0402', '0603', '0805', '1206', 'Radial'];
export const defaultsReact = (): any => ({
  tab: 'z',
  head: { part: 'L', find: 'x' },
  v: { f: 1e6, c: 100e-9, l: 10e-6, x: 1.5915 },
  cap: { pkg: '0603', esr: 0.02, esl: 0.6e-9, mnt: 0.5e-9, diel: 'x7r', vr: 16, vdc: 3.3, n: 1 },
  ind: { dcr: 0.1, srf: 30e6, rp: 20e3 },
  two: { on: 'c2', c: 1e-9, esr: 0.15, esl: 0.4e-9, zt: 2 },
});
