// The live scope's recording. It is kept at one rate whatever the zoom, so zooming only changes what is read back:
//   level 0 holds the rows as they came; every 4 entries of a level become one min / max entry of the next (in the order
//   the two extremes happened), like the mipmaps of an image.
// Each level is a ring, so memory is bounded and nothing is ever rewritten: when level 0 is full its oldest rows go, and
// that stretch stays visible at the next level's coarser spacing (a whole-run halving took every zoom's detail with it).
// A read takes the finest level that fits its point budget, so its cost depends on the plot's size, not on the run's
// length: a zoomed-out view of millions of rows costs what a screenful does. Pure, no app state.

/** Entries of a level that become one entry of the next. */
const RATIO = 4;
const FIRST_SIZE = 1024;
/** Upper levels keep at least this many entries, far enough for the whole of any run (level 6 alone spans 268 M rows). */
const MIN_CAP = 1 << 16;
/** Each level keeps a third of the entries of the one below, so it reaches further back (each entry spans 4). */
const CAP_DIV = 3;
const MAX_LEVELS = 14;
export const RECORD_BYTES = 192 * 1024 * 1024;
/** Reads that stay intact at once: the one being drawn, the one rendered and the newest. */
const VIEW_BUFFERS = 4;

export interface ViewPiece { a: number; b: number; budget: number }
export interface View { x: Float64Array; v: Float64Array[]; n: number }

class Level {
  size = FIRST_SIZE;
  n = 0;
  head = 0;
  t0 = new Float64Array(FIRST_SIZE);
  t1: Float64Array;
  a: Float32Array[];
  b: Float32Array[];
  /** entries since the last merge into the next level */
  pending = 0;
  k: number;
  cap: number;
  constructor(k: number, cap: number, traces: number) {
    this.k = k; this.cap = cap;
    this.t1 = k ? new Float64Array(FIRST_SIZE) : this.t0;
    this.a = Array.from({ length: traces }, () => new Float32Array(FIRST_SIZE).fill(NaN));
    this.b = k ? Array.from({ length: traces }, () => new Float32Array(FIRST_SIZE).fill(NaN)) : this.a;
  }
  /** Physical index of the i-th oldest entry. */
  at(i: number) { const p = this.head - this.n + i; return p < 0 ? p + this.size : p; }
  /** Room for one more entry; returns where it goes. */
  slot(): number {
    if (this.n === this.size && this.size < this.cap) {
      // still linear: a ring only wraps once it has reached its final size
      const size = Math.min(this.size * 2, this.cap);
      const times = (o: Float64Array) => { const c = new Float64Array(size); c.set(o); return c; };
      const vals = (o: Float32Array) => { const c = new Float32Array(size).fill(NaN); c.set(o); return c; };
      const same = this.t1 === this.t0, sameV = this.b === this.a;
      this.t0 = times(this.t0);
      this.t1 = same ? this.t0 : times(this.t1);
      this.a = this.a.map(vals);
      this.b = sameV ? this.a : this.b.map(vals);
      this.size = size;
      this.head = this.n;
    }
    const p = this.head;
    this.head = p + 1 === this.size ? 0 : p + 1;
    if (this.n < this.size) this.n++;
    return p;
  }
  /** First logical index with t0 >= t. */
  lower(t: number): number {
    let lo = 0, hi = this.n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.t0[this.at(m)] < t) lo = m + 1; else hi = m; }
    return lo;
  }
}

export class TraceRecord {
  private levels: Level[] = [];
  private traces: number;
  private caps: number[];
  private bufs: { x: Float64Array; v: Float64Array[] }[] = Array.from({ length: VIEW_BUFFERS }, () => ({ x: new Float64Array(0), v: [] }));
  private nextBuf = 0;
  /** rows ever pushed */
  rows = 0;
  private bytes: number;
  constructor(traces: number, bytes = RECORD_BYTES) {
    this.traces = traces;
    this.bytes = bytes;
    this.caps = this.capsFor(traces);
    this.levels = [new Level(0, this.caps[0], traces)];
  }
  private capsFor(traces: number): number[] {
    const first = Math.max(MIN_CAP, Math.floor((this.bytes / 2) / (8 + 4 * traces)));
    const out = [first];
    for (let k = 1; k < MAX_LEVELS; k++) out.push(Math.max(MIN_CAP, Math.floor(out[k - 1] / CAP_DIV)));
    return out;
  }
  get empty() { return this.levels[0].n === 0; }
  /** Time of the newest row. */
  get newest(): number { const l = this.levels[0]; return l.n ? l.t0[l.at(l.n - 1)] : 0; }
  /** Time of the oldest thing still recorded, at any level. */
  get oldest(): number {
    let t = Infinity;
    for (const l of this.levels) if (l.n) t = Math.min(t, l.t0[l.at(0)]);
    return t === Infinity ? 0 : t;
  }
  /** Rows level 0 still holds and how far back they reach (for tests and the status line). */
  get detail() { const l = this.levels[0]; return { rows: l.n, from: l.n ? l.t0[l.at(0)] : 0 }; }
  get levelCount() { return this.levels.length; }
  /** Bytes the arrays take now (they grow as the run does). */
  get allocated() { return this.levels.reduce((s, l) => s + l.size * (8 + (l.k ? 8 : 0) + 4 * this.traces * (l.k ? 2 : 1)), 0); }

  /** Append one row; vals[j] is trace j's value. */
  push(t: number, vals: ArrayLike<number>) {
    const l = this.levels[0], p = l.slot();
    l.t0[p] = t;
    for (let j = 0; j < this.traces; j++) l.a[j][p] = vals[j];
    this.rows++;
    if (++l.pending === RATIO) this.merge(0);
  }

