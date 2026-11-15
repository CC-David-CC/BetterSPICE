// LU with partial pivoting on a flat row-major matrix (S x S), two ways with the same bits:
// - DenseLu: the dense algorithm (the pivot is the largest |entry| at or below the diagonal, the first of equals; rows
//   swapped; only nonzero multipliers and nonzero pivot-row entries used), kept as the reference;
// - Lu: the same algorithm on the sparsity pattern of the last factorization (sparse refactor). The pattern of A (every
//   position that has held a nonzero), the pivot order and the fill are kept from one factorization to the next; each
//   factorization checks that A has no nonzero outside the pattern and that every pivot the dense search would choose is
//   the one kept, else it runs the dense algorithm and keeps its pattern and order. The rows are not moved (a position's
//   row is perm[position]); every entry gets the same updates in the same order as in the dense algorithm and every solve
//   sums the same products in the same order, so the results are bit for bit those of DenseLu (ui/tests/js-sparse-lu-f18).

/** Dense LU with partial pivoting (the reference of Lu). */
export class DenseLu {
  S = 0;
  M = new Float64Array(0);
  perm = new Int32Array(0);
  idx = new Int32Array(0);
  /** the rows below the pivot with a nonzero in its column (factor's work list) */
  rows = new Int32Array(0);
  /** Column index where factoring failed (singular), or -1. */
  failCol = -1;

  /** Factor a copy of A (S x S). Returns false when singular. */
  factor(A: Float64Array, S: number): boolean {
    if (this.S !== S) {
      this.S = S; this.M = new Float64Array(S * S); this.perm = new Int32Array(S); this.idx = new Int32Array(S); this.rows = new Int32Array(S);
    }
    const M = this.M, perm = this.perm, idx = this.idx, rows = this.rows;
    M.set(A.subarray(0, S * S));
    for (let i = 0; i < S; i++) perm[i] = i;
    this.failCol = -1;
    for (let c = 0; c < S; c++) {
      // the pivot (the largest |M[r][c]|, r >= c, the first of equals) and the rows below with a nonzero in column c, in one
      // pass: the elimination then visits only those rows (each row's update is its own, so the order of the rows does not
      // change a bit, and a row whose entry is 0 was skipped before as well)
      const dc = M[c * S + c];
      let piv = c, max = Math.abs(dc), nr = 0;
      for (let r = c + 1; r < S; r++) {
        const e = M[r * S + c];
        if (e !== 0) { rows[nr++] = r; const v = Math.abs(e); if (v > max) { max = v; piv = r; } }
      }
      if (max < 1e-18) { this.failCol = c; return false; }
      if (piv !== c) {
        const o1 = c * S, o2 = piv * S;
        for (let k = 0; k < S; k++) { const t = M[o1 + k]; M[o1 + k] = M[o2 + k]; M[o2 + k] = t; }
        const tp = perm[c]; perm[c] = perm[piv]; perm[piv] = tp;
        // row piv now holds the old row c: it stays in the list only when that row had a nonzero in column c
        if (dc === 0) { let w = 0; for (let j = 0; j < nr; j++) if (rows[j] !== piv) rows[w++] = rows[j]; nr = w; }
      }
      const oc = c * S, d = M[oc + c];
      // the nonzero columns of the pivot row once, then only those in every row below (the same operations in the same
      // order as the full loop that skipped the zeros, so the same bits)
      let nk = 0;
      for (let k = c + 1; k < S; k++) if (M[oc + k] !== 0) idx[nk++] = k;
      for (let q = 0; q < nr; q++) {
        const r = rows[q], or = r * S;
        const f = M[or + c];
        if (f === 0) continue;
        const m = f / d;
        M[or + c] = m;
        for (let j = 0; j < nk; j++) { const k = idx[j]; M[or + k] -= m * M[oc + k]; }
      }
    }
    return true;
  }

