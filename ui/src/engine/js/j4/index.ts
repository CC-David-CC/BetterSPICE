// The part types J4 ported to the JS live engine (the switches, LED arrays and seven-segment displays, pfd, divider, xo,
// darr, the rectifier bridge, gatedrv, the sensor modules, can, chip, servo, stepper, hbridge2), each in a file of its
// own. The ports are listed in four group files (reg-a.ts to reg-d.ts), so the porting work could go on in
// parallel without two people editing the same lines. JsEngine looks a type up in devices.ts DEVICES first, then in J2's,
// J1's and this registry; the DC groups (the floating-net check and the weak nets, as the Rust part's dc_info) and the
// discrete types (the parts whose accept runs at the DC point) come from here as well.
import type { BscPart } from '../../types';
import type { Dev } from '../devices';
import { MODS as A } from './reg-a';
import { MODS as B } from './reg-b';
import { MODS as C } from './reg-c';
import { MODS as D } from './reg-d';

export type DevCtor = new (part: BscPart, n: number[]) => Dev;
export interface Mod { DEVICES: Record<string, DevCtor>; DISCRETE: string[]; dcGroups(part: BscPart): number[][] | null }
const MODS: Mod[] = [...A, ...B, ...C, ...D];

export const J4_DEVICES: Record<string, DevCtor> = Object.assign({}, ...MODS.map(m => m.DEVICES));
/** the types whose accept runs at the DC point (JsEngine DISCRETE) */
export const J4_DISCRETE: string[] = MODS.flatMap(m => m.DISCRETE);
/** the pins that conduct at DC of a type ported here (-1 = ground), null for any other type */
export function j4DcGroups(part: BscPart): number[][] | null {
  if (!(part.type in J4_DEVICES)) return null;
  for (const m of MODS) { const g = m.dcGroups(part); if (g) return g; }
  return null;
}
