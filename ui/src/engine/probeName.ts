// A probe's name and colour, one source of truth for every view (schematic tag, live scope, pop-outs, Logic, the
// Analysis view of every analysis, references, measurements, exports, the agent tools).
//  - `label` is the probe's automatic name ("V OUT", "I R1") and its identity: ids (p:<label>), scope options, the
//    traces of a run are keyed by it. It never changes when the user names the probe.
//  - `name` is the user's own name ("Gate drive"), shown instead of the label wherever the probe appears; absent =
//    the automatic name (old files are unchanged).
//  - `color` is the probe's colour, stored on the probe when it is made (assigned once), so adding or removing other
//    probes, extra traces in a plot or another result order never changes it. A probe from an older file without one
//    keeps the colour of its place in the list until a probe before it is removed (then its colour is written down).
// No engine imports: the tests load it in plain node (ui/tests/probe-names.test.mjs).
import type { BscProbe } from './types';

/** The trace colours, in the order new probes take them (tokens.css --tr1 .. --tr6). */
export const PROBE_COLOURS = ['var(--tr1)', 'var(--tr2)', 'var(--tr3)', 'var(--tr4)', 'var(--tr5)', 'var(--tr6)'];

/** The user's own name of a probe, or null when it has none. */
export function customName(p: BscProbe | undefined | null): string | null {
  const n = p && typeof p.name === 'string' ? p.name.trim() : '';
  return n ? n : null;
}

/** The name a probe shows everywhere: the user's own, else the automatic one. */
export const probeName = (p: BscProbe): string => customName(p) ?? p.label;

/** A probe's own stored colour, or null. */
export function ownColour(p: BscProbe): string | null {
  const c = typeof p.color === 'string' ? p.color.trim() : '';
  return c ? c : null;
}

/** A probe's colour: its own, else the one of its place `j` in the probe list. */
export const probeColour = (p: BscProbe, j: number): string => ownColour(p) ?? PROBE_COLOURS[((j % PROBE_COLOURS.length) + PROBE_COLOURS.length) % PROBE_COLOURS.length];

/** The colour a new probe takes: the one of its place at the end of the list, unless another probe already shows that
 *  colour, then the first trace colour nobody shows (all six in use: by place). */
export function nextProbeColour(probes: readonly BscProbe[]): string {
  const used = new Set(probes.map((p, j) => probeColour(p, j)));
  const byPlace = PROBE_COLOURS[probes.length % PROBE_COLOURS.length];
  if (!used.has(byPlace)) return byPlace;
  return PROBE_COLOURS.find(c => !used.has(c)) ?? byPlace;
}

/** New probes appended to `before` each get a stored colour (one given by the caller stays). */
export function withColours(before: readonly BscProbe[], made: BscProbe[]): BscProbe[] {
  const all: BscProbe[] = [...before];
  return made.map(p => { const q = ownColour(p) ? p : { ...p, color: nextProbeColour(all) }; all.push(q); return q; });
}

/** Probes left after some were removed: a probe without its own colour that would change colour (its place moved)
 *  gets the colour it showed written down, so removing a probe never recolours the others. */
export function keepColours(before: readonly BscProbe[], after: BscProbe[]): BscProbe[] {
  const was = new Map<BscProbe, string>();
  before.forEach((p, j) => { if (!ownColour(p)) was.set(p, probeColour(p, j)); });
  let changed = false;
  const out = after.map((p, j) => {
    const c = was.get(p);
    if (!c || c === probeColour(p, j)) return p;
    changed = true;
    return { ...p, color: c };
  });
  return changed ? out : after;
}

/** The probe a name refers to (the user's own name first, then the automatic one; case does not matter). */
export function probeByName(probes: readonly BscProbe[], name: string): BscProbe | undefined {
  const n = name.trim();
  if (!n) return undefined;
  const lo = n.toLowerCase();
  return probes.find(p => customName(p) === n) ?? probes.find(p => p.label === n)
    ?? probes.find(p => customName(p)?.toLowerCase() === lo) ?? probes.find(p => p.label.toLowerCase() === lo);
}

/** Names shown by more than one probe (a user's name that another probe shows too, as its own or automatic name),
 *  lower case. The pair of a voltage and a current probe that share one tag counts once. */
export function duplicateNames(probes: readonly BscProbe[]): Set<string> {
  const seen = new Map<string, Set<string>>();
  for (const p of probes) {
    const key = probeName(p).toLowerCase(), who = typeof p.pair === 'string' && p.pair ? 'pair:' + p.pair : 'p:' + p.label;
    const s = seen.get(key) ?? new Set<string>(); s.add(who); seen.set(key, s);
  }
  return new Set([...seen].filter(([, s]) => s.size > 1).map(([k]) => k));
}

