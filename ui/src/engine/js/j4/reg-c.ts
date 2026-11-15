// J4 group C: the modules of the ports in this group (see index.ts): can, chip.
import type { Mod } from './index';
import * as can from './can';
import * as chip from './chip';

export const MODS: Mod[] = [can, chip];
