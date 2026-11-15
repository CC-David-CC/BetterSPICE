// Not ported yet (J2 in progress): no types registered.
import type { BscPart } from '../../types';
import type { DevCtor } from './index';

export const DEVICES: Record<string, DevCtor> = {};
export const DISCRETE: string[] = [];
export function dcGroups(_part: BscPart): number[][] | null { return null; }