/** Why a name cannot be used for probe `p` (another probe shows it), or null when it is free. */
export function nameClash(probes: readonly BscProbe[], p: BscProbe, name: string): string | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const other = probes.find(q => q !== p && q.label !== p.label && !(p.pair && q.pair === p.pair) && (probeName(q).toLowerCase() === n || q.label.toLowerCase() === n));
  return other ? `Another probe is called ${probeName(other)}${customName(other) ? ` (${other.label})` : ''}` : null;
}

/** The name to show for a result's trace name: a probe's label reads as the probe's name. Knows the wrappers the views
 *  put around a probe's label: a Bode plot's "|V OUT|" and "∠V OUT", a parameter step's "V OUT · R1.r = 1k" and a
 *  kept reference's "ref · V OUT". Anything else comes back as it is. */
export function shownName(name: string, probes: readonly BscProbe[]): string {
  if (!probes.some(p => customName(p))) return name;
  const one = (s: string): string => { const p = probes.find(q => q.label === s); return p ? probeName(p) : s; };
  const bare = (s: string): string => {
    const m = /^([|∠])(.*?)(\|?)$/.exec(s);
    if (m && (m[1] === '∠' || m[3] === '|')) { const inner = bare(m[2]); return inner === m[2] ? s : m[1] + inner + m[3]; }
    const direct = one(s);
    if (direct !== s) return direct;
    if (!s.includes(' · ')) return s;
    return s.split(' · ').map(one).join(' · ');
  };
  return bare(name);
}

/** The probe behind a result's trace name ("V OUT", "|V OUT|", "V OUT · R1.r = 1k"), when there is one: its label. */
export function probeOfTrace(name: string, probes: readonly BscProbe[]): BscProbe | undefined {
  const m = /^[|∠](.*?)\|?$/.exec(name);
  const s = m ? m[1] : name;
  return probes.find(p => p.label === s) ?? probes.find(p => p.label === s.split(' · ')[0]);
}

/** An engine's signal name in the words the live scope and the probe tags use: "V(PWM)" reads "V PWM", "I(R1)" reads
 *  "I R1" (a probe placed there is named so too), inside a Bode plot's "|…|" / "∠…" as well. A difference "V(A,B)" and
 *  anything else stay as they are; the engine name stays the trace's key and its hint. */
export function wordName(name: string): string {
  const m = /^([|∠]?)(.*?)(\|?)$/.exec(name)!;
  const inner = m[2];
  const v = /^([VI])\(([^(),]+)\)$/.exec(inner);
  if (!v || (m[1] === '|') !== (m[3] === '|')) return name;
  return `${m[1]}${v[1]} ${v[2]}${m[3]}`;
}

/** The set ops that give probe `pr` the name `to` (a voltage and current pair that shares one tag: both, as "V <name>"
 *  and "I <name>", so the tag reads the name and the two traces stay apart). Empty when nothing changes. */
export function renameOps(probes: readonly BscProbe[], pr: BscProbe, to: string): { op: 'set'; id: string; key: 'name'; value: string | undefined }[] {
  const nm = to.trim();
  const members = typeof pr.pair === 'string' && pr.pair ? probes.filter(q => q.pair === pr.pair) : [pr];
  const pairName = members.length > 1;
  const ops: { op: 'set'; id: string; key: 'name'; value: string | undefined }[] = [];
  for (const m of members) {
    const want = !nm ? undefined : pairName ? `${m.kind === 'i' ? 'I' : 'V'} ${nm.replace(/^[VI] (?=\S)/, '')}` : nm;
    const value = want === undefined || want === m.label ? undefined : want;
    if ((customName(m) ?? undefined) !== value) ops.push({ op: 'set', id: 'p:' + m.label, key: 'name', value });
  }
  return ops;
}

/** A text that starts with a probe's automatic name ("V OUT final", a tolerance run's measurement) with the probe's own
 *  name in its place ("Output ripple final"); anything else as it is. */
export function leadingName(text: string, probes: readonly BscProbe[]): string {
  let best: BscProbe | undefined;
  for (const p of probes) if (customName(p) && (text === p.label || text.startsWith(p.label + ' ')) && (!best || p.label.length > best.label.length)) best = p;
  return best ? probeName(best) + text.slice(best.label.length) : text;
}
