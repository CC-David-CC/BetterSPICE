// J4 group A: the modules of the ports in this group (see index.ts).
import type { Mod } from './index';
import * as sw from './sw';
import * as leds from './leds';
import * as pll from './pll';
import * as xo from './xo';

export const MODS: Mod[] = [sw, leds, pll, xo];
