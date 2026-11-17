// The Advanced (active) filter's state and its defaults (kept apart from the model so the calculator list stays light).
export interface FilterState {
  pass: 'low' | 'high'; topo: 'sk' | 'mfb'; apx: 'butter' | 'bessel' | 'cheb'; ripple: number; cnorm: 'edge' | '3db'; n: number;
  fc: number; gain: number; fstop: number; astop: number; vpk: number;
  rlevel: number; rser: string; cser: string; rtol: number; ctol: number; dist: string;
  gbw: number; a0db: number; sr: number; ro: number;
  tab?: string;
}
export const defaults = (): FilterState => ({
  pass: 'low', topo: 'sk', apx: 'butter', ripple: 0.5, cnorm: 'edge', n: 4, fc: 1e3, gain: 1, fstop: 3e3, astop: 30, vpk: 1,
  rlevel: 10e3, rser: 'E96', cser: 'E12', rtol: 1, ctol: 5, dist: 'gauss', gbw: 1e6, a0db: 100, sr: 0.5e6, ro: 50, tab: 'design',
});
