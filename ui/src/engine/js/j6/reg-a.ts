// J6 group A: the modules of the ports in this group (see index.ts).
import type { Mod } from './index';
import * as uc384x from './uc384x';
import * as subckt from './subckt';
import * as tline from './tline';

export const MODS: Mod[] = [uc384x, subckt, tline];
