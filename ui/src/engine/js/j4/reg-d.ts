// J4 group D: the modules of the ports in this group (see index.ts): servo, stepper, hbridge2 and stepdrv.
import type { Mod } from './index';
import * as servo from './servo';
import * as stepper from './stepper';
import * as hbridge2 from './hbridge2';

export const MODS: Mod[] = [servo, stepper, hbridge2];
