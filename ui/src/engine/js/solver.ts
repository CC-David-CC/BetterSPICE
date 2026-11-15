// Dense LU with partial pivoting on a flat row-major matrix. Skips zero multipliers, which makes
// the typical sparse MNA matrix much cheaper than a full O(n^3).

export class Lu {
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
