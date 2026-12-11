// The numeric fields of xfmr_wdg (inspector and All parameters), apart from the windings, which XfmrEditor edits.
// Pure data (no UI imports): params.ts lists them under PARAMS.xfmr_wdg.
import type { ParamDef } from './params';

const P = (key: string, label: string, unit: string, def: number | string, extra: Partial<ParamDef> = {}): ParamDef => ({ key, label, unit, def, ...extra });
const core = (p: { p?: Record<string, unknown> }): string => { const c = String(p.p?.core ?? 'lp').trim().toLowerCase(); return c === 'al' || c === 'geom' ? c : 'lp'; };

export const XFMR_PARAMS: ParamDef[] = [
  P('lp', 'Open-circuit inductance Lp', 'H', 1e-3, { main: true, when: p => core(p) === 'lp', note: 'Measured on winding 1, others open.' }),
  P('al', 'Inductance factor AL', 'H', 1e-6, { main: true, when: p => core(p) === 'al', note: 'L = AL·N² of winding 1. 1 µH = 1000 nH/N².' }),
  P('le', 'Magnetic path length le', 'm', 0.035, { main: true, when: p => core(p) === 'geom' }),
  P('mur', 'Relative permeability μr', '', 2300, { when: p => core(p) === 'geom' }),
  P('lg', 'Air gap lg', 'm', 0, { when: p => core(p) === 'geom', note: 'Total air gap in the flux path. A centre-leg gap counts once.' }),
  P('fringe', 'Gap fringing factor', '', 1, { when: p => core(p) === 'geom', note: 'Multiplies the gap area. 1 = no fringing.' }),
  P('ae', 'Core area Ae', 'm²', 25e-6, { note: 'Needed for saturation (Bsat·Ae) and the flux density readouts.' }),
  P('k', 'Coupling k', '', 0.999, { note: 'Leakage of a winding with no own value, from k.' }),
  P('sat', 'Saturation', '', 1, { options: ['0', '1'], note: 'Needs Bsat and Ae. Above Bsat the inductance drops and the current spikes.' }),
  P('bsat', 'Saturation flux density Bsat', 'T', 0.3),
  P('lsat', 'Saturated inductance', '', 0.02, { note: 'Fraction of the unsaturated inductance that is left when the core is saturated.' }),
  P('knee', 'Knee sharpness', '', 4, { note: '1 = soft, 40 = hard corner.' }),
  P('rc', 'Core-loss resistance Rc', 'Ω', 0, { unset: 'none', note: 'Across winding 1, parallel to the magnetising inductance. Or give a loss figure below.' }),
  P('pv', 'Core loss Pv', 'W/m³', 0, { unset: 'none', note: 'Core loss resistance at the frequency and flux density below.' }),
  P('pv_f', 'Pv at frequency', 'Hz', 100e3, { unset: 'none' }),
  P('pv_b', 'Pv at peak flux density', 'T', 0.1, { unset: 'none' }),
  P('temp', 'Copper temperature', '°C', 20),
  P('calc_mode', 'Assumed drive', '', 'unipolar', { options: ['unipolar', 'bipolar', 'sine'], note: 'Drive for the calculated readouts only. unipolar: flyback, forward. bipolar: push-pull, bridge. sine: peak V.' }),
  P('calc_v', 'Assumed voltage on winding 1', 'V', 12),
  P('calc_f', 'Assumed frequency', 'Hz', 100e3),
  P('calc_d', 'Assumed duty', '', 0.4),
  P('calc_i', 'Assumed current in winding 1', 'A', 1, { note: 'For the leakage energy ½·Llk·I².' }),
];
