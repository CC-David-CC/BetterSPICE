// Vendor models per library sub-group: every catalog model belongs to exactly one sub-group (op-amps, comparators,
// rectifier diodes, capacitors ...), so a model is listed once, under its own group. The taxonomy names the catalog
// kinds a group takes; a kind that feeds several groups (diode: rectifier and signal; logic: gates, counters, shift
// registers ...; other: capacitors, inductors, beads ...) is split by part number, description and source file.
import { computed, signal } from '@preact/signals';
import { families, shardKinds, type Family, type Subcategory } from './taxonomy';
import { models, catalogIndex, kindLoaded, ensureKinds, isVerified, makerName, type Model } from './catalog';
import { zenerGroup, CAP_MPN } from './kindsplit';

export type GroupKey = string;
export const groupKey = (f: Family, s: Subcategory): GroupKey => `${f.id}/${s.id}`;

/** Catalog kinds a group takes besides those of its taxonomy entry: the logic and "other" shards spread over the
 *  groups they belong to (only groups the taxonomy has are used). */
const EXTRA: Record<string, string[]> = {
  'logic/buffers': ['logic'], 'logic/flipflops': ['logic'], 'logic/counters': ['logic'], 'logic/shift': ['logic'], 'logic/mux': ['logic'],
  'logic/monostable': ['logic'], 'logic/single': ['logic'],
  // BetterSPICE parts of a passive or TVS kind (no catalog shard of their own) under their groups too
  'passives/resistor': ['other', 'resistor'], 'passives/capacitor': ['other', 'capacitor'], 'passives/inductor': ['other', 'inductor'], 'protection/tvs': ['tvs', 'zener'],
  // TVS and ESD protection diodes are filed under the zener kind (avalanche diodes with BV / IBV): split by family below
  'protection/esd': ['zener'],
  'passives/ferrite': ['other'], 'passives/cmc': ['other'],
  'passives/transformer': ['other'], 'protection/mov': ['other'], 'sensors/temperature': ['other'], 'diodes/thyristor': ['other'],
  'timing/crystal': ['other'], 'mcu/subckt': ['other'],
};

/** Catalog kinds of a group. */
export function groupKinds(f: Family, s: Subcategory): string[] {
  return [...new Set([...shardKinds(s.models), ...(EXTRA[groupKey(f, s)] ?? [])])];
}

/** kind -> groups that take it, in taxonomy order. */
const claims = computed(() => {
  const m = new Map<string, GroupKey[]>();
  for (const f of families.value) for (const s of f.subcategories) for (const k of groupKinds(f, s)) {
    const g = groupKey(f, s); const l = m.get(k);
    if (l) { if (!l.includes(g)) l.push(g); } else m.set(k, [g]);
  }
  return m;
});

// ---------- classifiers for kinds that feed more than one group ----------
const SIGNAL_DIODE = /\b(small[- ]signal|switching|signal diode|fast switching)\b/i;
const SIGNAL_MPN = /^(1n914|1n916|1n4148|1n4149|1n4150|1n4151|1n4446|1n4448|1n4454|1n6263|ll41|ll91|ll44|bas\d|bav\d|baw\d|bal\d|bay\d|mmbd|mmsd|bas16|1ss|fdll|fdh\d|1n3064|1n3600)/i;
// ("inverting" is left out: TI's LDO models all say they "cannot be used for inverting topologies")
const SWITCHER = /\b(buck|boost|step[- ]?(down|up)|switch(ing|er)|converter|dc[-/]dc|pwm|sepic|flyback|forward|charge pump|synchronous)\b/i;
/** Switching regulator and controller families by part number (most vendor models have no description): TI TPS4x-6x,
 *  TLV6x, LM25xx-27xx, LM22xxx, LM31xx-37xx (not LM317 / LM3480 / LM3940), LM5xxx, 5-digit LM4x-7x, LMR / LMZ / LMQ,
 *  LT1070, LT13xx, LT161x, LT1765-77x, LT193x-194x, LT31xx+, LTC31xx+, LTM, NCP100x-102x, NCP12xx-16xx, MC34063,
 *  UC384x, UCC2x / 3x, SG3524, TL494, averaged PWM switch models, DrMOS stages. LDOs (TPS7x, TLV7x, LM78xx, LM1117,
 *  LT1086 ...) do not match. */
