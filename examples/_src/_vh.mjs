// Shared parameter sets and measurement helpers of the vendor-chip regulator examples (60-*.mjs).
export const CAT = 'Vendor-chip regulators';
export const HVFET = { vto: 3.5, kp: 0.15, lambda: 0.005, bodyDiode: 1, cgs: 1.2e-9, cgd: 8e-12 };   // 650 V class, about 1 ohm
export const FRD = { is: 2e-9, n: 1.3, rs: 0.4, bv: 800, cj0: 1e-11, tt: 5e-8 };                    // fast recovery 600 V clamp / boost diode
export const RECT = { is: 7e-9, n: 1.98, rs: 0.042, bv: 1000, cj0: 2.6e-11 };                       // 1N4007
export const FET100 = { vto: 3, kp: 8, lambda: 0.01, bodyDiode: 1, cgs: 1.5e-9, cgd: 1.5e-10 };                 // 100 V power MOSFET, about 20 mohm
export const ZEN12 = { is: 1e-14, n: 1.5, rs: 5, bv: 12, ibv: 5e-3 };
export const SK100 = { is: 3e-5, n: 1.1, rs: 0.02, bv: 100, cj0: 3e-10 };                           // 100 V Schottky
export const SK60 = { is: 3e-5, n: 1.1, rs: 0.03, bv: 60, cj0: 2e-10 };
export const wd = (name, pins, turns, o = {}) => ({ name, pins, turns, ...o });
export const TAGS = ['vendor-models'];
export const CONV = (vr, stop, maxStep = 1e-7, speed) => ({ dt: 5e-8, speed: speed ?? stop / 20, vRange: vr, simulate: { stop, maxStep } });

// helpers over a Run (tools/validate-examples/behave.mjs): a trace, or the difference of two traces
export const arr = (R, a, b) => { const x = R.get(a); if (!b) return x; const y = R.get(b); const o = new Float64Array(x.length); for (let i = 0; i < x.length; i++) o[i] = x[i] - y[i]; return o; };
export function stat(R, x, t0, t1) {
  const T = R.time; let lo = Infinity, hi = -Infinity, s = 0, s2 = 0, n = 0, I = 0;
  for (let i = 0; i < T.length; i++) if (T[i] >= t0 && T[i] <= t1) {
    const y = x[i]; if (y < lo) lo = y; if (y > hi) hi = y;
    if (i) { const dt = T[i] - T[i - 1]; s += y * dt; s2 += y * y * dt; I += dt; } n++;
  }
  return { min: lo, max: hi, mean: I ? s / I : NaN, rms: I ? Math.sqrt(s2 / I) : NaN, pp: hi - lo, n };
}
/** product of two traces (power) */
export const mul = (a, b) => { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] * b[i]; return o; };
/** rising crossings of a trace through thr in [t0, t1]: frequency estimate */
export function freq(R, x, thr, t0, t1) {
  const T = R.time, c = [];
  for (let i = 1; i < T.length; i++) if (T[i] >= t0 && T[i] <= t1 && x[i - 1] <= thr && x[i] > thr) c.push(T[i - 1] + (thr - x[i - 1]) / (x[i] - x[i - 1]) * (T[i] - T[i - 1]));
  return c.length < 2 ? 0 : (c.length - 1) / (c[c.length - 1] - c[0]);
}
/** duty: fraction of [t0, t1] in which x is above thr */
export function duty(R, x, thr, t0, t1) {
  const T = R.time; let hi = 0, tot = 0;
  for (let i = 1; i < T.length; i++) { const a = Math.max(T[i - 1], t0), b = Math.min(T[i], t1); if (b <= a) continue; tot += b - a; if (x[i] > thr) hi += b - a; }
  return tot ? hi / tot : 0;
}
export const want = (R, what, got, w, tol, unit = '') => { R.logs.push(`${what} = ${got.toPrecision(4)}${unit} (want ${w} +- ${tol})`); return Math.abs(got - w) <= tol ? [] : [`${what}: ${got.toPrecision(4)}${unit}, expected ${w} +- ${tol}`]; };
export const below = (R, what, got, lim, unit = '') => { R.logs.push(`${what} = ${got.toPrecision(4)}${unit} (limit ${lim})`); return got < lim ? [] : [`${what}: ${got.toPrecision(4)}${unit}, limit ${lim}`]; };
export const above = (R, what, got, lim, unit = '') => { R.logs.push(`${what} = ${got.toPrecision(4)}${unit} (minimum ${lim})`); return got > lim ? [] : [`${what}: ${got.toPrecision(4)}${unit}, minimum ${lim}`]; };

/** Net membership of every pin of a built document: union of wire ends, labels of the same name and ground symbols (net "0"). */
export function pinNets(doc) {
  const par = new Map();
  const find = (k) => { if (!par.has(k)) par.set(k, k); while (par.get(k) !== k) { par.set(k, par.get(par.get(k))); k = par.get(k); } return k; };
  const uni = (a, b) => { const x = find(a), y = find(b); if (x !== y) par.set(x, y); };
  const K = (p) => p[0] + ',' + p[1];
  for (const w of doc.wires || []) for (let i = 0; i + 3 < w.length; i += 2) uni(w[i] + ',' + w[i + 1], w[i + 2] + ',' + w[i + 3]);
  const byName = new Map();
  for (const l of doc.labels || []) { const k = K(l.at); find(k); if (byName.has(l.name)) uni(k, byName.get(l.name)); else byName.set(l.name, k); }
  for (const p of doc.parts) if (p.type === 'gnd') for (const q of p.pins) { find(K(q)); if (byName.has('0')) uni(K(q), byName.get('0')); else byName.set('0', K(q)); }
  const net = (pt) => find(K(pt));
  return { net, same: (a, b) => net(a) === net(b), nameOf: (nm) => byName.has(nm) ? find(byName.get(nm)) : null };
}

