// A resistor's package and power rating: annotations kept on the part (part.pkg, part.prated in W), never in part.p, so
// the engines and the SPICE export do not see them (docops.ts 'set' stores them as a meta edit). The inspector sets them
// (panels/inspector/ResistorRating.tsx); the canvas, the inspector and Measurements warn when the part's power exceeds the
// rating. A part with no rating is never warned about.

export interface ResPackage { id: string; /** short name in the lists */ name: string; group: 'Surface mount' | 'Through-hole axial' | 'Power'; /** usual rating, W */ w: number }

/** Typical continuous ratings at 70 °C of common thick-film / carbon-film parts: a starting point, not any maker's
 *  datasheet figure (a 0603 is 0.1 W from most makers, 0.063 W from some; a TO-220 resistor depends on its heatsink). */
export const RES_PACKAGES: ResPackage[] = [
  { id: 'SMD 0201', name: '0201', group: 'Surface mount', w: 0.05 },
  { id: 'SMD 0402', name: '0402', group: 'Surface mount', w: 0.0625 },
  { id: 'SMD 0603', name: '0603', group: 'Surface mount', w: 0.1 },
  { id: 'SMD 0805', name: '0805', group: 'Surface mount', w: 0.125 },
  { id: 'SMD 1206', name: '1206', group: 'Surface mount', w: 0.25 },
  { id: 'SMD 1210', name: '1210', group: 'Surface mount', w: 0.5 },
  { id: 'SMD 2010', name: '2010', group: 'Surface mount', w: 0.75 },
  { id: 'SMD 2512', name: '2512', group: 'Surface mount', w: 1 },
  { id: 'Axial 1/8 W', name: '1/8 W', group: 'Through-hole axial', w: 0.125 },
  { id: 'Axial 1/4 W', name: '1/4 W', group: 'Through-hole axial', w: 0.25 },
  { id: 'Axial 1/2 W', name: '1/2 W', group: 'Through-hole axial', w: 0.5 },
  { id: 'Axial 1 W', name: '1 W', group: 'Through-hole axial', w: 1 },
  { id: 'Axial 2 W', name: '2 W', group: 'Through-hole axial', w: 2 },
  { id: 'Axial 3 W', name: '3 W', group: 'Through-hole axial', w: 3 },
  { id: 'Axial 5 W', name: '5 W', group: 'Through-hole axial', w: 5 },
  { id: 'TO-220', name: 'TO-220', group: 'Power', w: 20 },
];
/** The package of a rating typed by hand. */
export const CUSTOM_PKG = 'Custom';
/** Ratings offered in the power rating field's list (W). */
export const RATING_PRESETS = [0.05, 0.0625, 0.1, 0.125, 0.25, 0.5, 0.75, 1, 2, 3, 5, 10, 20, 50];

export const pkgById = (id: unknown) => RES_PACKAGES.find(p => p.id === id);

/** The part's power rating in W, or undefined when it has none (a missing, empty or non-positive value). */
export function ratingOf(part: { [k: string]: unknown }): number | undefined {
  const r = part.prated;
  const w = typeof r === 'number' ? r : typeof r === 'string' && r.trim() !== '' ? Number(r) : NaN;
  return isFinite(w) && w > 0 ? w : undefined;
}

/** The rule for the warning: the absolute value of the power (the instantaneous reading, not an average) above the
 *  rating. Nothing is over a missing rating or a reading that is not a number. */
export function overPower(p: number, rating: number | undefined): boolean {
  return rating !== undefined && isFinite(p) && Math.abs(p) > rating * (1 + 1e-9);
}

/** A rating the way datasheets write it: 1/8 W, 1/4 W, 1/2 W, else 0.063 W / 20 W (no SI prefix on a rating under 1 W). */
export function fmtRating(w: number): string {
  for (const [v, s] of [[0.0625, '1/16'], [0.125, '1/8'], [0.25, '1/4'], [0.5, '1/2']] as const) if (Math.abs(w - v) < 1e-9) return `${s} W`;
  return `${Number(w.toPrecision(3))} W`;
}

/** The package a typed rating leaves the part with: the same package while its rating still matches, else Custom. */
export function pkgAfterRating(pkg: unknown, w: number): string {
  const p = pkgById(pkg);
  return p && Math.abs(p.w - w) <= p.w * 1e-9 ? p.id : CUSTOM_PKG;
}
