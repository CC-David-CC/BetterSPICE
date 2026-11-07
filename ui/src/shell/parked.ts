// Parked features: code that is kept in the tree but is not part of the release. Each one has a name here and is off
// unless it is switched on on purpose, so nothing can reach it by accident and nothing is deleted.
//
// To switch one on:
//   - in a browser build or the desktop app's console:  localStorage.setItem('bspice.parked', 'aiDemo')   (then reload)
//     several at once: 'aiDemo,otherName';  everything: 'all'.  Off again: localStorage.removeItem('bspice.parked')
//   - in a build:  VITE_BSPICE_PARKED=aiDemo npx vite build   (same list syntax)
// project notes lists every parked item and why it is parked.

/** The names of parked features. */
export type ParkedName = 'aiDemo';

export const PARKED_NAMES: readonly ParkedName[] = ['aiDemo'];

function list(): string[] {
  const fromBuild = String((import.meta.env as Record<string, unknown>).VITE_BSPICE_PARKED ?? '');
  let fromStore = '';
  try { fromStore = localStorage.getItem('bspice.parked') ?? ''; } catch { /* storage not available */ }
  return `${fromBuild},${fromStore}`.split(',').map(s => s.trim()).filter(Boolean);
}

/** True when the parked feature `name` has been switched on (never in a normal build). */
export function parkedOn(name: ParkedName): boolean {
  const l = list();
  return l.includes('all') || l.includes(name);
}
