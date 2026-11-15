// The part types J2 and J3 ported to the JS live engine (mcu, display, ctrl, fsm, dac, lut, ws2812, tline_diff), each in a
// file of its own so the shared registry in devices.ts stays as it was. JsEngine looks a type up in devices.ts DEVICES
// first, then here; the DC groups (for the floating-net check and the weak nets) and the discrete types (the parts
// whose accept runs at the DC point) come from here as well.
import type { BscPart } from '../../types';
import type { Dev } from '../devices';
import * as mcu from './mcu';
import * as display from './display';
import * as fsm from './fsm';
import * as dac from './dac';
import * as ws2812 from './ws2812';
import * as tlineDiff from './tlinediff';
import { CtrlRs } from './ctrl';

export type DevCtor = new (part: BscPart, n: number[]) => Dev;
interface Mod { DEVICES: Record<string, DevCtor>; DISCRETE: string[]; dcGroups(part: BscPart): number[][] | null }
const MODS: Mod[] = [mcu, display, fsm, dac, ws2812, tlineDiff];

export const J2_DEVICES: Record<string, DevCtor> = Object.assign({}, ...MODS.map(m => m.DEVICES));
/** the types whose devices.ts model a J2 port replaces: ctrl as ctrl.rs runs it (j2/ctrl.ts; devices.ts Ctrl started its
 *  PWM at t = 0 and took a new duty at once, where ctrl.rs takes it at the next period) */
export const J2_OVERRIDE: Record<string, DevCtor> = { ctrl: CtrlRs };
/** the types whose accept runs at the DC point (JsEngine DISCRETE) */
export const J2_DISCRETE: string[] = MODS.flatMap(m => m.DISCRETE);
/** the pins that conduct at DC of a type ported here (-1 = ground), null for any other type */
export function j2DcGroups(part: BscPart): number[][] | null {
  if (!(part.type in J2_DEVICES)) return null;
  for (const m of MODS) { const g = m.dcGroups(part); if (g) return g; }
  return null;
}