  /** Solve with the last factorization: x = A^-1 z. */
  solve(z: Float64Array, x: Float64Array) {
    const S = this.S, M = this.M, perm = this.perm;
    for (let i = 0; i < S; i++) x[i] = z[perm[i]];
    for (let r = 1; r < S; r++) {
      const or = r * S;
      let s = x[r];
      for (let k = 0; k < r; k++) { const m = M[or + k]; if (m !== 0) s -= m * x[k]; }
      x[r] = s;
    }
    for (let r = S - 1; r >= 0; r--) {
      const or = r * S;
      let s = x[r];
      for (let k = r + 1; k < S; k++) { const m = M[or + k]; if (m !== 0) s -= m * x[k]; }
      x[r] = s / M[or + r];
    }
  }
}

/** One pivot order and the pattern of its factors (Lu): per column c the row at position c before the pivot search, the
 *  pivot row, the candidates (the rows at positions after c that can hold an entry in column c, in position order), the
 *  rows eliminated and the pivot row's columns after c (its U row); per position the columns of its row's multipliers. */
interface LuSym {
  rowAt: Int32Array; pivRow: Int32Array;
  cPtr: Int32Array; cRow: Int32Array; ePtr: Int32Array; eRow: Int32Array; uPtr: Int32Array; uCol: Int32Array;
  lPtr: Int32Array; lCol: Int32Array; used: number;
  // the same, compiled to positions in M: per column whether it has candidates or rows to eliminate (else only the
  // pivot's size is checked), the diagonal before the search, each candidate's entry in the column, the pivot; per row
  // eliminated its multiplier's place and its updates (target, the pivot row's entry it takes)
  busy: Uint8Array; dg: Int32Array; cF: Int32Array; pF: Int32Array; eF: Int32Array; oPtr: Int32Array; oT: Int32Array; oS: Int32Array;
}
/** the pivot orders kept (an MNA matrix of a switching circuit goes between a few as its parts switch) */
const LU_KEEP = 256;

export class Lu {
  S = 0;
  /** the factors by original row: a row's multipliers (the columns before its position) and its U entries */
  M = new Float64Array(0);
  /** position -> original row */
  perm = new Int32Array(0);
  /** Column index where factoring failed (singular), or -1. */
  failCol = -1;
  /** factorizations along a kept pattern, with a switch to another kept order on the way, with the dense algorithm (from
   *  the start, or from the column where the pivot differed), and the new nonzero positions of A seen */
  stats = { sparse: 0, switched: 0, dense: 0, denseFrom: 0, newEntry: 0, trusted: 0 };
  /** 1 at every position outside the pattern of A (the stamp guard of devices.ts watches these) */
  mask = new Uint8Array(0);
  /** counts the pattern's resets (a new size): a matrix found zero outside the pattern stays so while this is the same
   *  (the pattern only grows in between) */
  epoch = 0;
  /** tests: every trusted factorization checks A outside the pattern too, and every factorization and solve is done by
   *  DenseLu as well and compared bit for bit (Object.is on every factor entry, the pivot order and the solution); a
   *  difference throws */
  static verify = false;
  private ref: DenseLu | null = null;
  // the pattern of A (membership by position), the positions outside it, its rows (sorted columns) for the products
  private inA = new Uint8Array(0);
  private outA = new Int32Array(0);
  private aPtr = new Int32Array(1);
  private aCol = new Int32Array(0);
  private syms: LuSym[] = [];
  private cur: LuSym | null = null;
  private tick = 0;
  private idx = new Int32Array(0);
  private rows = new Int32Array(0);
  private rowAtW = new Int32Array(0);
  private pivW = new Int32Array(0);

  private resize(S: number) {
    this.S = S; this.M = new Float64Array(S * S); this.perm = new Int32Array(S); this.idx = new Int32Array(S); this.rows = new Int32Array(S);
    this.inA = new Uint8Array(S * S); this.rowAtW = new Int32Array(S); this.pivW = new Int32Array(S);
    this.syms = []; this.cur = null; this.epoch++; this.patA();
  }

