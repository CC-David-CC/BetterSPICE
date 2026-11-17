// The Advanced divider's state and its defaults (kept apart from the model so the calculator list stays light).
export interface DividerState {
  mode: 'pick' | 'typed'; load: 'none' | 'res' | 'adc'; trk: 'discrete' | 'network'; pick: number;
  vinMin: number; vinNom: number; vinMax: number; vabs: number; voutT: number; rtot: number;
  series: string; tol: number; tcr: number; trkppm: number; tmin: number; tmax: number; pkg: string; r1: number; r2: number; rl: number; errMax: number;
  iqMax: number; bits: number; vfs: number; ileak: number; cs: number; rsw: number; tacq: number; fsamp: number; cf: number; cstart: 'zero' | 'keep'; vclamp: number; iinj: number; dist: string;
  tab?: string;
}
export const defaults = (): DividerState => ({
  mode: 'pick', load: 'adc', trk: 'discrete', pick: 0, vinMin: 10.8, vinNom: 12, vinMax: 13.2, vabs: 36, voutT: 2.5, rtot: 50e3,
  series: 'E96', tol: 0.1, tcr: 25, trkppm: 5, tmin: -40, tmax: 85, pkg: '0603', r1: 39.2e3, r2: 10.2e3, rl: 1e6, errMax: 1,
  iqMax: 300e-6, bits: 12, vfs: 3.3, ileak: 0.1e-6, cs: 5e-12, rsw: 1e3, tacq: 1.5e-6, fsamp: 10e3, cf: 100e-9, cstart: 'zero', vclamp: 3.6, iinj: 5e-3, dist: 'gauss', tab: 'design',
});
