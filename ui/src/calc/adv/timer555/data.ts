// Data of the 555 Advanced view: the chip presets (NE555 SLFS022K, TLC555 SLFS043K, LMC555 SNAS558, ICM7555) and the
// starting state. Values marked in `star` are not in the current datasheet (assumed). Small on purpose: the def imports it.

export interface Chip { name: string; tech: 'bipolar' | 'CMOS'; vmin: number; vmax: number; ith: number; ithT: number; ron: number; td: number; errA: number; errM: number; tcA: number; tcM: number; svA: number; svM: number; fmax: number; iq: number; roh: number; idis: number; theta: number; cpd: number; errKind: 'typ' | 'max'; star: string[] }
export const CHIPS: Record<string, Chip> = {
  ne555: { name: 'NE555', tech: 'bipolar', vmin: 4.5, vmax: 16, ith: 250e-9, ithT: 30e-9, ron: 19, td: 100e-9, errA: 2.25, errM: 1, tcA: 150, tcM: 50, svA: 0.3, svM: 0.1, fmax: 100e3, iq: 3e-3, roh: 0, idis: 8e-3, theta: 125, cpd: 0, errKind: 'typ', star: ['td', 'err'] },
  tlc555: { name: 'TLC555', tech: 'CMOS', vmin: 2, vmax: 15, ith: 75e-12, ithT: 10e-12, ron: 6, td: 100e-9, errA: 1, errM: 1, tcA: 75, tcM: 75, svA: 0.1, svM: 0.1, fmax: 1.2e6, iq: 180e-6, roh: 200, idis: 10e-3, theta: 125, cpd: 115e-12, errKind: 'typ', star: ['td', 'err', 'tc'] },
  lmc555: { name: 'LMC555', tech: 'CMOS', vmin: 1.5, vmax: 15, ith: 10e-12, ithT: 10e-12, ron: 30, td: 100e-9, errA: 9, errM: 9, tcA: 75, tcM: 75, svA: 0.3, svM: 0.3, fmax: 3e6, iq: 150e-6, roh: 150, idis: 10e-3, theta: 125, cpd: 0, errKind: 'max', star: ['ron', 'roh'] },
  icm7555: { name: 'ICM7555', tech: 'CMOS', vmin: 2, vmax: 18, ith: 10e-9, ithT: 10e-9, ron: 20, td: 100e-9, errA: 2, errM: 2, tcA: 150, tcM: 150, svA: 0.3, svM: 0.3, fmax: 500e3, iq: 40e-6, roh: 150, idis: 10e-3, theta: 125, cpd: 0, errKind: 'typ', star: ['ron', 'td', 'err', 'tc', 'sv', 'roh'] },
};

export const defaults555 = (): any => {
  const s: any = {
    tab: 'design',
    head: { mode: 'astable', chip: 'ne555', net: 'plain', how: 'target' },
    t: { f: 1000, duty: 60, width: 10e-3, acc: 10, cm: 'auto' },
    p: { ra: 2870, rb: 5760, r: 90.9e3, c: 100e-9, rtol: 1, ctol: 5, rtc: 100, diel: 'film', leak: 0, ser: 'E96', vd: 0.65, vdtc: -2e-3 },
    sup: { vmin: 4.5, vnom: 5, vmax: 5.5, tmin: -20, tnom: 25, tmax: 70 },
    chip: {},
    out: { iload: 10e-3, vohMin: 3.5, trigW: 100e-6, trigP: 50e-3 },
  };
  chipLoad(s);
  return s;
};
/** load the chip's datasheet values into the editable chip group (and the electrolytic leakage) */
export function chipLoad(s: any) {
  const c = CHIPS[s.head.chip], mono = s.head.mode === 'mono';
  Object.assign(s.chip, { ith: c.ith, ron: c.ron, td: c.td, err: mono ? c.errM : c.errA, tc: mono ? c.tcM : c.tcA, sv: mono ? c.svM : c.svA, fmax: c.fmax, iq: c.iq, roh: c.roh, theta: c.theta });
  if (s.p.diel === 'elec') s.p.leak = Math.max(3, 0.01 * s.p.c * 1e6 * 16);
}