  /** the positions outside the pattern of A, and its rows */
  private patA() {
    const S = this.S, inA = this.inA, out: number[] = [], ptr = new Int32Array(S + 1), col: number[] = [];
    for (let r = 0; r < S; r++) {
      for (let k = 0; k < S; k++) { if (inA[r * S + k]) col.push(k); else out.push(r * S + k); }
      ptr[r + 1] = col.length;
    }
    this.outA = Int32Array.from(out); this.aPtr = ptr; this.aCol = Int32Array.from(col);
    const mask = new Uint8Array(S * S); for (const i of this.outA) mask[i] = 1; this.mask = mask;
  }

  /** Whether there is a pattern of A (and so a mask) for this size. */
  ready(): boolean { return this.cur !== null; }

  /** Whether B (S x S, this size) is zero at every position outside the pattern of A (false before a pattern). */
  zeroOutside(B: Float64Array, S: number): boolean {
    if (this.S !== S || !this.cur) return false;
    const out = this.outA;
    for (let j = 0; j < out.length; j++) if (B[out[j]] !== 0) return false;
    return true;
  }

  /** Factor a copy of A (S x S). Returns false when singular. `trusted`: the caller knows that A is zero outside the
   *  pattern (a matrix zeroOutside found so in this epoch, plus stamps the guard saw leave no nonzero outside it), so the
   *  check of those positions is left out. */
  factor(A: Float64Array, S: number, trusted = false): boolean {
    if (!Lu.verify) return this.factor0(A, S, trusted);
    const ok = this.factor0(A, S, trusted), d = this.ref ?? (this.ref = new DenseLu()), okD = d.factor(A, S);
    if (ok !== okD || (!ok && this.failCol !== d.failCol)) throw new Error(`Lu: factor ${ok} at column ${this.failCol}, DenseLu ${okD} at ${d.failCol}`);
    if (ok) for (let r = 0; r < S; r++) {
      if (this.perm[r] !== d.perm[r]) throw new Error(`Lu: pivot row ${this.perm[r]} at ${r}, DenseLu ${d.perm[r]}`);
      for (let k = 0; k < S; k++) if (!Object.is(this.M[this.perm[r] * S + k], d.M[r * S + k])) throw new Error(`Lu: factor entry ${r},${k} ${this.M[this.perm[r] * S + k]}, DenseLu ${d.M[r * S + k]}`);
    }
    return ok;
  }
  private factor0(A: Float64Array, S: number, trusted: boolean): boolean {
    if (this.S !== S) { this.resize(S); trusted = false; }
    const M = this.M;
    M.set(A.subarray(0, S * S));
    this.failCol = -1;
    let s = this.cur;
    if (!s) return this.dense(A, 0);
    // a nonzero outside the pattern of A: the pattern grows and every kept order is built again
    const out = this.outA;
    if (!trusted) { for (let j = 0; j < out.length; j++) if (A[out[j]] !== 0) { this.stats.newEntry++; return this.dense(A, 0); } }
    else {
      this.stats.trusted++;
      if (Lu.verify) for (let j = 0; j < out.length; j++) if (A[out[j]] !== 0) throw new Error(`Lu: a nonzero outside the pattern at ${out[j]} in a trusted factorization (a matrix write the stamp guard did not see)`);
    }
    let pivRow = s.pivRow, cPtr = s.cPtr, cRow = s.cRow, ePtr = s.ePtr, busy = s.busy, dg = s.dg, cF = s.cF, pF = s.pF, eF = s.eF, oPtr = s.oPtr, oT = s.oT, oS = s.oS;
    let switched = false;
    for (let c = 0; c < S; c++) {
      // a column without candidates or rows to eliminate: its pivot is the row at c, only its size decides
      if (busy[c] === 0) { if (Math.abs(M[dg[c]]) < 1e-18) { this.failCol = c; return false; } continue; }
      // the dense pivot search over the rows that can hold an entry in column c, in position order (the same rows for
      // every kept order with the same pivots before c)
      let ch = s.rowAt[c], max = Math.abs(M[dg[c]]);
      for (let q = cPtr[c], qe = cPtr[c + 1]; q < qe; q++) {
        const e = M[cF[q]];
        if (e !== 0) { const v = Math.abs(e); if (v > max) { max = v; ch = cRow[q]; } }
      }
      if (max < 1e-18) { this.failCol = c; return false; }
      if (ch !== pivRow[c]) {
        // another pivot: a kept order with the same pivots before c and this one goes on from here, else the dense
        // algorithm does (M is the dense algorithm's matrix up to here, the rows in other places)
        const t = this.find(pivRow, c, ch);
        if (!t) return this.dense(A, c, s);
        s = t; switched = true;
        pivRow = s.pivRow; cPtr = s.cPtr; cRow = s.cRow; ePtr = s.ePtr; busy = s.busy; dg = s.dg; cF = s.cF; pF = s.pF; eF = s.eF; oPtr = s.oPtr; oT = s.oT; oS = s.oS;
      }
      // every row with an entry in column c takes m times the pivot row (its nonzero entries after c: a zero is left out,
      // as the dense algorithm's list of the pivot row's nonzero columns does)
      const d = M[pF[c]];
      for (let q = ePtr[c], qe = ePtr[c + 1]; q < qe; q++) {
        const mf = eF[q], f = M[mf];
        if (f === 0) continue;
        const m = f / d;
        M[mf] = m;
        for (let j = oPtr[q], je = oPtr[q + 1]; j < je; j++) { const pv = M[oS[j]]; if (pv !== 0) M[oT[j]] -= m * pv; }
      }
    }
    if (switched) { this.stats.switched++; this.use(s); } else this.stats.sparse++;
    this.perm.set(pivRow);
    return true;
  }

