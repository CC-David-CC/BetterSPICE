// Key nets of a circuit, for the empty scope's probe suggestions: outputs, labelled nets, supply rails, switching
// nodes and the input signal, picked from the netlist alone (no simulation needed). Pure (unit tests: key-nets).

/** One part as the picker sees it: the net of each pin and the pin names (CATALOG pinNames). */
export interface KnPart { id: string; type: string; variant?: string; nets: number[]; pins: string[] }
export interface KnCircuit {
  parts: KnPart[];
  /** net -> its label or power-flag name */
  names: Map<number, string>;
  /** the ground net, or null when the circuit has none */
  ground: number | null;
}
export interface KeyNet {
  kind: 'v' | 'i';
  /** the net (kind v) */
  net?: number;
  /** the part whose current is measured (kind i) */
  part?: string;
  /** what the chip says: the net's name, or the part for a current */
  name: string;
  /** why it was picked, for the chip's tooltip */
  why: string;
  score: number;
}

const SOURCES_AC = new Set(['vsin', 'isin', 'vpulse', 'vsquare', 'vfunc', 'ifunc', 'vpwl']);
const SOURCES_DC = new Set(['vdc', 'idc', 'battery']);
/** parts that switch a converter's inductor */
const SWITCHES = new Set(['nmos', 'pmos', 'npn', 'pnp', 'igbt', 'diode', 'switch', 'vswitch', 'sw', 'mosfet']);
const INDUCTORS = new Set(['ind', 'inductor', 'coupled_ind']);
/** pins that drive a net: an op-amp's, a gate's, a regulator's or a controller's output */
const OUT_PIN = /^(out\d*|vout\d*|output\d*|q|y|o|sw|lx)$/i;
const isSourceType = (t: string) => SOURCES_AC.has(t) || SOURCES_DC.has(t);
const GROUND_NAME = /^(0|gnd\d*|agnd|dgnd|pgnd|ground|vss|com)$/i;

/** A net name's role: an output, a switching node, feedback, an input signal or a supply rail; '' for another name. */
export function roleOfName(name: string): { score: number; why: string } | null {
  const n = name.trim();
  if (!n || GROUND_NAME.test(n)) return null;
  if (/^(sw\d*|lx\d*|ph(ase)?\d*|swn|switch)$/i.test(n)) return { score: 92, why: 'switching node' };
  if (/out/i.test(n) || /^(vo|q|y)\d*$/i.test(n)) return { score: 100, why: 'named output' };
  if (/^v?fb\d*$|feedback/i.test(n)) return { score: 72, why: 'feedback' };
  if (/^(v?in[+-]?\d*|input|sig\w*|vsig)$/i.test(n)) return { score: 78, why: 'input' };
  if (/^(v(cc|dd|ee|bat|bus|sup(ply)?|pp|\+|-|−)\w*|vs\d*|[+\-−]?\d+([.,]\d+)?v\d*|v\d+v\d*|rail\w*)$/i.test(n)) return { score: 60, why: 'supply rail' };
  return { score: 55, why: 'labelled net' };
}

/**
 * Up to `max` key nets of a circuit, best first, each net once. Scores: a net named like an output 100, a switching node
 * (named SW / LX, or where an inductor meets a switch or diode) 90-92, a part's output pin 85, a time-varying source's
 * signal (the input) 78, feedback 72, the current in a converter's inductor 70, the net farthest from the sources in a
 * circuit without a named or driven output (an RC filter's output 66, a converter's 80), a DC source's or battery's
 * rail 60, a converter's gate drive 58, any other labelled net 55; a source's net without a name 25 less when the circuit
 * has labelled nets. Ground never.
 */
