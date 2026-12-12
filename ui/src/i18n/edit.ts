// Languages > Edit texts and Check packs, the parts without a screen: which rows show and in what order, each text's
// place in the app ("Toolbar · Simulate group", "Toolbar.tsx:212") and the areas a pack's missing texts are in.
// `where` maps a text of en.json to its place from lang/where.json ("Toolbar.tsx · shell / SimulateGroup"), `line` to
// its line in that file (i18n/packs.ts wherePlaces and whereLine).

// the app's frame first (toolbar, timebase, analysis tabs, status bar), then the shell, the panels and the rest; words
// before fragments ("or", ".ac"), labels before sentences; each file's texts in the order they are in it
const TABS = /^(AnalysisTabs\.|fields\.ts · panels\/analysis \/ KIND_LABEL$)/;
const FRAME = [/^(Toolbar|Timebase)\./, /^(Analysis(Tabs|View)\.|fields\.ts · panels\/analysis \/ KIND_LABEL$)/, /^StatusBar\./, /^(LanguagesDialog|LanguageMenu)\./];
const FILES = [/^Toolbar\./, /^Timebase\./, TABS, /^AnalysisView\./, /^StatusBar\./, /^Language/];

export function byFrame(list: string[], where: Map<string, string>, line: Map<string, number>): string[] {
  const rank = (s: string) => {
    const w = where.get(s) ?? '', f = FRAME.findIndex(r => r.test(w));
    const r = f >= 0 ? 0 : w.includes('· shell /') ? 1 : w.includes('· panels/') ? 2 : 3;
    const frag = s.length < 3 || /^[.a-z][a-z]{0,2}$/.test(s), label = s.split(' ').length <= 3;
    return frag ? 2 * r + 9 : 2 * r + (label ? 0 : 1);
  };
  const file = (s: string) => { const w = where.get(s) ?? '', f = FILES.findIndex(r => r.test(w)); return f >= 0 ? f : 9; };
  return [...list].sort((a, b) => rank(a) - rank(b) || file(a) - file(b) || (where.get(a) ?? '').localeCompare(where.get(b) ?? '')
    || (line.get(a) ?? 0) - (line.get(b) ?? 0) || a.length - b.length);
}

const AREAS = ['toolbar labels', 'analysis tabs', 'status bar', 'these dialogs'];
/** The parts of the app a pack's missing texts are in: "toolbar labels, status bar and these dialogs". */
export function areas(missing: string[], where: Map<string, string>): string {
  const on = AREAS.filter((_, i) => missing.some(s => FRAME[i].test(where.get(s) ?? '')));
  return on.length < 2 ? on.join('') : on.slice(0, -1).join(', ') + ' and ' + on[on.length - 1];
}

// "StatusBar" > "Status bar", "SimulateGroup" > "Simulate group"
const words = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase()).replace(/ ([A-Z])(?=[a-z])/g, (_, c: string) => ' ' + c.toLowerCase());

/** A text's place, readable: `key` is its file and line ("Toolbar.tsx:212"), `place` the screen and the part of it
 *  ("Toolbar · Simulate group"). A constant (GROUPS) or a part named like its file adds nothing. */
export function placeOf(s: string, where: Map<string, string>, line: Map<string, number>): { key: string; place: string } {
  const w = where.get(s);
  if (!w) return { key: '-', place: '' };
  const [file, at = ''] = w.split(' · ');
  const [folder = '', part0 = ''] = at.split(' / ');
  // a component file names its screen (StatusBar.tsx); a module (opamp.ts) goes by its folder (calc > Calc)
  const screen = TABS.test(w) ? 'Analysis tabs' : /^[A-Z]/.test(file) ? words(file.replace(/\.\w+$/, '')) : words(folder.split('/').pop() ?? file);
  const part = part0.trim();
  const show = part && !/^[A-Z0-9_]+$/.test(part) && words(part) !== screen ? `${screen} · ${words(part)}` : screen;
  const n = line.get(s);
  return { key: n ? `${file}:${n}` : file, place: show };
}

/** The rows of Edit texts, each English text with this language's text beside it: the pack's, or the one typed
 *  (`typed`). Missing only keeps the texts the pack lacks and the ones typed here. `query` matches either text or the
 *  place. */
export function editRows(order: string[], pack: Map<string, string>, typed: Map<string, string>, only: boolean, query = '',
  where: Map<string, string> = new Map()): { en: string; value: string }[] {
  const q = query.trim().toLowerCase();
  const out: { en: string; value: string }[] = [];
  for (const en of order) {
    const value = typed.get(en) ?? pack.get(en) ?? '';
    if (only && pack.get(en) && !typed.has(en)) continue;
    if (q && !(en + ' ' + value + ' ' + (where.get(en) ?? '')).toLowerCase().includes(q)) continue;
    out.push({ en, value });
  }
  return out;
}
