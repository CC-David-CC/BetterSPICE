// Console model: levels, channels, search filter, grouping of repeated lines and text export. Pure functions (no DOM, no
// signals), so node can test them. The Console panel (Console.tsx) draws what these return.

export interface ConsoleLine { id: number; time: number; simTime?: number; part: string; level: 'log' | 'warn' | 'error'; text: string }
export type Level = 'info' | 'warn' | 'error';
/** log: ctrl log() calls, script errors and notices. mcu: print lines of MCU programs. serial: text a USB-UART bridge
 *  received from an MCU, and what you typed to send. */
export type Channel = 'log' | 'mcu' | 'serial';
export const CHANNELS: { id: Channel; label: string }[] = [{ id: 'log', label: 'Log' }, { id: 'mcu', label: 'MCU' }, { id: 'serial', label: 'Serial' }];

export const levelOf = (l: ConsoleLine): Level => (l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : 'info');

/** The channel of a line, from the type of the part it names (`kinds`: part id -> 'mcu' | 'usb_uart' | other). */
export function channelOf(l: ConsoleLine, kinds: ReadonlyMap<string, string>): Channel {
  const k = kinds.get(l.part);
  return k === 'usb_uart' ? 'serial' : k === 'mcu' ? 'mcu' : 'log';
}

export interface ConsoleFilter {
  levels: Record<Level, boolean>;
  channels: Record<Channel, boolean>;
  /** words separated by spaces, all must appear (case ignored) in the part, level or text; `-word` must not; `part:U3` names the part; "quoted phrase" */
  search: string;
}
export const FILTER_ALL: ConsoleFilter = { levels: { info: true, warn: true, error: true }, channels: { log: true, mcu: true, serial: true }, search: '' };

/** Search terms: words, "quoted phrases", -excluded, part:ID. */
export function parseSearch(q: string): { yes: string[]; no: string[]; part: string[] } {
  const out = { yes: [] as string[], no: [] as string[], part: [] as string[] };
  const re = /(-?)(?:part:(\S+)|"([^"]*)"|(\S+))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    const neg = m[1] === '-';
    if (m[2] !== undefined) { if (!neg) out.part.push(m[2].toLowerCase()); else out.no.push(`part:${m[2].toLowerCase()}`); continue; }
    const w = (m[3] ?? m[4] ?? '').toLowerCase();
    if (!w) continue;
    (neg ? out.no : out.yes).push(w);
  }
  return out;
}

export function matches(l: ConsoleLine, f: ConsoleFilter, kinds: ReadonlyMap<string, string>, terms = parseSearch(f.search)): boolean {
  if (!f.levels[levelOf(l)]) return false;
  if (!f.channels[channelOf(l, kinds)]) return false;
  if (!terms.yes.length && !terms.no.length && !terms.part.length) return true;
  const hay = `${l.part} ${levelOf(l)} ${l.text}`.toLowerCase(), part = l.part.toLowerCase();
  for (const p of terms.part) if (part !== p) return false;
  for (const w of terms.yes) if (!hay.includes(w)) return false;
  for (const w of terms.no) { if (w.startsWith('part:') ? part === w.slice(5) : hay.includes(w)) return false; }
  return true;
}

export interface Group { first: ConsoleLine; last: ConsoleLine; count: number }
/** Runs of consecutive identical lines (same part, level and text) become one group with a count. */
export function groupRepeats(lines: readonly ConsoleLine[], on = true): Group[] {
  const out: Group[] = [];
  for (const l of lines) {
    const g = out[out.length - 1];
    if (on && g && g.last.part === l.part && g.last.level === l.level && g.last.text === l.text) { g.last = l; g.count++; }
    else out.push({ first: l, last: l, count: 1 });
  }
  return out;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** Wall time of a line as HH:MM:SS.mmm. */
export function wallTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}
/** Simulated time with an engineering prefix ("t = 1.250 ms"), or '' for a line without one. */
export function simTimeText(t: number | undefined): string {
  if (t === undefined || !Number.isFinite(t)) return '';
  const a = Math.abs(t);
  const [v, u] = a === 0 ? [0, 's'] : a >= 1 ? [t, 's'] : a >= 1e-3 ? [t * 1e3, 'ms'] : a >= 1e-6 ? [t * 1e6, 'us'] : [t * 1e9, 'ns'];
  return `t = ${Number(v.toPrecision(4))} ${u}`;
}

/** The lines as text, one per group: `wall<TAB>sim<TAB>part<TAB>LEVEL<TAB>text [xN]`, for Copy and Save. */
export function formatLines(groups: readonly Group[]): string {
  return groups.map(g => {
    const l = g.first;
    const cols = [wallTime(l.time), simTimeText(l.simTime), l.part, levelOf(l).toUpperCase(), g.count > 1 ? `${l.text} (x${g.count})` : l.text];
    return cols.join('\t');
  }).join('\n');
}

/** Part ids a line names: its own part, else ids found in the text as whole words (`U1.out0` names U1). */
export function partsNamed(l: ConsoleLine, ids: ReadonlySet<string>): string[] {
  if (l.part && ids.has(l.part)) return [l.part];
  const found: string[] = [];
  for (const m of l.text.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) if (ids.has(m[0]) && !found.includes(m[0])) found.push(m[0]);
  return found;
}

/** Count of lines per level, for the filter buttons. */
export function levelCounts(lines: readonly ConsoleLine[]): Record<Level, number> {
  const c = { info: 0, warn: 0, error: 0 };
  for (const l of lines) c[levelOf(l)]++;
  return c;
}