  private merge(k: number) {
    const from = this.levels[k];
    from.pending = 0;
    if (k + 1 >= MAX_LEVELS) return;
    let up = this.levels[k + 1];
    if (!up) { up = new Level(k + 1, this.caps[k + 1], this.traces); this.levels.push(up); }
    const q0 = from.at(from.n - RATIO), size = from.size, p = up.slot();
    const idx = (i: number) => { const q = q0 + i; return q >= size ? q - size : q; };
    up.t0[p] = from.t0[idx(0)];
    up.t1[p] = from.t1[idx(RATIO - 1)];
    const pair = k > 0;
    for (let j = 0; j < this.traces; j++) {
      const A = from.a[j], B = from.b[j];
      let lo = NaN, hi = NaN, loAt = 0, hiAt = 0, seq = 0;
      for (let i = 0; i < RATIO; i++) {
        const q = idx(i), y = A[q];
        if (y === y) { if (!(lo <= y)) { lo = y; loAt = seq; } if (!(hi >= y)) { hi = y; hiAt = seq; } }
        seq++;
        if (pair) {
          const z = B[q];
          if (z === z) { if (!(lo <= z)) { lo = z; loAt = seq; } if (!(hi >= z)) { hi = z; hiAt = seq; } }
          seq++;
        }
      }
      up.a[j][p] = loAt <= hiAt ? lo : hi;
      up.b[j][p] = loAt <= hiAt ? hi : lo;
    }
    if (++up.pending === RATIO) this.merge(k + 1);
  }

  /** The traces in a new order: map[j] is new trace j's old index, or -1 for a new trace (no data yet). */
  remap(map: number[]) {
    this.traces = map.length;
    for (const l of this.levels) {
      const pick = (arr: Float32Array[]) => map.map(i => (i >= 0 && arr[i] ? arr[i] : new Float32Array(l.size).fill(NaN)));
      const same = l.b === l.a;
      l.a = pick(l.a);
      l.b = same ? l.a : pick(l.b);
    }
  }

  /** Copy of the record over the pieces (oldest first, not overlapping), with x relative to tEnd. Each piece takes the
   *  finest level with at most `budget` entries in it; what that level no longer holds comes from a coarser one. */
  view(pieces: ViewPiece[], tEnd: number, fresh = false): View {
    // The buffers take turns: a plot draws after it rendered, and by then a newer read may have been made. In one shared
    // buffer that read overwrote the older one, so the plot drew the newer rows on the older time axis and the next frame
    // put them back: the trace jumped left and right. (`fresh`: a copy the caller keeps.)
    const buf = this.bufs[this.nextBuf];
    if (!fresh) this.nextBuf = (this.nextBuf + 1) % this.bufs.length;
    const out = { n: 0, last: -Infinity, x: fresh ? new Float64Array(0) : buf.x, v: fresh ? [] as Float64Array[] : buf.v };
    if (out.v.length !== this.traces) out.v = Array.from({ length: this.traces }, () => new Float64Array(out.x.length));
    for (const p of pieces) this.emit(p.a, p.b, p.budget, tEnd, out, 0);
    if (!fresh) { buf.x = out.x; buf.v = out.v; }
    return { x: out.x.subarray(0, out.n), v: out.v.map(a => a.subarray(0, out.n)), n: out.n };
  }

  private emit(a: number, b: number, budget: number, tEnd: number, out: { n: number; last: number; x: Float64Array; v: Float64Array[] }, depth: number) {
    if (!(a < b) || depth > MAX_LEVELS * 2) return;
    let lv: Level | null = null, i0 = 0, i1 = 0;
    for (const l of this.levels) {
      const s = l.lower(a), e = l.lower(b);
      if (e <= s) continue;
      lv = l; i0 = s; i1 = e;
      if (e - s <= budget) break;
    }
    if (!lv) return;
    const first = lv.t0[lv.at(0)];
    // older than this level still holds
    if (a < first) this.emit(a, first, budget, tEnd, out, depth + 1);
    // the entry before the piece, so the line comes in from outside it
    if (i0 > 0) i0--;
    const pair = lv.k > 0, need = out.n + (i1 - i0) * (pair ? 2 : 1);
    if (need > out.x.length) {
      const size = Math.max(need, out.x.length * 2, 1024);
      const grow = (o: Float64Array) => { const c = new Float64Array(size); c.set(o.subarray(0, out.n)); return c; };
      out.x = grow(out.x);
      out.v = out.v.map(grow);
    }
    const nt = this.traces, x = out.x, vs = out.v;
    let n = out.n, last = out.last;
    for (let i = i0; i < i1; i++) {
      const p = lv.at(i), t0 = lv.t0[p];
      if (t0 > last) {
        x[n] = t0 - tEnd;
        for (let j = 0; j < nt; j++) vs[j][n] = lv.a[j][p];
        n++; last = t0;
      }
      if (pair) {
        const t1 = lv.t1[p];
        // (an entry's second point past the piece's end would hide the finer piece that follows)
        if (t1 > last && t1 < b) {
          x[n] = t1 - tEnd;
          for (let j = 0; j < nt; j++) vs[j][n] = lv.b[j][p];
          n++; last = t1;
        }
      }
    }
    out.n = n; out.last = last;
    // newer than this level's last entry (rows not yet merged up)
    if (b > last) {
      let more = false;
      for (const l of this.levels) if (l.n && l.t0[l.at(l.n - 1)] > last) { more = true; break; }
      if (more) this.emit(last * (1 + Number.EPSILON) + Number.MIN_VALUE, b, budget, tEnd, out, depth + 1);
    }
  }
}
