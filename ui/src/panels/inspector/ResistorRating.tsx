// A resistor's package and power rating in the inspector: choosing a package sets the rating, a rating typed or picked
// from the list (the same drop-down as Resistance) that no package has reads Custom, and while the part runs over its
// rating the line under the fields says so. The values are notes on the part (editor/rating.ts); the simulation never
// reads them.
import { readingOf, type Part } from '@/shell/adapters';
import { applyOps } from '@/state/circuit';
import { eng } from '@/shell/format';
import { floored } from '@/state/sim';
import { RATING_PRESETS, RES_PACKAGES, CUSTOM_PKG, ratingOf, overPower, fmtRating, pkgAfterRating, pkgById } from '@/editor/rating';
import { ParamInput } from './ParamInput';
import type { ParamDef } from './params';

const RATING_DEF: ParamDef = { key: 'prated', label: 'Power rating', unit: 'W', def: 0, presets: RATING_PRESETS, limit: { gt: 0 }, unset: 'no rating' };
const GROUPS = ['Surface mount', 'Through-hole axial', 'Power'] as const;

/** Package and Power rating fields for one resistor, or for several selected together (one undo step). */
export function ResistorRating({ parts }: { parts: Part[] }) {
  const part = parts[0];
  const w = ratingOf(part), pkg = typeof part.pkg === 'string' ? part.pkg : '';
  const same = (f: (p: Part) => string) => parts.every(p => f(p) === f(part));
  const mixedPkg = !same(p => String(p.pkg ?? '')), mixedW = !same(p => String(ratingOf(p) ?? ''));
  const ids = parts.map(p => p.id).join(', ');
  const set = (pairs: Array<[string, unknown]>, summary: string) =>
    applyOps(parts.flatMap(p => pairs.map(([key, value]) => ({ op: 'set' as const, id: p.id, key, value }))), 'user', { summary: `${summary} of ${ids}` });
  const pick = (id: string) => {
    const k = pkgById(id);
    // a package sets the rating; Custom keeps the one the part has; none clears both (the part is then never warned about)
    if (k) set([['pkg', k.id], ['prated', k.w]], 'Package');
    else if (id === CUSTOM_PKG) set([['pkg', CUSTOM_PKG]], 'Package');
    else set([['pkg', undefined], ['prated', undefined]], 'Package');
  };
  const rate = (x: number) => set([['pkg', pkgAfterRating(pkg, x)], ['prated', x]], 'Power rating');
  return (
    <>
      <div class="insp-field wide">
        <label class="insp-lab" for="f-pkg">Package</label>
        <select id="f-pkg" class="input" value={mixedPkg ? '' : pkg || 'none'} onChange={e => { const v = (e.currentTarget as HTMLSelectElement).value; if (v !== '') pick(v); }}>
          {mixedPkg && <option value="">mixed</option>}
          <option value="none">None · no rating</option>
          {GROUPS.map(g => (
            <optgroup key={g} label={g}>{RES_PACKAGES.filter(k => k.group === g).map(k => <option key={k.id} value={k.id}>{k.group === 'Surface mount' ? `${k.name} · ${fmtRating(k.w)}` : g === 'Power' ? `${k.name} · ${fmtRating(k.w)} (heatsunk)` : k.name}</option>)}</optgroup>
          ))}
          <option value={CUSTOM_PKG}>Custom</option>
          {/* a package the list does not name (a file from elsewhere) is shown as it is */}
          {!mixedPkg && pkg !== '' && pkg !== CUSTOM_PKG && !pkgById(pkg) && <option value={pkg}>{pkg}</option>}
        </select>
        <span class="insp-note">Typical values, not any maker’s datasheet. Notes only: the simulation does not use them.</span>
      </div>
      <div class="insp-field">
        <div class="insp-lc"><label class="insp-lab" for="f-prated">Power rating</label></div>
        <ParamInput id="f-prated" label="Power rating" def={RATING_DEF} value={mixedW ? 'mixed' : w === undefined ? '' : String(w)} onChange={rate}
          onUnset={() => set([['pkg', undefined], ['prated', undefined]], 'Power rating')} />
        <OverPower part={part} />
      </div>
    </>
  );
}

/** "1.2 W: over the 1/4 W rating", live (its own component, so only it re-renders with the readings). */
function OverPower({ part }: { part: Part }) {
  const rating = ratingOf(part);
  const r = rating !== undefined ? readingOf(part.id) : null;
  if (rating === undefined || !r || !overPower(r.p, rating)) return null;
  return <div class="insp-over" role="alert" title={`${eng(Math.abs(r.p), 'W', 6)} against a rating of ${eng(rating, 'W', 6)}`}>{eng(Math.abs(floored(r.p, 'W')), 'W')}: over the {fmtRating(rating)} rating</div>;
}
