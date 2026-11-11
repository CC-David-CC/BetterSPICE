// Potentiometer resistances as the engine computes them (bs-engine devices/passive.rs pot_split): the track splits
// at the wiper into r·f(pos) (A to wiper) and r·(1 − f(pos)) (wiper to B), each plus the end resistance r_end.
import type { BscPart } from './types';
import { engv, partNum } from './format';

/** Taper f(pos): linear, log (audio A) or reverse log (C), as in the engine. */
function taper(variant: string | undefined, pos: number): number {
  const log = (x: number) => (10 ** (2 * x) - 1) / 99;
  return variant === 'log' ? log(pos) : variant === 'rlog' ? 1 - log(1 - pos) : pos;
}

/** A–wiper and wiper–B resistance in ohms. */
export function potSplit(part: Pick<BscPart, 'variant' | 'p'>): { ra: number; rb: number } {
  const p = part.p || {};
  // (text values as the engine reads them: a file's "10k" was NaN here and the label showed "– / –")
  const r = partNum(p.r, 1e4), pos = Math.min(1, Math.max(0, partNum(p.pos, 0.5)));
  const rEnd = Math.max(0, partNum(p.r_end, 0.005 * r));
  const f = taper(part.variant, pos);
  return { ra: Math.max(1e-3, r * f + rEnd), rb: Math.max(1e-3, r * (1 - f) + rEnd) };
}

/** Value label: the resistance in use (rheostat) or both sides of the wiper. */
export function potText(part: Pick<BscPart, 'variant' | 'p'>): string {
  const { ra, rb } = potSplit(part);
  return part.variant === 'rheostat' ? engv(ra, 'Ω') : `${engv(ra, 'Ω')} / ${engv(rb, 'Ω')}`;
}
