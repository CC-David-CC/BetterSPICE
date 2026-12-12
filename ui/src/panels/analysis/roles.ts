// What each part does in the circuit, read from its nets: the sensitivity table's Where column ("load", "shunt to
// ground", "feedback") and the transfer function's What sets it column ("RF over RIN", "By hand: −RF / RIN = −10.").
// Net 0 is ground. Op-amp pins: 0 in+, 1 in−, 2 out.

export interface RolePart { id: string; type: string; nets: number[]; p?: Record<string, unknown> }

const PASSIVE = new Set(['res', 'cap', 'ind', 'pot']);
const isSource = (t: string) => /^(v|i)(dc|sin|pulse|pwl|square|func)$/.test(t) || t === 'battery';
const two = (p: RolePart) => PASSIVE.has(p.type) && p.nets.length === 2;
const has = (p: RolePart, a: number, b?: number) => (b === undefined ? p.nets.includes(a) : (p.nets[0] === a && p.nets[1] === b) || (p.nets[0] === b && p.nets[1] === a));
const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : d);

/** Each part's role, by id. `out`: the output net. */
export function partRoles(parts: RolePart[], out: number | null): Map<string, string> {
  const roles = new Map<string, string>();
  const amps = parts.filter(p => p.type === 'opamp' && p.nets.length >= 3);
  const srcNets = new Set(parts.filter(p => isSource(p.type)).flatMap(p => p.nets.filter(n => n !== 0)));
  const members = (n: number) => parts.filter(p => p.nets.includes(n)).length;
  // the load: the part from the output to ground, the one named like a load (RL) when there are several
  const atOut = parts.filter(p => two(p) && out != null && out !== 0 && has(p, out, 0));
  const named = atOut.filter(p => /^R?L(OAD)?\d*$/i.test(p.id));
  const loads = new Set((named.length ? named : atOut).map(p => p.id));
  for (const p of parts) {
    if (isSource(p.type)) { roles.set(p.id, 'source'); continue; }
    if (p.type === 'opamp') { roles.set(p.id, 'amplifier'); continue; }
    if (!two(p)) continue;
    const [a, b] = p.nets;
    if (amps.some(o => has(p, o.nets[2], o.nets[1]))) roles.set(p.id, 'feedback');
    else if (loads.has(p.id)) roles.set(p.id, 'load');
    else if (amps.some(o => o.nets[1] !== 0 && p.nets.includes(o.nets[1]) && !p.nets.includes(0))) roles.set(p.id, 'input');
    else if (a !== 0 && b !== 0 && [a, b].some(n => srcNets.has(n) && members(n) === 2)) roles.set(p.id, 'source resistance');
    else if (a === 0 || b === 0) roles.set(p.id, amps.some(o => p.nets.includes(o.nets[1])) ? 'gain setting' : 'shunt to ground');
    else roles.set(p.id, 'series');
  }
  return roles;
}

export interface TfWhy { gain: string; db: string; rin: string; rout: string; rest: string; hand: string | null }

const fmt = (v: number) => String(+v.toPrecision(4)).replace('-', '−');

/** What sets each transfer function figure, for the circuits it can read: inverting, non-inverting and follower op-amp
 *  stages. Anything else gets a dash. */
export function tfWhy(parts: RolePart[], out: number | null, source: string, vOut: number): TfWhy {
  const dash = '–', r = (p: RolePart) => num(p.p?.r, NaN);
  const why: TfWhy = { gain: dash, db: '20 log of the gain', rin: dash, rout: dash, rest: Math.abs(vOut) < 1e-6 ? 'No offset' : dash, hand: null };
  const src = parts.find(p => p.id === source);
  const sn = src?.nets.find(n => n !== 0);
  const amp = parts.find(p => p.type === 'opamp' && p.nets.length >= 3 && p.nets[2] === out);
  if (!amp || sn === undefined) return why;
  const [inp, inn, o] = amp.nets;
  why.rout = `The op-amp's ${fmt(num(amp.p?.rout, 50))} Ω, cut by the loop gain`;
  const res = parts.filter(p => p.type === 'res' && two(p));
  const fb = res.filter(p => has(p, o, inn));
  if (inn === o && inp === sn) { why.gain = 'Follower'; why.rin = 'The op-amp input'; why.hand = 'By hand: 1.'; return why; }
  if (fb.length !== 1) return why;
  const f = fb[0];
  const rin = res.filter(p => has(p, sn, inn));
  if (inp === 0 && rin.length === 1) {
    const g = -r(f) / r(rin[0]);
    why.gain = `${f.id} over ${rin[0].id}`; why.rin = rin[0].id;
    if (isFinite(g)) why.hand = `By hand: −${f.id} / ${rin[0].id} = ${fmt(g)}.`;
    return why;
  }
  const rg = res.filter(p => has(p, inn, 0));
  if (inp === sn && rg.length === 1) {
    const g = 1 + r(f) / r(rg[0]);
    why.gain = `1 + ${f.id} over ${rg[0].id}`; why.rin = 'The op-amp input';
    if (isFinite(g)) why.hand = `By hand: 1 + ${f.id} / ${rg[0].id} = ${fmt(g)}.`;
  }
  return why;
}

/** The net of an output name: "V(OUT)" or "OUT", by its label (no match: null). */
export function netByName(name: string, names: Map<number, string>): number | null {
  const n = name.replace(/^V\((.*)\)$/i, '$1').split(',')[0].trim().toLowerCase();
  for (const [id, s] of names) if (s.toLowerCase() === n) return id;
  return null;
}
