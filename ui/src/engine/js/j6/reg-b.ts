// J6 group B: the modules of the ports in this group (see index.ts).
import type { Mod } from './index';
import * as prot from './prot';
import * as ssr from './ssr';
import * as opto from './opto';
import * as lamp from './lamp';
import * as igbt from './igbt';

export const MODS: Mod[] = [prot, ssr, opto, lamp, igbt];
