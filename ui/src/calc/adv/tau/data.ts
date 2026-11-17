// Starting state of the time constant Advanced view (RC step with the real capacitor, L / R coil with turn-off clamps).
export const defaultsTau = (): any => ({
  tab: 'curve',
  head: { ckt: 'RC', ev: 'charge' },
  p: { r: 10e3, rs: 50, c: 1e-6, rtol: 1, ctol: 10, rtc: 100, diel: 'x7r', pkg: '0603', vr: 16, rleak: 100e6 },
  d: { v0: 0, v1: 5, pct: 90, bits: 12, tav: 100e-3, vthMin: 2.0, vthTyp: 2.5, vthMax: 3.0, imax: 20e-3, prat: 0.1, tmin: -20, tmax: 70 },
  l: { l: 0.5, ltol: 15, dcr: 400, rext: 0, vs: 12, clamp: 'diode', vd: 0.8, vz: 24, roff: 1000, irel: 10, ipick: 75, vsw: 40, tmin: -20, tmax: 70, trel: 5e-3 },
});