  /** a kept order with the pivots of `piv` before column c and pivot row ch at c */
  private find(piv: Int32Array, c: number, ch: number): LuSym | null {
    for (const t of this.syms) {
      const p = t.pivRow;
      if (p[c] !== ch) continue;
      let k = 0; while (k < c && p[k] === piv[k]) k++;
      if (k === c) return t;
    }
    return null;
  }

  private use(s: LuSym) { this.cur = s; s.used = ++this.tick; }

  /** The dense algorithm on M from column c0 without moving rows (M holds the dense algorithm's matrix after the columns
   *  before c0, with the pivot order of `from` there; from the start: M a copy of A, the pattern of A grown by its new
   *  nonzeros), then its pivot order and pattern kept. */
  private dense(A: Float64Array, c0: number, from: LuSym | null = null): boolean {
    const S = this.S, M = this.M, P = this.perm, idx = this.idx, rows = this.rows, rowAt = this.rowAtW, pivRow = this.pivW, inA = this.inA;
    if (c0 === 0) {
      this.stats.dense++;
      let grown = false;
      for (let i = 0; i < S * S; i++) if (A[i] !== 0 && !inA[i]) { inA[i] = 1; grown = true; }
      if (grown) { this.patA(); this.syms = []; this.cur = null; }
      for (let i = 0; i < S; i++) P[i] = i;
    } else {
      this.stats.denseFrom++;
      // the positions after the pivots before c0
      for (let i = 0; i < S; i++) P[i] = i;
      for (let c = 0; c < c0; c++) {
        const rc = from!.rowAt[c], p = from!.pivRow[c];
        rowAt[c] = rc; pivRow[c] = p;
        if (p !== rc) { let pp = c + 1; while (P[pp] !== p) pp++; P[pp] = rc; P[c] = p; }
      }
    }
    for (let c = c0; c < S; c++) {
      const rc = P[c], dc = M[rc * S + c];
      let piv = c, max = Math.abs(dc), nr = 0;
      for (let r = c + 1; r < S; r++) {
        const e = M[P[r] * S + c];
        if (e !== 0) { rows[nr++] = r; const v = Math.abs(e); if (v > max) { max = v; piv = r; } }
      }
      if (max < 1e-18) { this.failCol = c; return false; }
      rowAt[c] = rc;
      if (piv !== c) {
        P[c] = P[piv]; P[piv] = rc;
        // position piv now holds the old row at c: it is eliminated only when that row had a nonzero in column c
        if (dc === 0) { let w = 0; for (let j = 0; j < nr; j++) if (rows[j] !== piv) rows[w++] = rows[j]; nr = w; }
      }
      pivRow[c] = P[c];
      const op = P[c] * S, d = M[op + c];
      let nk = 0;
      for (let k = c + 1; k < S; k++) if (M[op + k] !== 0) idx[nk++] = k;
      for (let q = 0; q < nr; q++) {
        const or = P[rows[q]] * S;
        const f = M[or + c];
        if (f === 0) continue;
        const m = f / d;
        M[or + c] = m;
        for (let j = 0; j < nk; j++) { const k = idx[j]; M[or + k] -= m * M[op + k]; }
      }
    }
    // keep this order (the least recently used one makes room)
    const s = this.symbolic(rowAt, pivRow);
    if (this.syms.length >= LU_KEEP) { let o = 0; for (let k = 1; k < this.syms.length; k++) if (this.syms[k].used < this.syms[o].used) o = k; this.syms.splice(o, 1); }
    this.syms.push(s);
    this.use(s);
    return true;
  }

