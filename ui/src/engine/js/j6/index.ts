// The part types J6 ported to the JS live engine (the last ones it could not run: subckt, the thyristors and surge parts,
// opto, ssr, the signal blocks, the analog front ends, the interface chips, the power parts, the board parts and the
// sensors), each in a file of its own. The ports are listed in six group files (reg-a.ts to reg-f.ts), so the work could go
// on in parallel without two people editing the same lines. JsEngine looks a type up in devices.ts DEVICES first, then in
// J2's, J1's, J4's and this registry; the DC groups (the floating-net check and the weak nets, as the Rust part's dc_info)
// and the discrete types (the parts whose accept runs at the DC point) come from here as well.
import type { BscPart } from '../../types';
import type { Dev } from '../devices';
import { J4_DEVICES } from '../j4';
import { routeChip } from './chipx';
import { DEVICES as CORE } from '../devices';
import { routeTline } from './tline';
import { MODS as A } from './reg-a';
import { MODS as B } from './reg-b';
import { MODS as C } from './reg-c';
import { MODS as D } from './reg-d';
import { MODS as E } from './reg-e';
import { MODS as F } from './reg-f';

export type DevCtor = new (part: BscPart, n: number[]) => Dev;
export interface Mod { DEVICES: Record<string, DevCtor>; DISCRETE: string[]; dcGroups(part: BscPart): number[][] | null }
const MODS: Mod[] = [...A, ...B, ...C, ...D, ...E, ...F];

export const J6_DEVICES: Record<string, DevCtor> = Object.assign({}, ...MODS.map(m => m.DEVICES));
/** the types whose J4 model a J6 port extends: chip, whose variants usb_uart, i2c_dev and spi_dev run as chipx.ts (ic.rs Chip
 *  hands them to chip_uart.rs and chip_reg.rs), the other variants as j4/chip.ts; tline, whose geometry variants and lossy
 *  lines run as tline.ts (tline.rs TLine with tline_geom.rs), the ideal lossless line as devices.ts TLine */
export const J6_OVERRIDE: Record<string, DevCtor> = { chip: routeChip(J4_DEVICES.chip), tline: routeTline(CORE.tline) };
/** the types whose accept runs at the DC point (JsEngine DISCRETE) */
export const J6_DISCRETE: string[] = MODS.flatMap(m => m.DISCRETE);
/** the pins that conduct at DC of a type ported here (-1 = ground), null for any other type */
export function j6DcGroups(part: BscPart): number[][] | null {
  if (!(part.type in J6_DEVICES)) return null;
  for (const m of MODS) { const g = m.dcGroups(part); if (g) return g; }
  return null;
}