export function pickKeyNets(c: KnCircuit, max = 4): KeyNet[] {
  const best = new Map<number, KeyNet>();
  const nameOf = (n: number) => c.names.get(n) ?? '';
  const offer = (net: number, score: number, why: string) => {
    if (net < 0 || net === c.ground) return;
    const nm = nameOf(net);
    if (nm && GROUND_NAME.test(nm)) return;
    const have = best.get(net);
    if (!have || have.score < score) best.set(net, { kind: 'v', net, name: nm, why, score });
  };
  // named nets
  for (const [net, nm] of c.names) { const r = roleOfName(nm); if (r) offer(net, r.score, r.why); }
  // output pins of parts (op-amps, gates, regulators, controllers)
  for (const p of c.parts) p.pins.forEach((pin, j) => { if (OUT_PIN.test(pin) && p.nets[j] !== undefined) offer(p.nets[j], 85, `output of ${p.id}`); });
  // switching nodes: a net where an inductor meets a switch or a diode
  const netParts = new Map<number, KnPart[]>();
  for (const p of c.parts) for (const n of new Set(p.nets)) { const l = netParts.get(n) ?? []; l.push(p); netParts.set(n, l); }
  const swInductors: string[] = [];
  for (const [net, ps] of netParts) {
    if (net === c.ground) continue;
    const ind = ps.find(p => INDUCTORS.has(p.type));
    if (ind && ps.some(p => SWITCHES.has(p.type))) { offer(net, 90, `switching node at ${ind.id}`); if (!swInductors.includes(ind.id)) swInductors.push(ind.id); }
  }
  // a switching converter's pulse source drives a gate: less telling than its rails and output
  const switching = swInductors.length > 0;
  // sources: the signal of a time-varying one is the input; a DC one's is a supply rail
  const isSource = (p: KnPart) => isSourceType(p.type);
  const sourceNets = new Set<number>();
  for (const p of c.parts) {
    if (!isSource(p)) continue;
    const ac = SOURCES_AC.has(p.type);
    for (const n of p.nets) {
      if (n === c.ground || n < 0) continue;
      sourceNets.add(n);
      // (the net between two sources in series, a signal and its noise, is neither's output: the far end is)
      if ((netParts.get(n) ?? []).filter(isSource).length === 1) offer(n, ac ? (switching ? 58 : 78) : 60, ac ? (switching ? `drive signal of ${p.id}` : `signal of ${p.id}`) : `supply from ${p.id}`);
    }
  }
  // a circuit with no named or driven output (an RC filter, a divider, a converter's unlabelled output): the net
  // farthest from the sources
  const hasOut = [...best.values()].some(k => k.score === 100 || k.score === 85);
  if (!hasOut && sourceNets.size) {
    const far = farthestNet(c, netParts, sourceNets);
    if (far !== null) offer(far, switching ? 80 : 66, 'far end from the source');
  }
  // in a circuit with labels, a source's unnamed net ("V1 pin 1") says less than a labelled one
  if ([...best.values()].some(k => k.name)) for (const k of best.values()) if (!k.name && /^(signal|supply|drive signal) (of|from) /.test(k.why)) k.score -= 25;
  const out: KeyNet[] = [...best.values()];
  // the current in a converter's inductor (one: the first)
  if (swInductors.length) out.push({ kind: 'i', part: swInductors[0], name: swInductors[0], why: 'inductor current', score: 70 });
  return out.sort((a, b) => b.score - a.score || (a.net ?? 1e9) - (b.net ?? 1e9)).slice(0, Math.max(0, max));
}

/** The net most parts away from the sources' nets (ground excluded, a part joins the nets of its pins), the latest
 *  found on a tie; null when every net is a source's own. */
function farthestNet(c: KnCircuit, netParts: Map<number, KnPart[]>, from: Set<number>): number | null {
  const dist = new Map<number, number>();
  let q = [...from];
  for (const n of q) dist.set(n, 0);
  while (q.length) {
    const next: number[] = [];
    for (const n of q) for (const p of netParts.get(n) ?? []) {
      if (isSourceType(p.type)) continue;
      for (const m of p.nets) if (m !== c.ground && m >= 0 && !dist.has(m)) { dist.set(m, dist.get(n)! + 1); next.push(m); }
    }
    q = next;
  }
  let far: number | null = null, d = 0;
  for (const [n, k] of dist) if (k > 0 && k >= d) { far = n; d = k; }
  return far;
}