  /** The pattern of the factors for a pivot order: from the pattern of A and the fill of every elimination (a row
   *  eliminated in column c takes the pivot row's columns after c). */
  private symbolic(rowAt0: Int32Array, pivRow0: Int32Array): LuSym {
    const S = this.S, st = Uint8Array.from(this.inA), rowAt = rowAt0.slice(), pivRow = pivRow0.slice();
    const pos = new Int32Array(S); for (let i = 0; i < S; i++) pos[i] = i;
    const cR: number[] = [], eR: number[] = [], uC: number[] = [];
    const cPtr = new Int32Array(S + 1), ePtr = new Int32Array(S + 1), uPtr = new Int32Array(S + 1);
    for (let c = 0; c < S; c++) {
      const rc = rowAt[c], p = pivRow[c];
      if (pos[c] !== rc) throw new Error('Lu: pivot order out of step');
      let pp = -1;
      for (let r = c + 1; r < S; r++) { const row = pos[r]; if (st[row * S + c]) cR.push(row); if (row === p) pp = r; }
      if (p !== rc) { if (pp < 0) throw new Error('Lu: pivot row not found'); pos[pp] = rc; pos[c] = p; }
      cPtr[c + 1] = cR.length;
      const e0 = eR.length;
      for (let r = c + 1; r < S; r++) { const row = pos[r]; if (st[row * S + c]) eR.push(row); }
      ePtr[c + 1] = eR.length;
      const u0 = uC.length;
      for (let k = c + 1; k < S; k++) if (st[p * S + k]) uC.push(k);
      uPtr[c + 1] = uC.length;
      for (let q = e0; q < eR.length; q++) { const o = eR[q] * S; for (let j = u0; j < uC.length; j++) st[o + uC[j]] = 1; }
    }
    const lC: number[] = [], lPtr = new Int32Array(S + 1);
    for (let r = 0; r < S; r++) { const o = pivRow[r] * S; for (let k = 0; k < r; k++) if (st[o + k]) lC.push(k); lPtr[r + 1] = lC.length; }
    // compiled to positions in M
    const busy = new Uint8Array(S), dg = new Int32Array(S), pF = new Int32Array(S), cF = new Int32Array(cR.length), eF = new Int32Array(eR.length);
    const oPtr = new Int32Array(eR.length + 1), oT: number[] = [], oS: number[] = [];
    for (let c = 0; c < S; c++) {
      busy[c] = cPtr[c + 1] > cPtr[c] || ePtr[c + 1] > ePtr[c] ? 1 : 0;
      dg[c] = rowAt[c] * S + c; pF[c] = pivRow[c] * S + c;
      for (let q = cPtr[c]; q < cPtr[c + 1]; q++) cF[q] = cR[q] * S + c;
      for (let q = ePtr[c]; q < ePtr[c + 1]; q++) {
        const or = eR[q] * S, op = pivRow[c] * S;
        eF[q] = or + c;
        for (let j = uPtr[c]; j < uPtr[c + 1]; j++) { oT.push(or + uC[j]); oS.push(op + uC[j]); }
        oPtr[q + 1] = oT.length;
      }
    }
    return {
      rowAt, pivRow, cPtr, cRow: Int32Array.from(cR), ePtr, eRow: Int32Array.from(eR), uPtr, uCol: Int32Array.from(uC), lPtr, lCol: Int32Array.from(lC), used: 0,
      busy, dg, cF, pF, eF, oPtr, oT: Int32Array.from(oT), oS: Int32Array.from(oS),
    };
  }