/** Is there a galvanic (conducting, not capacitive or magnetic) path between two named nets? Capacitors, transformer windings of
 *  different groups and the two sides of an optocoupler are not conduction paths; every other part joins all its pins.
 *  `groups`: part id -> array of pin-index groups that conduct among themselves (default: all pins of the part). */
export function galvanic(doc, nameA, nameB, groups = {}) {
  const N = pinNets(doc);
  const a = N.nameOf(nameA), b = N.nameOf(nameB);
  if (a === null || b === null) return { path: false, why: `net ${a === null ? nameA : nameB} not found` };
  const adj = new Map();
  const link = (x, y) => { if (!adj.has(x)) adj.set(x, new Set()); if (!adj.has(y)) adj.set(y, new Set()); adj.get(x).add(y); adj.get(y).add(x); };
  for (const p of doc.parts) {
    if (p.type === 'cap' || p.type === 'gnd') continue;
    const gs = groups[p.id] || (p.type === 'xfmr_wdg' ? (p.p.windings || []).reduce((acc, w) => { const n = w.pins.length; acc.out.push(Array.from({ length: n }, (_, i) => acc.k + i)); acc.k += n; return acc; }, { k: 0, out: [] }).out : [p.pins.map((_, i) => i)]);
    for (const g of gs) for (let i = 1; i < g.length; i++) link(N.net(p.pins[g[0]]), N.net(p.pins[g[i]]));
  }
  const seen = new Set([a]), q = [a];
  while (q.length) { const x = q.pop(); if (x === b) return { path: true }; for (const y of adj.get(x) || []) if (!seen.has(y)) { seen.add(y); q.push(y); } }
  return { path: false };
}

/** Amplitude of the harmonic of frequency f in x over [t0, t1] (whole periods), by trapezoid correlation with sin and cos. */
export function harm(R, x, f, t0, t1) {
  const T = R.time, w = 2 * Math.PI * f; let a = 0, b = 0;
  for (let i = 1; i < T.length; i++) {
    const p = Math.max(T[i - 1], t0), q = Math.min(T[i], t1); if (q <= p) continue;
    const u = (z) => x[i - 1] + (x[i] - x[i - 1]) * (z - T[i - 1]) / (T[i] - T[i - 1]);
    const y0 = u(p), y1 = u(q);
    a += 0.5 * (y0 * Math.sin(w * p) + y1 * Math.sin(w * q)) * (q - p);
    b += 0.5 * (y0 * Math.cos(w * p) + y1 * Math.cos(w * q)) * (q - p);
  }
  return 2 * Math.hypot(a, b) / (t1 - t0);
}
/** Power factor, THD (harmonics 2 to 21) and rms values of a line current x against the line voltage v, over whole cycles of f. */
export function pf(R, v, x, f, t0, t1) {
  const vi = mul(v, x), P = stat(R, vi, t0, t1).mean, Vr = stat(R, v, t0, t1).rms, Ir = stat(R, x, t0, t1).rms;
  const a1 = harm(R, x, f, t0, t1); let s = 0;
  for (let k = 2; k <= 21; k++) s += harm(R, x, k * f, t0, t1) ** 2;
  return { P, Vr, Ir, pf: P / (Vr * Ir), thd: Math.sqrt(s) / a1, i1: a1 / Math.SQRT2 };
}
/** Widths (s) of the pulses of x above thr in [t0, t1]. */
export function widths(R, x, thr, t0, t1) {
  const T = R.time, out = []; let up = null;
  for (let i = 1; i < T.length; i++) {
    if (T[i] < t0 || T[i] > t1) continue;
    if (x[i - 1] <= thr && x[i] > thr) up = T[i - 1] + (thr - x[i - 1]) / (x[i] - x[i - 1]) * (T[i] - T[i - 1]);
    else if (x[i - 1] > thr && x[i] <= thr && up !== null) out.push(T[i - 1] + (thr - x[i - 1]) / (x[i] - x[i - 1]) * (T[i] - T[i - 1]) - up);
  }
  return out;
}

/** Loop gain T = -V(m) / V(n) of a series-injection loop break (AC result A of behave.mjs): [dB, phase deg wrapped to -360..0] at f. */
export function loopAt(A, m, n, f) {
  const db = A.db(m, f) - A.db(n, f);
  let ph = A.ph(m, f) - A.ph(n, f) + 180;
  ph = ((ph % 360) + 360) % 360 - 360;
  return [db, ph];
}
/** First unity-gain crossover (Hz), phase margin (deg) and gain margin (dB, at the first -180 crossing above it) of that loop, on a log grid. */
export function loopMargins(A, m, n, f0 = 100, f1 = 1e6) {
  let fx = NaN, pm = NaN, gm = NaN, prev = null;
  for (let k = 0; k <= 600; k++) {
    const f = f0 * (f1 / f0) ** (k / 600), [db, ph] = loopAt(A, m, n, f);
    if (prev) {
      if (Number.isNaN(fx) && prev.db >= 0 && db < 0) { fx = f; pm = 180 + ph; }
      if (!Number.isNaN(fx) && Number.isNaN(gm) && prev.ph > -180 && ph <= -180) gm = -db;
    }
    prev = { db, ph };
  }
  return { fx, pm, gm };
}
