// The Advanced op-amp stage's state and its defaults (kept apart from the model so the calculator list stays light).
export interface OpampState {
  mode: 'inv' | 'noninv' | 'diff'; rsrc: 'target' | 'typed'; intype: 'cmos' | 'bipolar'; dist: string; band: 'signal' | 'full';
  gain: number; rfAbout: number; series: string; r1: number; rf: number; rtol: number; tcr: number; trk: 'discrete' | 'network'; trkppm: number; rcomp: number;
  vinPk: number; vdc: number; fmax: number; rs: number; rl: number; cl: number; riso: number; cf: number;
  vp: number; vn: number; vref: number; dvs: number; tmin: number; tmax: number; errMax: number; fL: number;
  gbw: number; a0db: number; pm: number; sr: number; vos: number; tcvos: number; ib: number; ios: number; en: number; fce: number; inn: number;
  swHi: number; swLo: number; icmLo: number; icmHi: number; ro: number; isc: number; cmrr: number; psrr: number; cin: number;
  /** a library part in use (catalog id), its basis (estimated maximum or model typical), its Ib at the hot end (0: none
   *  measured) and its total supply rating (0: unknown) */
  part: string | null; partMpn: string | null; basis: 'max' | 'typ'; ibHot: number; vmax: number;
  /** the picker's own state */
  pick: { open: boolean; sel: string | null; auto: boolean; gbwMin: number; srMin: number; swMax: number; iqMax: number; intype: 'any' | 'cmos' | 'bipolar'; vend: Record<string, boolean>; hideOver: boolean; hideFail: boolean; place: boolean };
  tab?: string;
}
export const defaults = (): OpampState => ({
  mode: 'noninv', rsrc: 'target', intype: 'cmos', dist: 'gauss', band: 'signal',
  gain: 10, rfAbout: 10e3, series: 'E96', r1: 1.1e3, rf: 9.9e3, rtol: 0.1, tcr: 10, trk: 'discrete', trkppm: 5, rcomp: 0,
  vinPk: 0.25, vdc: 0, fmax: 100e3, rs: 1e3, rl: 2e3, cl: 1e-9, riso: 0, cf: 0,
  vp: 5, vn: -5, vref: 0, dvs: 0.25, tmin: -40, tmax: 85, errMax: 10e-3, fL: 0.1,
  gbw: 10e6, a0db: 110, pm: 60, sr: 8e6, vos: 150e-6, tcvos: 1e-6, ib: 10e-12, ios: 5e-12, en: 8e-9, fce: 100, inn: 2e-15,
  swHi: 0.1, swLo: 0.1, icmLo: -0.1, icmHi: 1.2, ro: 100, isc: 40e-3, cmrr: 100, psrr: 100, cin: 5e-12,
  part: null, partMpn: null, basis: 'max', ibHot: 0, vmax: 0,
  pick: { open: false, sel: null, auto: true, gbwMin: 7e6, srMin: 2e6, swMax: 2.4, iqMax: 5e-3, intype: 'any', vend: { TI: true, ADI: true, Renesas: true, Other: true }, hideOver: false, hideFail: false, place: false },
  tab: 'design',
});
