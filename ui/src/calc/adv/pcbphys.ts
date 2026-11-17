// Shared physics and formatting of the PCB Advanced views (trace, via, impedance, wire), ported from the approved mockup
// the design mockup (the reference implementation). Pure: no DOM, no Preact.
import { eng, pct, clamp, verdict } from './plot';

export { eng, pct, clamp, verdict };
export const MU0 = 4e-7 * Math.PI, C0 = 299792458, ETA0 = 376.730313668, RHO = 1.724e-8, TCU = 0.00393, KCU = 385, CVCU = 3.45e6, MIL = 25.4e-6;

export const n3 = (v: number, d = 3) => (isFinite(v) ? String(+v.toPrecision(d)).replace(/^-/, '−') : '–');
export const mm = (v: number, d = 3) => `${n3(v * 1e3, d)} mm`;
export const um = (v: number) => `${n3(v * 1e6, 3)} µm`;
export const degC = (v: number) => (isFinite(v) ? `${v.toFixed(0)} °C` : '–');
export const mil = (v: number) => `${n3(v / 25.4e-6, 3)} mil`;

/** copper resistivity at T (°C) */
export const rhoT = (T: number) => RHO * (1 + TCU * (T - 20));
export const skinDepth = (f: number, rho = RHO) => Math.sqrt(rho / (Math.PI * f * MU0));
/** adiabatic short-circuit constant of copper, IEC 60949: k = 226 sqrt(ln((234.5 + Tf) / (234.5 + Ti))), I² t = k² S² (S in
 *  mm²). With Tf = 1083 °C it is the Onderdonk melting equation. */
export const kAdi = (Ti: number, Tf: number) => 226 * Math.sqrt(Math.max(0, Math.log((234.5 + Tf) / (234.5 + Ti))));
/** bisection: f(m) > 0 moves lo up (f falls with m). log: geometric midpoint */
export const bisect = (f: (x: number) => number, lo: number, hi: number, n = 80, log = false) => {
  for (let i = 0; i < n; i++) { const m = log ? Math.sqrt(lo * hi) : (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; }
  return log ? Math.sqrt(lo * hi) : (lo + hi) / 2;
};
export type V3 = 'ok' | 'warn' | 'bad';
export type ChkRow = { label: string; value: string; limit: string; st: V3 | 'info'; margin: string };
