// The numeric fields of xfmr_wdg (inspector and All parameters), apart from the windings, which XfmrEditor edits.
// Pure data (no UI imports): params.ts lists them under PARAMS.xfmr_wdg.
import type { ParamDef } from './params';

const P = (key: string, label: string, unit: string, def: number | string, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, unit, def, ...extra });
const core = (p: { p?: Record<string, unknown> }): string => { const c = String(p.p?.core ?? 'lp').trim().toLowerCase(); return c === 'al' || c === 'geom' ? c : 'lp'; };

export const XFMR_PARAMS: ParamDef[] = [
  P('lp', 'Open-circuit inductance Lp', 'H', 1e-3, { main: true, when: p => core(p) === 'lp', note: 'Measured on winding 1 with the others open. The magnetising inductance is k·Lp (or Lp minus its own leakage).' }),
  P('al', 'Inductance factor AL', 'H', 1e-6, { main: true, when: p => core(p) === 'al', note: 'L = AL·N² of winding 1. 1 µH = 1000 nH/N².' }),
  P('le', 'Magnetic path length le', 'm', 0.035, { main: true, when: p => core(p) === 'geom' }),
  P('mur', 'Relative permeability μr', '', 2300, { when: p => core(p) === 'geom' }),
  P('lg', 'Air gap lg', 'm', 0, { when: p => core(p) === 'geom', note: 'Total gap in the flux path (a centre-leg gap counts once). L = N² / (le/(μ0 μr Ae) + lg/(μ0 Ae)).' }),
  P('fringe', 'Gap fringing factor', '', 1, { when: p => core(p) === 'geom', note: 'Multiplies the gap area; 1 = no fringing.' }),
  P('ae', 'Core area Ae', 'm²', 25e-6, { note: 'Needed for saturation (Bsat·Ae) and the flux density readouts.' }),
  P('k', 'Coupling k', '', 0.999, { note: 'Leakage of a winding without its own value: Lm·(1−k)/k, referred to that winding.' }),
  P('sat', 'Saturation', '', 1, { options: ['0', '1'], note: 'Needs Bsat and Ae. The core flux cannot pass Bsat·Ae; beyond it the inductance drops and the magnetising current spikes.' }),
  P('bsat', 'Saturation flux density Bsat', 'T', 0.3),
  P('lsat', 'Saturated inductance', '', 0.02, { note: 'Fraction of the unsaturated inductance that is left when the core is saturated.' }),
  P('knee', 'Knee sharpness', '', 4, { note: '1 = soft, 40 = hard corner.' }),
  P('rc', 'Core-loss resistance Rc', 'Ω', 0, { unset: 'none', note: 'In parallel with the magnetising inductance, across winding 1. Or give a datasheet loss figure below.' }),
  P('pv', 'Core loss Pv', 'W/m³', 0, { unset: 'none', note: 'At the frequency and flux density below: Rc = Vrms² / (Pv·Ae·le), Vrms of a sine of that peak B.' }),
  P('pv_f', 'Pv at frequency', 'Hz', 100e3, { unset: 'none' }),
  P('pv_b', 'Pv at peak flux density', 'T', 0.1, { unset: 'none' }),
  P('temp', 'Copper temperature', '°C', 20),
  P('calc_mode', 'Assumed drive', '', 'unipolar', { options: ['unipolar', 'bipolar', 'sine'], note: 'For the calculated readouts only, not from the simulation. unipolar = flyback / forward (V for D/f); bipolar = push-pull / bridge (±V, D of each half period); sine = peak V.' }),
  P('calc_v', 'Assumed voltage on winding 1', 'V', 12),
  P('calc_f', 'Assumed frequency', 'Hz', 100e3),
  P('calc_d', 'Assumed duty', '', 0.4),
  P('calc_i', 'Assumed current in winding 1', 'A', 1, { note: 'For the leakage energy ½·Llk·I².' }),
];
