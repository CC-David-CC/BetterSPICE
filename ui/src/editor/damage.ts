// Did the live frame change anything the schematic can show? While the simulation runs the engine posts a frame per
// animation frame, and at the default timebase most of them differ from the last one drawn by far less than a pixel can
// show (a wire colour is one of a few hundred steps, a lit LED one of 256 levels). The editor compares each new frame with
// the one it last drew and redraws only when a node voltage, a part current, a wire current or a part's extra readout moved
// by more than REL of its size (2^-12: sixteen times finer than the 8-bit steps of any colour, ten times finer than the
// last digit of any number the symbols print). The reference is the frame last DRAWN, not the previous frame, so a slow
// drift is drawn as soon as it adds up to REL: nothing is ever held back for longer than that.
import type { LiveFrame } from '../state/sim';

const REL = 1 / 4096;
const ABS_V = 1e-6, ABS_I = 1e-12, ABS_X = 1e-9;

function moved(a: number, b: number, abs: number): boolean {
  if (a === b) return false;
  if (!(Number.isFinite(a) && Number.isFinite(b))) return !(a !== a && b !== b); // NaN to NaN: same
  return Math.abs(a - b) > REL * Math.max(Math.abs(a), Math.abs(b)) + abs;
}

export class FrameDamage {
  private nodeV = new Float64Array(0);
  private wireI = new Float64Array(0);
  private pinI = new Float64Array(0);
  private extra: number[] = [];
  private npart = -1;
  private have = false;

  /** forget the reference: the next frame counts as changed */
  reset() { this.have = false; }

  private static pins(f: LiveFrame): number { let n = 0; for (const p of f.pinI) n += p ? p.length : 0; return n; }
  private static extras(f: LiveFrame, out?: number[]): number {
    let n = 0;
    const ex = f.extra;
    if (ex) for (const id in ex) { const o = ex[id]; for (const k in o) { if (out) out.push(o[k]); n++; } }
    return n;
  }

  /** true when `f` differs visibly from the frame last captured */
  changed(f: LiveFrame): boolean {
    if (!this.have) return true;
    const nv = f.nodeV, wi = f.wireI;
    if (nv.length !== this.nodeV.length || wi.length !== this.wireI.length || f.pinI.length !== this.npart) return true;
    for (let i = 0; i < nv.length; i++) if (moved(nv[i], this.nodeV[i], ABS_V)) return true;
    for (let i = 0; i < wi.length; i++) if (moved(wi[i], this.wireI[i], ABS_I)) return true;
    let k = 0;
    for (const p of f.pinI) {
      if (!p) continue;
      for (let j = 0; j < p.length; j++, k++) if (k >= this.pinI.length || moved(p[j], this.pinI[k], ABS_I)) return true;
    }
    if (k !== this.pinI.length) return true;
    const ex = f.extra;
    if (ex) {
      let e = 0;
      for (const id in ex) { const o = ex[id]; for (const key in o) { if (e >= this.extra.length || moved(o[key], this.extra[e], ABS_X)) return true; e++; } }
      if (e !== this.extra.length) return true;
    } else if (this.extra.length) return true;
    return false;
  }

  /** remember `f` as the frame on screen */
  capture(f: LiveFrame) {
    const nv = f.nodeV, wi = f.wireI;
    if (this.nodeV.length !== nv.length) this.nodeV = new Float64Array(nv.length);
    if (this.wireI.length !== wi.length) this.wireI = new Float64Array(wi.length);
    for (let i = 0; i < nv.length; i++) this.nodeV[i] = nv[i];
    for (let i = 0; i < wi.length; i++) this.wireI[i] = wi[i];
    const np = FrameDamage.pins(f);
    if (this.pinI.length !== np) this.pinI = new Float64Array(np);
    let k = 0;
    for (const p of f.pinI) { if (!p) continue; for (let j = 0; j < p.length; j++) this.pinI[k++] = p[j]; }
    this.extra.length = 0;
    FrameDamage.extras(f, this.extra);
    this.npart = f.pinI.length;
    this.have = true;
  }
}