  /** Solve with the last factorization: x = A^-1 z. */
  solve(z: Float64Array, x: Float64Array) {
    if (!Lu.verify || !this.ref) return this.solve0(z, x);
    const y = new Float64Array(this.S); this.ref.solve(z, y); this.solve0(z, x);
    for (let k = 0; k < this.S; k++) if (!Object.is(x[k], y[k])) throw new Error(`Lu: solution ${k} ${x[k]}, DenseLu ${y[k]}`);
  }
  private solve0(z: Float64Array, x: Float64Array) {
    const S = this.S, M = this.M, perm = this.perm, s = this.cur!;
    if (S === 0) return;
    const lPtr = s.lPtr, lCol = s.lCol, uPtr = s.uPtr, uCol = s.uCol;
    for (let i = 0; i < S; i++) x[i] = z[perm[i]];
    for (let r = 1; r < S; r++) {
      const or = perm[r] * S;
      let v = x[r];
      for (let q = lPtr[r], qe = lPtr[r + 1]; q < qe; q++) { const k = lCol[q], m = M[or + k]; if (m !== 0) v -= m * x[k]; }
      x[r] = v;
    }
    for (let r = S - 1; r >= 0; r--) {
      const or = perm[r] * S;
      let v = x[r];
      for (let q = uPtr[r], qe = uPtr[r + 1]; q < qe; q++) { const k = uCol[q], m = M[or + k]; if (m !== 0) v -= m * x[k]; }
      x[r] = v / M[or + r];
    }
  }

  /** r = z - A x over the pattern of A (each row's nonzeros in column order, as the dense loop that skips zeros), for
   *  the A last factored. */
  residual(A: Float64Array, x: Float64Array, z: Float64Array, r: Float64Array) {
    const S = this.S, ptr = this.aPtr, col = this.aCol;
    for (let i = 0; i < S; i++) {
      const o = i * S; let s = z[i];
      for (let q = ptr[i], qe = ptr[i + 1]; q < qe; q++) { const k = col[q], a = A[o + k]; if (a !== 0) s -= a * x[k]; }
      r[i] = s;
    }
  }

  /** The largest row sum of |A_ik x_k| over the pattern of A, for the A last factored. */
  rowAbsMax(A: Float64Array, x: Float64Array): number {
    const S = this.S, ptr = this.aPtr, col = this.aCol;
    let m = 0;
    for (let i = 0; i < S; i++) {
      const o = i * S; let s = 0;
      for (let q = ptr[i], qe = ptr[i + 1]; q < qe; q++) { const k = col[q], a = A[o + k]; if (a !== 0) s += Math.abs(a * x[k]); }
      if (s > m) m = s;
    }
    return m;
  }
}

export function pnjlim(vnew: number, vold: number, nvt: number, vcrit: number): number {
  if (vnew > vcrit && Math.abs(vnew - vold) > nvt + nvt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / nvt;
      return arg > 0 ? vold + nvt * Math.log(arg) : vcrit;
    }
    return nvt * Math.log(vnew / nvt);
  }
  if (vnew < 0) {
    const arg = vold > 0 ? -vold - 1 : 2 * vold - 1;
    return vnew < arg ? arg : vnew;
  }
  return vnew;
}
/** pnjlim and whether it limited (num.rs pnjlim's flag, which sets LoadCtx noncon). */
export function pnjlimL(vnew: number, vold: number, nvt: number, vcrit: number): [number, boolean] {
  if (vnew > vcrit && Math.abs(vnew - vold) > nvt + nvt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / nvt;
      return [arg > 0 ? vold + nvt * Math.log(arg) : vcrit, true];
    }
    return [nvt * Math.log(vnew / nvt), true];
  }
  if (vnew < 0) {
    const arg = vold > 0 ? -vold - 1 : 2 * vold - 1;
    return vnew < arg ? [arg, true] : [vnew, false];
  }
  return [vnew, false];
}
