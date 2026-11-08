// Which parts of a circuit use vendor models the viewer cannot bring along. Pure: used by the share dialog (to warn the
// sender) and by the viewer (to warn the reader).
import type { BscDoc } from '@/engine/types';

/** Parts that name a vendor model (p.modelId) or are a vendor subcircuit box, through every sheet. `equiv`: the parts
 *  whose live-view equivalent (a fitted diode, capacitor, op-amp ...) is stored in the circuit, which run in the viewer.
 *  `names`: the others. The library that holds the vendor models comes with the desktop app, so in the viewer those
 *  parts run as generic devices, or not at all (a subcircuit box has no live equivalent). Null when there are none. */
export function vendorParts(d: BscDoc): { names: string[]; equiv: number } | null {
  const names: string[] = [];
  let equiv = 0;
  const walk = (x: BscDoc, prefix: string) => {
    for (const p of x.parts) {
      const pp = (p.p ?? {}) as Record<string, unknown>;
      const vendor = p.type === 'subckt' || (typeof pp.modelId === 'string' && pp.modelId !== '');
      if (!vendor) continue;
      if (pp.equiv !== undefined && p.type !== 'subckt') equiv++;
      else names.push(prefix + p.id);
    }
    for (const sh of x.sheets ?? []) if (sh.doc && typeof sh.doc === 'object') walk(sh.doc as BscDoc, prefix + sh.id + '/');
  };
  walk(d, '');
  return names.length || equiv ? { names, equiv } : null;
}