const SWITCHER_MPN = /^(tps[4-6]\d|tlv6\d|lm2[5-7]\d\d|lm22\d{3}|lm3(1\d\d|4[0-79]\d|48[1-9]|[67]\d\d)|lm[4-7]\d{4}|lm5\d{3}|lm[rzq]\d|lt1(07[0-6]|3\d\d|61\d|76[5-7]|77\d|9[34]\d)|lt3[1-9]\d\d|ltc3[1-9]\d\d|ltm\d|ncp10[0-2]\d|ncp1[2-6]\d\d|(mc|ncv)3[34]063|mc3[34]16[3-7]|uc[123](82[3-9]|8[4-7]\d)|ucc[23][5-8]\d|sg[123]52[45]|tl49[47]|pwm|fdmf)/i;

/** 74xx / 4000-series function number -> logic group. */
const LOGIC_FN: Record<string, string> = {};
const fns = (g: string, list: string) => { for (const n of list.split(' ')) LOGIC_FN[n] = g; };
fns('buffers', '07 17 34 35 125 126 240 241 242 243 244 245 365 366 367 368 465 540 541 543 620 621 622 623 638 639 640 641 642 643 644 645 646 647 648 649 651 652 653 654 657 827 828 1244 16244 16245 4049 4050 4503');
fns('flipflops', '73 74 75 76 77 78 100 107 109 110 111 112 113 114 173 174 175 259 273 279 373 374 375 377 533 534 563 564 573 574 575 576 821 822 823 824 825 826 841 842 843 844 845 846 873 874 4013 4027 4042 4043 4044 4076 4099 40174 40175');
fns('counters', '68 69 90 92 93 160 161 162 163 168 169 177 190 191 192 193 196 197 290 293 390 393 490 568 569 590 4017 4018 4020 4022 4024 4029 4040 4060 4510 4516 4518 4520 4522 4526 4527 4534 40102 40103 40160 40161 40162 40163 40192 40193');
fns('shift', '91 94 95 96 164 165 166 178 179 194 195 198 199 295 299 322 323 395 589 594 595 596 597 598 599 673 674 4006 4014 4015 4021 4031 4034 4035 4094 4517 40100 40104 40105 40194');
fns('mux', '42 43 44 45 46 47 48 49 137 138 139 145 147 148 150 151 152 153 154 155 156 157 158 159 237 238 239 247 248 249 251 253 257 258 348 352 353 354 356 4028 4511 4514 4515 4543 4555 4556 4067 4097 4512 4519');
fns('monostable', '121 122 123 221 423 4047 4098 4528 4538');
function logicGroup(m: Model): string {
  const n = m.mpn.toLowerCase();
  if (/(^|[^0-9a-z])(sn|nc7s|nl17s)?\d*1g\d+/.test(n) || /1g\d{2,3}/.test(n)) return 'single';
  // 74HC595, SN74LS138N, 74AC11004 (no), CD4013B, HEF4094, MC14538: the function number after the family letters
  const t = /(?:^|[^0-9])(?:74|54)[a-z]{0,6}(\d{2,6})/.exec(n) ?? /(?:^|[^0-9])(?:cd|hef|mc1|tc|mm|hcf)?(4\d{3,4})/.exec(n);
  const fn = t?.[1].replace(/^0+(?=\d\d)/, '');
  if (!fn) return 'gates';
  // 16-bit Widebus parts carry the 8-bit function after 16 or 162 (SN74ABT16240, SN74ALVCH162244)
  const wide = fn.length >= 5 && fn.startsWith('16');
  return LOGIC_FN[fn] ?? (wide ? LOGIC_FN[fn.slice(2)] ?? (fn.startsWith('162') ? LOGIC_FN[fn.slice(3)] : undefined) : undefined) ?? 'gates';
}

