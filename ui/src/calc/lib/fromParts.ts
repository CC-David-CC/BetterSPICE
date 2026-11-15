// A calculator field's value from the selected parts (Field.from "part:<key>"), pure so the node tests load it.
/** "part:r" takes r from the first selected part that has it, "part:r:2" from the second (the divider's R2 took R1's
 *  resistor when both fields said "part:r", hunt HN6). Null when no selected part has it. */
export function fromParts(from: string, selection: { id: string; p: Record<string, any> }[]): { v: number; why: string } | null {
  const [k, key, nth] = from.split(':');
  if (k !== 'part' || !key) return null;
  const lk = key.toLowerCase();
  let skip = Math.max(0, (Number(nth) || 1) - 1);
  for (const p of selection) {
    const x = +(p.p[key] ?? p.p[lk]);
    if (isFinite(x) && x !== 0 && (p.p[key] !== undefined || p.p[lk] !== undefined)) { if (skip-- > 0) continue; return { v: x, why: `from ${p.id}` }; }
  }
  return null;
}
