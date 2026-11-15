// J4 group D: the modules of the ports in this group (see index.ts): servo and stepper.
import type { Mod } from './index';
import * as servo from './servo';
import * as stepper from './stepper';

export const MODS: Mod[] = [servo, stepper];
