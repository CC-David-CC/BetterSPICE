// J6 group F: the modules of the ports in this group (see index.ts).
import type { Mod } from './index';
import * as board from './board';
import * as sensors from './sensors';

export const MODS: Mod[] = [board, sensors];
