// J4 group B: the modules of the ports in this group (see index.ts).
import type { Mod } from './index';
import * as darr from './darr';
import * as network from './network';
import * as gatedrv from './gatedrv';
import * as module_ from './module';
import * as hbridge from './hbridge';

export const MODS: Mod[] = [darr, network, gatedrv, module_, hbridge];