/** "other" shard: vendor subcircuits the indexer could not classify. Source file first (Murata MLCC, Wurth WCAP / WE-PD
 *  libraries), then the description. Anything left is a subcircuit / unknown IC. */
const OTHER_RULES: [string, RegExp, RegExp][] = [
  ['passives/ferrite', /bead|we-cbf|we-cba|we-tmsb|we-mpsb|we-mbf|blm\d|tdkbeads|steward|ferrite/, /ferrite|\bbead/],
  ['passives/cmc', /we-cmb|we-sl\d|we-cnsw|we-scc|we-lf\b|we-ufsi|common.?mode|choke/, /common.?mode/],
  ['passives/capacitor', /mlcc|wcap|caps?\.lib|capacitor|ceramic_netlists|tantal|niobium|kemet|\/cap\/|_cap|caps\/|polymer|aluminum|electrolyt/, /capacitor|mlcc|\bcap\b/],
  ['passives/resistor', /wris|resistor|\/res\//, /\bresistor\b/],
  ['passives/inductor', /inductor|we-pd|we-ki|we-lq|we-dd|we-hc|we-mapi|we-xhmi|we-tpc|we-lhmi|we-gf|we-pmi|we-mk|pspice-d-ind|simid|ihlp|we-mai|we-tis|we-rfi|we-tdc|we-fi|we-pdf|we-cai|lqw|lqg|lqp|lqh|lqm|\/ind|demoind/, /\binductor\b|\bsimid\b/],
  ['passives/transformer', /we-flex|transformer|xfmr|we-ufb|we-pt\b|we-ftr|we-lan|we-ppta|we-unit|we-unic/, /\btransformer\b/],
  ['protection/mov', /siov|varistor|\/mov|siemmov|harmov|_mlv|transguard|capguard/, /varistor/],
  ['sensors/temperature', /ntc|ptc|thermist/, /thermistor|\bntc\b|\bptc\b/],
  ['diodes/thyristor', /thyristor|thyristr|teccscr|triac|\/scr/, /thyristor|triac|\bscr\b|\bsidac\b|\bdiac\b/],
  ['timing/crystal', /crystal|quartz|resonator|xtal/, /crystal|quartz|resonator/],
  ['power/gatedrv', /gate.?driver/, /gate driver|mosfet driver|igbt driver|half.?bridge driver|high.?side driver|low.?side driver/],
];
/** Wurth Elektronik libraries (WE-xxx files) hold passives only, one product line per file: the families the rules above
 *  do not name go by pin count. Two pins: a ferrite when the value is in ohms ("_600ohm"), else an inductor. Common mode
 *  chokes and line filters by family. Three pins (baluns), five or more, or a 750 / 760 part number: a transformer.
 *  Four-pin current sense transformers are transformers, other four-pin parts coupled inductors. TVS, ESD and antenna
 *  lines stay out. */
function wurthGroup(m: Model, f: string): string | null {
  if (!/(^|\/)we-[a-z]/.test(f) || /we-(tvs|esd|mca)/.test(f)) return null;
  const pins = m.pins?.length ?? 0, n = m.mpn.toLowerCase();
  if (pins === 1) return null;
  if (pins === 2) return /\dohm/.test(n) ? 'passives/ferrite' : 'passives/inductor';
  if (/we-(cm|cn|lf|sl|fc|tfc|ucf|exb|scc|ufsi|clfs)/.test(f)) return 'passives/cmc';
  if (/we-pfc/.test(f)) return 'passives/inductor';
  if (pins >= 5 || pins === 3 || /(^|_)7[56]0\d{6}/.test(n) || /we-cst/.test(f)) return 'passives/transformer';
  return 'passives/inductor';
}
function otherGroup(m: Model): string {
  const f = (m.file ?? '').toLowerCase(), d = m.desc.toLowerCase();
  if (CAP_MPN.test(m.mpn)) return 'passives/capacitor';
  for (const [g, fr, dr] of OTHER_RULES) if (fr.test(f) || dr.test(d)) return g;
  return wurthGroup(m, f) ?? 'mcu/subckt';
}

/** The group a model of a shared kind goes to (a family-relative id like "signal", or a full key "passives/capacitor"). */
const SPLIT: Record<string, (m: Model) => string> = {
  diode: m => (m.variant === 'signal' || SIGNAL_MPN.test(m.mpn) || SIGNAL_DIODE.test(m.desc) ? 'diodes/signal' : 'diodes/rectifier'),
  regulator: m => (m.variant === 'buck' || m.variant === 'boost' || SWITCHER_MPN.test(m.mpn) || SWITCHER.test(m.desc) ? 'power/dcdc' : 'power/ldo'),
  zener: zenerGroup,
  logic: m => 'logic/' + logicGroup(m),
  other: otherGroup,
};

let cache = new WeakMap<Model, GroupKey | null>();
let cacheFor: Map<string, GroupKey[]> | null = null;
/** The one group a model is listed under (null: no group of the library takes its kind). */
export function groupOf(m: Model): GroupKey | null {
  const cl = claims.peek();
  // the taxonomy file replaces the built-in families once it loads: groups found before are void
  if (cl !== cacheFor) { cache = new WeakMap(); cacheFor = cl; }
  let g = cache.get(m);
  if (g !== undefined) return g;
  const c = cl.get(m.kind);
  if (!c?.length) g = null;
  else if (c.length === 1) g = c[0];
  else { const want = SPLIT[m.kind]?.(m); g = want && c.includes(want) ? want : c[c.length - 1]; }
  cache.set(m, g);
  return g;
}

/** Models per group, in catalog order (one pass over the loaded catalog; groups are cached per model). */
const byGroup = computed(() => {
  claims.value;
  const out = new Map<GroupKey, Model[]>();
  for (const m of models.value) {
    const g = groupOf(m);
    if (!g) continue;
    const l = out.get(g); if (l) l.push(m); else out.set(g, [m]);
  }
  return out;
});

/** How a model ranks in its group: BetterSPICE parts, then models that run here (vendor named first), then the ones
 *  that need PSpice, then encrypted, then failing or broken entries. */
export function tierOf(m: Model): number {
  if (m.dialect === 'BSPART') return 0;
  if (m.issue || m.status === 'bad') return 5;
  if (m.pspice) return 3;
  if (m.status === 'enc') return 4;
  return makerName(m.mfr) && m.mfr.toLowerCase() !== 'unknown' ? 1 : 2;
}
/** A name that is not a part number (a stray line of a library file: "153UD1", "|||||F", "13600"). */
const oddName = (m: Model) => !/[a-z]/i.test(m.mpn) || /^\d{4,}[a-z]?\d*$/i.test(m.mpn);
/** More pins than the device has: a latch or a switch subcircuit filed under diodes, a thermal network under MOSFETs. */
const PIN_MAX: Record<string, number> = { diode: 2, zener: 2, schottky: 2, led: 2, npn: 4, pnp: 4, nmos: 4, pmos: 4, jfet: 4 };
const misfiled = (m: Model) => (m.pins?.length ?? 0) > (PIN_MAX[m.kind] ?? 99);

const sorted = new WeakMap<Model[], Model[]>();
/** A group's models, verified first, then the most common (copies across sources); odd names and entries with more
 *  pins than the device last. */
export function groupModels(g: GroupKey): Model[] {
  const l = byGroup.value.get(g);
  if (!l) return [];
  let s = sorted.get(l);
  if (!s) {
    const key = new Map<Model, number>();
    for (const m of l) key.set(m, tierOf(m) * 1e6 + (oddName(m) ? 5e5 : 0) + (misfiled(m) ? 2e5 : 0) - Math.min(m.copies ?? 1, 999));
    s = l.slice().sort((a, b) => key.get(a)! - key.get(b)!);
    sorted.set(l, s);
  }
  return s;
}

/** A catalog kind kept in several shard files (the "other" kind: 95 k capacitors, inductors, beads and unknown ICs, about
 *  30 MB): fetched when the user asks for it (opens its family, presses Load, searches), not for a family that is open
 *  at startup (it doubled the startup heap). */
export const isBigKind = (k: string) => (catalogIndex.peek()?.files[k]?.length ?? 0) > 1;
/** Big kinds asked for (loading or loaded). */
export const askedKinds = signal<ReadonlySet<string>>(new Set());
export function askKinds(kinds: string[]) {
  const big = kinds.filter(isBigKind);
  if (big.some(k => !askedKinds.peek().has(k))) askedKinds.value = new Set([...askedKinds.peek(), ...big]);
  return ensureKinds(kinds);
}

/** Kinds of a group still to load whose models it shares with other groups (its count is unknown until they load). */
export function unloadedShared(f: Family, s: Subcategory): string[] {
  const idx = catalogIndex.value, c = claims.value;
  models.value;
  return idx ? groupKinds(f, s).filter(k => !kindLoaded(k) && (c.get(k)?.length ?? 0) > 1) : [];
}

/** Number of models in a group: exact once its kinds are loaded; from the catalog index for a kind that only this
 *  group takes. A kind it shares with other groups counts once loaded (unloadedShared lists those). */
export function groupCount(f: Family, s: Subcategory): number {
  const g = groupKey(f, s), idx = catalogIndex.value, c = claims.value;
  const loaded = byGroup.value.get(g) ?? [];
  let n = 0;
  for (const k of groupKinds(f, s)) {
    if (!idx || kindLoaded(k)) { for (const m of loaded) if (m.kind === k) n++; continue; }
    if ((c.get(k)?.length ?? 0) > 1) { for (const m of loaded) if (m.kind === k && m.dialect === 'BSPART') n++; continue; }
    n += idx.kinds[k] ?? 0;
    for (const m of loaded) if (m.kind === k && m.dialect === 'BSPART') n++;
  }
  return n;
}

/** Models of a family: a kind that only this family's groups take counts from the catalog index until it loads (the
 *  diode shard feeds two groups of Diodes, so Diodes has a count before it loads); a kind shared with another family
 *  counts once loaded. */
export function familyCount(f: Family): number {
  const idx = catalogIndex.value, c = claims.value, bg = byGroup.value;
  const mine = new Set(f.subcategories.map(s => groupKey(f, s)));
  const kinds = new Set(f.subcategories.flatMap(s => groupKinds(f, s)));
  let n = 0, catalogCounted = !idx;
  for (const k of kinds) {
    const index = idx && !kindLoaded(k) && (c.get(k) ?? []).every(g => mine.has(g));
    if (index) { n += idx.kinds[k] ?? 0; if (idx.kinds[k]) catalogCounted = true; } else if (kindLoaded(k)) catalogCounted = true;
    for (const g of mine) for (const m of bg.get(g) ?? []) if (m.kind === k && (!index || m.dialect === 'BSPART')) n++;
  }
  // only a few BetterSPICE parts known while the family's catalog kind is not loaded ("Passives 3"): no count yet
  return catalogCounted ? n : 0;
}

/** Makers in a list, most models first ("Analog Devices (Linear Technology)" counts as Analog Devices). */
export function makersOf(list: Model[]): [string, number][] {
  const c = new Map<string, number>();
  for (const m of list) { const k = makerName(m.mfr); if (k && k.toLowerCase() !== 'unknown') c.set(k, (c.get(k) ?? 0) + 1); }
  return [...c].sort((a, b) => b[1] - a[1]);
}

export { isVerified };
