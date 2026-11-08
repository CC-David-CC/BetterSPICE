// The live engine's whole frame (every node voltage and pin current) at the scope's sample spacing, so a paused playhead
// reads the moment under it, not the nearest of the UI's ~30-per-second copies. One flat buffer, no object per frame.
// When the budget is full every other frame goes and the spacing doubles (like the scope history): a long run keeps its
// start at a coarser spacing.

const MAX_FLOATS = 8e6;
const MAX_FRAMES = 1 << 18;

export class SnapRing {
  private buf = new Float64Array(0);
  private rec = 0;
  private nv = 0;
  private cap = 0;
  private n = 0;
  private stride = 1;
  private skip = 0;
  private lastT = -Infinity;
  /** `tail`: a short memory of the newest frames at a fixed spacing (the Energy view): when full the oldest half goes and the
   *  spacing stays, where the playhead's ring thins itself and doubles the spacing */
  private tail: boolean;
  constructor(tail = false) { this.tail = tail; }

  reset() { this.n = 0; this.stride = 1; this.skip = 0; this.lastT = -Infinity; this.rec = 0; this.buf = new Float64Array(0); }
  get count() { return this.n; }
  get spacing() { return this.stride; }

  push(t: number, nodeV: Float64Array, pinI: Float64Array) {
    const rec = 1 + nodeV.length + pinI.length;
    // the circuit changed shape, or the run went back in time: what is stored belongs to another run
    if (rec !== this.rec || t < this.lastT) {
      this.reset();
      this.rec = rec; this.nv = nodeV.length;
      this.cap = Math.max(64, Math.min(MAX_FRAMES, Math.floor((this.tail ? 3e6 : MAX_FLOATS) / rec)));
    }
    if (t === this.lastT) return;
    if (this.skip > 0) { this.skip--; return; }
    this.skip = this.stride - 1;
    if (this.n === this.cap && this.tail) {
      const keep = this.n >> 1;
      this.buf.copyWithin(0, (this.n - keep) * rec, this.n * rec);
      this.n = keep;
    } else if (this.n === this.cap) {
      for (let k = 1; 2 * k < this.n; k++) this.buf.copyWithin(k * rec, 2 * k * rec, (2 * k + 1) * rec);
      this.n = (this.n + 1) >> 1;
      this.stride *= 2; this.skip = this.stride - 1;
    }
    if ((this.n + 1) * rec > this.buf.length) {
      const grown = new Float64Array(Math.min(this.cap, Math.max(256, this.n * 2)) * rec);
      grown.set(this.buf.subarray(0, this.n * rec));
      this.buf = grown;
    }
    const o = this.n * rec;
    this.buf[o] = t; this.buf.set(nodeV, o + 1); this.buf.set(pinI, o + 1 + nodeV.length);
    this.n++; this.lastT = t;
  }

  /** The stored frames after run time `from`, at most about `max` of them (every k-th, the newest always), as one flat copy:
   *  per frame [t, node voltages, pin currents]. For the Energy view, which averages over what the engine really did
   *  between two UI frames instead of the one frame it was shown. */
  range(from: number, max: number): { n: number; rec: number; nv: number; data: Float64Array } | null {
    if (!this.n) return null;
    const rec = this.rec, b = this.buf;
    let lo = 0, hi = this.n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (b[m * rec] <= from) lo = m + 1; else hi = m; }
    const count = this.n - lo;
    if (count <= 0) return null;
    const step = Math.max(1, Math.ceil(count / Math.max(2, max)));
    const picks: number[] = [];
    for (let k = lo; k < this.n; k += step) picks.push(k);
    if (picks[picks.length - 1] !== this.n - 1) picks.push(this.n - 1);
    const data = new Float64Array(picks.length * rec);
    picks.forEach((k, i) => data.set(b.subarray(k * rec, (k + 1) * rec), i * rec));
    return { n: picks.length, rec, nv: this.nv, data };
  }

  /** The stored frame nearest to run time t (copies, ready to transfer). */
  at(t: number): { time: number; nodeV: Float64Array; pinI: Float64Array } | null {
    if (!this.n) return null;
    const rec = this.rec, b = this.buf;
    let lo = 0, hi = this.n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (b[m * rec] < t) lo = m + 1; else hi = m; }
    if (lo > 0 && Math.abs(b[(lo - 1) * rec] - t) < Math.abs(b[lo * rec] - t)) lo--;
    const o = lo * rec;
    return { time: b[o], nodeV: b.slice(o + 1, o + 1 + this.nv), pinI: b.slice(o + 1 + this.nv, o + rec) };
  }
}
