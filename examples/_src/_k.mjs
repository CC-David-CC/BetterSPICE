// Shared helpers for the 3x-*.mjs analog / power example sources (net-label style, see _n.mjs).
import { sch } from './_n.mjs';
export { sch };

export const TAU = 2 * Math.PI;
/** sim block: dt, stop (s), vRange, optional live speed (sim seconds per second). */
export const SIM = (dt, stop, vRange, speed, extra = {}) => ({ dt, speed: speed ?? stop / 12, vRange, simulate: { stop, maxStep: dt * 2 }, ...extra });
/** Two series sine sources between node `inn` and ground: f1/a1 on the bottom, f2/a2 on top. Uses cells (col,row) and (col,row-1). */
export function twoTone(S, inn, col, row, f1, a1, f2, a2, mid = 'MIDT') {
  S.V('V1', 'vsin', mid, 0, { amp: a1, freq: f1 }, col, row);
  S.V('V2', 'vsin', inn, mid, { amp: a2, freq: f2 }, col, row - 1);
}
/** Ideal op-amp (3-pin, internal +-15 V rails) and a handful of reusable parameter sets. */
export const OP = { gain: 1e6, gbw: 1e7, slew: 1e7, rail: 0, rout: 10 };
export const OP5 = { gain: 1e5, gbw: 1e6, slew: 5e5, rail: 0.1 };
export const TL = { gain: 2e5, gbw: 3e6, slew: 1.3e7, rail: 1.5, iq: 1.4e-3, rout: 100 };
export const Q3904 = { is: 6.734e-15, bf: 200, br: 0.7371, vaf: 74, cje: 4.5e-12, cjc: 3.6e-12 };
export const Q3906 = { is: 1.41e-15, bf: 180, br: 4.977, vaf: 18.7, cje: 8.06e-12, cjc: 4.95e-12 };
export const Q2N2222 = { is: 1.4e-14, bf: 255, br: 6, vaf: 75, cje: 2.2e-11, cjc: 7.3e-12 };
export const QTIP = { is: 1e-12, bf: 50, vaf: 100 };
export const D4148 = { is: 2.52e-9, n: 1.752, rs: 0.568, bv: 100, cj0: 4e-12 };
export const D4007 = { is: 7e-9, n: 1.98, rs: 0.042, bv: 1000, cj0: 2.6e-11 };
export const D5819 = { is: 1e-5, n: 1.1, rs: 0.05, bv: 40, cj0: 1.1e-10 };
export const SKY = { is: 3e-5, n: 1.1, rs: 0.03, bv: 60, cj0: 1.1e-10 };
export const zen = (vz, rz = 5) => ({ is: 1e-14, n: 1.5, rs: rz, bv: vz, ibv: 5e-3 });
export const NM = { vto: 3, kp: 8, lambda: 0.01, bodyDiode: 1, cgs: 1.5e-9, cgd: 1.5e-10 };       // IRF540-like power N-MOS
export const NML = { vto: 1.5, kp: 11.4, lambda: 0.01, bodyDiode: 1, cgs: 1.5e-9, cgd: 1.5e-10 }; // IRLZ44N logic-level
export const PM = { vto: -3, kp: 6, lambda: 0.02, bodyDiode: 1, cgs: 1.5e-9, cgd: 2e-10 };        // IRF9540-like power P-MOS
export const NS = { vto: 1.3, kp: 0.2, lambda: 0.02, cgs: 2.1e-11, cgd: 6e-12 };                  // BSS138 small N-MOS
export const PS = { vto: -1.5, kp: 0.15, lambda: 0.02, cgs: 2e-11, cgd: 6e-12 };                  // small P-MOS
export const J2N = { vto: -2, beta: 1.3e-3, lambda: 2e-3 };                                         // 2N5457-like N-JFET

/** Logarithmic ticks helper for text. */
export const eng = (x) => {
  const u = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
  for (const [m, s] of u) if (Math.abs(x) >= m * 0.9999) return +(x / m).toPrecision(3) + s;
  return String(x);
};
