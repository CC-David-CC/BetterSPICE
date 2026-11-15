// J6 group D: the modules of the ports in this group (see index.ts).
import type { Mod } from './index';
import * as audio from './audio';
import * as iface from './iface';
import * as csa from './csa';
import * as chipx from './chipx';

export const MODS: Mod[] = [audio, iface, csa, chipx];
