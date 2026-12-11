//! MNA matrix pattern and LU solvers.
//!
//! Devices get *handles* into a flat value array during setup (index 0 is a
//! trash slot used for every ground row/column, so stamping is branchless).
//! The solver keeps the pattern: the sparse LU orders pivots once
//! (Markowitz with a threshold, on the first numeric values) and computes the
//! fill pattern; every later factorization reuses ordering and pattern and
//! only re-orders when a pivot becomes too small.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use crate::num::Scalar;

/// Builds the sparsity pattern. Rows/cols are unknown indices 1..=n; 0 = ground.
#[derive(Default, Clone)]
pub struct Pattern {
    map: HashMap<(usize, usize), usize>,
    /// (row, col) of each handle, 1-based; handle 0 = trash.
    pub pos: Vec<(usize, usize)>,
}

impl Pattern {
    pub fn new() -> Pattern {
        Pattern { map: HashMap::new(), pos: vec![(0, 0)] }
    }
    /// Handle for entry (r, c). Ground rows/cols map to the trash slot.
    pub fn entry(&mut self, r: usize, c: usize) -> usize {
        if r == 0 || c == 0 {
            return 0;
        }
        if let Some(&h) = self.map.get(&(r, c)) {
            return h;
        }
        let h = self.pos.len();
        self.pos.push((r, c));
        self.map.insert((r, c), h);
        h
    }
    pub fn len(&self) -> usize {
        self.pos.len()
    }
    pub fn is_empty(&self) -> bool {
        self.pos.len() <= 1
    }
}

/// Factorization failure: the pivot for unknown `col` (1-based) vanished.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Singular {
    pub col: usize,
}

/// LU solver for a fixed pattern.
pub enum Lu<T: Scalar> {
    Dense(DenseLu<T>),
    Sparse(SparseLu<T>),
}

/// Size at which the sparse solver takes over. MNA rows hold a handful of entries, so the sparse LU
/// wins from a few unknowns on: at 40 the dense one cost 10.6 us per factor + solve on a 37-unknown
/// circuit (sparse 0.9 us) and 0.63 us on 8 unknowns (sparse 0.2 us).
pub const SPARSE_MIN: usize = 3;

/// Pivot growth (largest multiplier |l|) above which a factorization re-orders, when it is also 100x
/// the growth right after the last ordering.
pub const MAX_GROWTH: f64 = 1e5;

/// A pivot below this fraction of the magnitudes that formed it is the round-off of a cancelled row (an exact
/// zero in exact arithmetic), not a value. Round-off is a few units of 2^-53 of them, so 2 eps: a real pivot may
/// sit just above it (1 uohm in series with 4990 ohm and 1 Gohm to ground: 1e-15, which 1e-14 called singular).
pub const CANCEL_TOL: f64 = 2.0 * f64::EPSILON;

impl<T: Scalar> Lu<T> {
    pub fn new(n: usize, pat: &Pattern) -> Lu<T> {
        if n < SPARSE_MIN {
            Lu::Dense(DenseLu::new(n, pat))
        } else {
            Lu::Sparse(SparseLu::new(n, pat))
        }
    }
    pub fn new_sparse(n: usize, pat: &Pattern) -> Lu<T> {
        Lu::Sparse(SparseLu::new(n, pat))
    }
    pub fn new_dense(n: usize, pat: &Pattern) -> Lu<T> {
        Lu::Dense(DenseLu::new(n, pat))
    }
    /// Factor the matrix given by `vals` (indexed by handle).
    pub fn factor(&mut self, vals: &[T]) -> Result<(), Singular> {
        match self {
            Lu::Dense(d) => d.factor(vals),
            Lu::Sparse(s) => s.factor(vals),
        }
    }
    /// Solve in place: `b[1..=n]` holds the rhs on entry and x on exit; b[0] = 0.
    pub fn solve(&mut self, b: &mut [T]) {
        match self {
            Lu::Dense(d) => d.solve(b),
            Lu::Sparse(s) => s.solve(b),
        }
        b[0] = T::zero();
    }
    pub fn n(&self) -> usize {
        match self {
            Lu::Dense(d) => d.n,
            Lu::Sparse(s) => s.n,
        }
    }
    /// Stored LU entries including fill (sparse), n^2 (dense).
    pub fn lu_nnz(&self) -> usize {
        match self {
            Lu::Dense(d) => d.n * d.n,
            Lu::Sparse(s) => s.cols.len(),
        }
    }
    /// Number of re-orderings done so far (sparse only).
    pub fn reorders(&self) -> u32 {
        match self {
            Lu::Dense(_) => 0,
            Lu::Sparse(s) => s.reorders,
        }
    }
}

/// Dense LU with partial pivoting (small circuits).
pub struct DenseLu<T: Scalar> {
    n: usize,
    a: Vec<T>,
    perm: Vec<usize>,
    didx: Vec<usize>,
    work: Vec<T>,
    /// per entry: |assembled value| + sum of |l u| subtracted from it: the singularity reference
    mag: Vec<f64>,
}

impl<T: Scalar> DenseLu<T> {
    fn new(n: usize, pat: &Pattern) -> DenseLu<T> {
        let didx = pat
            .pos
            .iter()
            .map(|&(r, c)| if r == 0 || c == 0 { usize::MAX } else { (r - 1) * n + (c - 1) })
            .collect();
        DenseLu { n, a: vec![T::zero(); n * n], perm: (0..n).collect(), didx, work: vec![T::zero(); n], mag: vec![0.0; n * n] }
    }
    fn factor(&mut self, vals: &[T]) -> Result<(), Singular> {
        let n = self.n;
        let a = &mut self.a;
        for x in a.iter_mut() {
            *x = T::zero();
        }
        for (h, &d) in self.didx.iter().enumerate().skip(1) {
            a[d] += vals[h];
        }
        for (i, p) in self.perm.iter_mut().enumerate() {
            *p = i;
        }
        // singularity test (CANCEL_TOL): measured against what was subtracted, not against the row's
        // largest entry: a gain row [1, -1, -1e14] has a true pivot 1
        let mag = &mut self.mag;
        for (m, v) in mag.iter_mut().zip(a.iter()) {
            *m = v.mag();
        }
        for k in 0..n {
            let mut piv = k;
            let mut max = a[k * n + k].mag();
            for r in k + 1..n {
                let v = a[r * n + k].mag();
                if v > max {
                    max = v;
                    piv = r;
                }
            }
            if max == 0.0 || !max.is_finite() || max < CANCEL_TOL * mag[piv * n + k] {
                return Err(Singular { col: k + 1 });
            }
            if piv != k {
                for c in 0..n {
                    a.swap(k * n + c, piv * n + c);
                    mag.swap(k * n + c, piv * n + c);
                }
                self.perm.swap(k, piv);
            }
            let d = a[k * n + k];
            for r in k + 1..n {
                let f = a[r * n + k];
                if f != T::zero() {
                    let f = f / d;
                    a[r * n + k] = f;
                    let fm = f.mag();
                    for c in k + 1..n {
                        let u = a[k * n + c];
                        a[r * n + c] -= f * u;
                        mag[r * n + c] += fm * u.mag();
                    }
                }
            }
        }
        Ok(())
    }
    fn solve(&mut self, b: &mut [T]) {
        let n = self.n;
        let a = &self.a;
        let w = &mut self.work;
        for i in 0..n {
            w[i] = b[self.perm[i] + 1];
        }
        for i in 0..n {
            let mut s = w[i];
            for k in 0..i {
                s -= a[i * n + k] * w[k];
            }
            w[i] = s;
        }
        for i in (0..n).rev() {
            let mut s = w[i];
            for k in i + 1..n {
                s -= a[i * n + k] * w[k];
            }
            w[i] = s / a[i * n + i];
        }
        b[1..=n].copy_from_slice(&w[..n]);
    }
}

/// Sparse LU with static pivoting, Markowitz ordering and pattern reuse.
pub struct SparseLu<T: Scalar> {
    n: usize,
    /// Input entries (row, col), 0-based, per handle (usize::MAX for trash).
    inp: Vec<(usize, usize)>,
    ordered: bool,
    /// step -> original row / col (0-based)
    rperm: Vec<usize>,
    cperm: Vec<usize>,
    rowptr: Vec<usize>,
    cols: Vec<usize>,
    diag: Vec<usize>,
    lu: Vec<T>,
    /// handle -> index into lu
    scat: Vec<usize>,
    /// per stored entry of the L part (row i, column k < i): index of U entry (k, i), usize::MAX
    /// when (k, i) is not stored (the singularity reference without a search per update)
    ut: Vec<usize>,
    /// The row updates of `numeric` as index lists: for every stored L entry (row i, column k), in storage order, and
    /// every U entry (k, j > k) of row k, in storage order, the offset of (i, j) inside row i (the fill pattern holds
    /// it). The factor then works on the stored row itself, with no dense work row to fill, copy back and clear.
    upd: Vec<u32>,
    work: Vec<T>,
    pub reorders: u32,
    /// largest |l| of the first factorization after the last ordering (pivot growth reference)
    growth0: f64,
}

/// Largest system whose pivot selection runs on dense arrays (n x n bools and values: 96 x 96 stays in cache).
const DENSE_PICK_MAX: usize = 96;

impl<T: Scalar> SparseLu<T> {
    fn new(n: usize, pat: &Pattern) -> SparseLu<T> {
        let inp = pat
            .pos
            .iter()
            .map(|&(r, c)| if r == 0 || c == 0 { (usize::MAX, usize::MAX) } else { (r - 1, c - 1) })
            .collect();
        SparseLu {
            n,
            inp,
            ordered: false,
            rperm: vec![],
            cperm: vec![],
            rowptr: vec![],
            cols: vec![],
            diag: vec![],
            lu: vec![],
            scat: vec![],
            ut: vec![],
            upd: vec![],
            work: vec![T::zero(); n],
            reorders: 0,
            growth0: 1.0,
        }
    }

    fn factor(&mut self, vals: &[T]) -> Result<(), Singular> {
        let mut fresh = false;
        if !self.ordered {
            self.order(vals)?;
            fresh = true;
        }
        match self.numeric(vals) {
            Ok(g) if fresh => {
                self.growth0 = g;
                Ok(())
            }
            // the pivots chosen on earlier values have become poor (a BJT turning on in a DC sweep):
            // the multipliers grew far past those of the ordering, and so does the round-off
            // (dense partial pivoting never had this; at reltol 1e-6 Newton then could not converge).
            // Re-order on the present values, like Sparse 1.3's threshold re-pivoting.
            Ok(g) if g > MAX_GROWTH && g > 100.0 * self.growth0 => self.refactor(vals),
            Ok(_) => Ok(()),
            Err(_) => self.refactor(vals),
        }
    }

    fn refactor(&mut self, vals: &[T]) -> Result<(), Singular> {
        self.order(vals)?;
        match self.numeric(vals) {
            Ok(g) => {
                self.growth0 = g;
                Ok(())
            }
            Err(step) => Err(Singular { col: self.cperm[step] + 1 }),
        }
    }

    /// Markowitz pivot selection on sparse rows (large n).
    fn pick_btree(&self, vals: &[T]) -> Result<(Vec<usize>, Vec<usize>), Singular> {
        let n = self.n;
        let mut rows: Vec<BTreeMap<usize, T>> = vec![BTreeMap::new(); n];
        for (h, &(r, c)) in self.inp.iter().enumerate() {
            if r == usize::MAX {
                continue;
            }
            *rows[r].entry(c).or_insert(T::zero()) += vals[h];
        }
        let mut colset: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); n];
        for (r, row) in rows.iter().enumerate() {
            for &c in row.keys() {
                colset[c].insert(r);
            }
        }
        let mut col_done = vec![false; n];
        let mut rperm = Vec::with_capacity(n);
        let mut cperm = Vec::with_capacity(n);
        let col_max = |rows: &[BTreeMap<usize, T>], colset: &[BTreeSet<usize>], c: usize| -> f64 {
            let mut m = 0.0f64;
            for &r in &colset[c] {
                m = m.max(rows[r][&c].mag());
            }
            m
        };
        // column maxima of the active submatrix: refreshed only for the columns an elimination
        // touches (a full rescan per step made the ordering quadratic: 18 000 nets took minutes)
        let mut colmax: Vec<f64> = (0..n).map(|c| col_max(&rows, &colset, c)).collect();
        // active rows by length: the pivot search looks at the sparsest rows first
        let mut by_len: BTreeSet<(usize, usize)> = (0..n).map(|r| (rows[r].len(), r)).collect();
        // rows examined (that offered a usable pivot) before the best candidate is taken
        const SEARCH_ROWS: usize = 4;
        for _step in 0..n {
            let mut best: Option<(usize, usize)> = None;
            let mut best_cost = usize::MAX;
            let mut best_rel = 0.0f64;
            let mut seen = 0;
            'search: for &(_, r) in &by_len {
                if best.is_some() && (seen >= SEARCH_ROWS || best_cost == 0) {
                    break;
                }
                let rc = rows[r].len().saturating_sub(1);
                let mut offered = false;
                for (&c, v) in &rows[r] {
                    let m = v.mag();
                    if m == 0.0 || colmax[c] == 0.0 {
                        continue;
                    }
                    let rel = m / colmax[c];
                    if rel < 1e-3 {
                        continue;
                    }
                    offered = true;
                    let cost = rc * (colset[c].len() - 1);
                    if cost < best_cost || (cost == best_cost && rel > best_rel) {
                        best_cost = cost;
                        best_rel = rel;
                        best = Some((r, c));
                        if cost == 0 && rel >= 0.999 {
                            break 'search;
                        }
                    }
                }
                if offered {
                    seen += 1;
                }
            }
            let Some((pr, pc)) = best else {
                let c = (0..n).find(|&c| !col_done[c]).unwrap_or(0);
                return Err(Singular { col: c + 1 });
            };
            // eliminate
            let prow: Vec<(usize, T)> = rows[pr].iter().map(|(&c, &v)| (c, v)).collect();
            let piv = rows[pr][&pc];
            let others: Vec<usize> = colset[pc].iter().copied().filter(|&r| r != pr).collect();
            by_len.remove(&(rows[pr].len(), pr));
            for r in others {
                by_len.remove(&(rows[r].len(), r));
                let f = rows[r].remove(&pc).unwrap_or(T::zero()) / piv;
                for &(c, v) in &prow {
                    if c == pc {
                        continue;
                    }
                    let e = rows[r].entry(c).or_insert_with(|| {
                        colset[c].insert(r);
                        T::zero()
                    });
                    *e -= f * v;
                }
                by_len.insert((rows[r].len(), r));
            }
            for &(c, _) in &prow {
                colset[c].remove(&pr);
            }
            colset[pc].clear();
            rows[pr].clear();
            col_done[pc] = true;
            rperm.push(pr);
            cperm.push(pc);
            for &(c, _) in &prow {
                if c != pc {
                    colmax[c] = col_max(&rows, &colset, c);
                }
            }
        }
        Ok((rperm, cperm))
    }

    /// The same selection as `pick_btree` on dense arrays (small n): the same pivots, the same arithmetic in the
    /// same order, without the per-entry map and set nodes (the ordering was repeated thousands of times in one
    /// operating point of a high-gain loop).
    fn pick_dense(&self, vals: &[T]) -> Result<(Vec<usize>, Vec<usize>), Singular> {
        let n = self.n;
        let mut a: Vec<T> = vec![T::zero(); n * n];
        let mut has = vec![false; n * n];
        let mut rlen = vec![0usize; n];
        let mut clen = vec![0usize; n];
        for (h, &(r, c)) in self.inp.iter().enumerate() {
            if r == usize::MAX {
                continue;
            }
            if !has[r * n + c] {
                has[r * n + c] = true;
                rlen[r] += 1;
                clen[c] += 1;
            }
            a[r * n + c] += vals[h];
        }
        let mut active = vec![true; n];
        let mut col_done = vec![false; n];
        let mut rperm = Vec::with_capacity(n);
        let mut cperm = Vec::with_capacity(n);
        let col_max = |a: &[T], has: &[bool], active: &[bool], c: usize| -> f64 {
            let mut m = 0.0f64;
            for r in 0..n {
                if active[r] && has[r * n + c] {
                    m = m.max(a[r * n + c].mag());
                }
            }
            m
        };
        let mut colmax: Vec<f64> = (0..n).map(|c| col_max(&a, &has, &active, c)).collect();
        const SEARCH_ROWS: usize = 4;
        let mut prow: Vec<(usize, T)> = Vec::with_capacity(n);
        for _step in 0..n {
            let mut best: Option<(usize, usize)> = None;
            let mut best_cost = usize::MAX;
            let mut best_rel = 0.0f64;
            let mut seen = 0;
            let mut last: Option<(usize, usize)> = None;
            'search: loop {
                let mut nxt: Option<(usize, usize)> = None;
                for r in 0..n {
                    if !active[r] {
                        continue;
                    }
                    let key = (rlen[r], r);
                    if last.is_none_or(|l| key > l) && nxt.is_none_or(|x| key < x) {
                        nxt = Some(key);
                    }
                }
                let Some((_, r)) = nxt else { break };
                last = nxt;
                if best.is_some() && (seen >= SEARCH_ROWS || best_cost == 0) {
                    break;
                }
                let rc = rlen[r].saturating_sub(1);
                let mut offered = false;
                for c in 0..n {
                    if !has[r * n + c] {
                        continue;
                    }
                    let m = a[r * n + c].mag();
                    if m == 0.0 || colmax[c] == 0.0 {
                        continue;
                    }
                    let rel = m / colmax[c];
                    if rel < 1e-3 {
                        continue;
                    }
                    offered = true;
                    let cost = rc * (clen[c] - 1);
                    if cost < best_cost || (cost == best_cost && rel > best_rel) {
                        best_cost = cost;
                        best_rel = rel;
                        best = Some((r, c));
                        if cost == 0 && rel >= 0.999 {
                            break 'search;
                        }
                    }
                }
                if offered {
                    seen += 1;
                }
            }
            let Some((pr, pc)) = best else {
                let c = (0..n).find(|&c| !col_done[c]).unwrap_or(0);
                return Err(Singular { col: c + 1 });
            };
            prow.clear();
            for c in 0..n {
                if has[pr * n + c] {
                    prow.push((c, a[pr * n + c]));
                }
            }
            let piv = a[pr * n + pc];
            for r in 0..n {
                if r == pr || !active[r] || !has[r * n + pc] {
                    continue;
                }
                let f = a[r * n + pc] / piv;
                has[r * n + pc] = false;
                rlen[r] -= 1;
                for &(c, v) in &prow {
                    if c == pc {
                        continue;
                    }
                    if !has[r * n + c] {
                        has[r * n + c] = true;
                        a[r * n + c] = T::zero();
                        rlen[r] += 1;
                        clen[c] += 1;
                    }
                    a[r * n + c] -= f * v;
                }
            }
            for &(c, _) in &prow {
                clen[c] -= 1;
            }
            clen[pc] = 0;
            active[pr] = false;
            col_done[pc] = true;
            rperm.push(pr);
            cperm.push(pc);
            for &(c, _) in &prow {
                if c != pc {
                    colmax[c] = col_max(&a, &has, &active, c);
                }
            }
        }
        Ok((rperm, cperm))
    }

    /// Markowitz pivot selection on the current values, then symbolic fill.
    fn order(&mut self, vals: &[T]) -> Result<(), Singular> {
        let n = self.n;
        self.reorders += 1;
        let (rperm, cperm) = if n <= DENSE_PICK_MAX { self.pick_dense(vals)? } else { self.pick_btree(vals)? };
        let mut rinv = vec![0; n];
        let mut cinv = vec![0; n];
        for k in 0..n {
            rinv[rperm[k]] = k;
            cinv[cperm[k]] = k;
        }
        // symbolic fill in pivot order
        let (rowptr, cols, diag) = symbolic_fill(n, &self.inp, &rinv, &cinv);
        // scatter map
        let mut scat = Vec::with_capacity(self.inp.len());
        for &(r, c) in &self.inp {
            if r == usize::MAX {
                scat.push(usize::MAX);
                continue;
            }
            let (i, j) = (rinv[r], cinv[c]);
            let row = &cols[rowptr[i]..rowptr[i + 1]];
            let k = row.binary_search(&j).expect("pattern entry");
            scat.push(rowptr[i] + k);
        }
        let mut ut = vec![usize::MAX; cols.len()];
        for i in 0..n {
            for p in rowptr[i]..diag[i] {
                let k = cols[p];
                let (ks, ke) = (diag[k] + 1, rowptr[k + 1]);
                if let Ok(q) = cols[ks..ke].binary_search(&i) {
                    ut[p] = ks + q;
                }
            }
        }
        // where each update of `numeric` lands in its row (column j -> offset in row i through a dense map)
        let mut at = vec![u32::MAX; n];
        let mut upd = Vec::new();
        for i in 0..n {
            let (a, b, d) = (rowptr[i], rowptr[i + 1], diag[i]);
            for (o, &c) in cols[a..b].iter().enumerate() {
                at[c] = u32::try_from(o).expect("row length fits in u32");
            }
            for &k in &cols[a..d] {
                upd.extend(cols[diag[k] + 1..rowptr[k + 1]].iter().map(|&j| {
                    debug_assert!(at[j] != u32::MAX, "fill pattern holds every update");
                    at[j]
                }));
            }
            for &c in &cols[a..b] {
                at[c] = u32::MAX;
            }
        }
        self.upd = upd;
        self.ut = ut;
        self.lu = vec![T::zero(); cols.len()];
        self.rperm = rperm;
        self.cperm = cperm;
        self.rowptr = rowptr;
        self.cols = cols;
        self.diag = diag;
        self.scat = scat;
        self.ordered = true;
        Ok(())
    }

    /// Numeric factorization with the stored order: Ok(largest |l|), Err(step) on a bad pivot.
    fn numeric(&mut self, vals: &[T]) -> Result<f64, usize> {
        let n = self.n;
        let lu = &mut self.lu;
        let cols = &self.cols;
        let rowptr = &self.rowptr;
        let diag = &self.diag;
        let upd = &self.upd;
        for x in lu.iter_mut() {
            *x = T::zero();
        }
        for (&k, &v) in self.scat.iter().zip(vals) {
            if k != usize::MAX {
                lu[k] += v;
            }
        }
        let mut growth = 0.0f64;
        // cursor into `upd`: the updates of every L entry, in the order the loops below take them
        let mut t = 0;
        for i in 0..n {
            let (a, b, d) = (rowptr[i], rowptr[i + 1], diag[i]);
            // rows 0..i are done (`done`); row i is updated in place (`row`, offsets from `a`)
            let (done, rest) = lu.split_at_mut(a);
            let row = &mut rest[..b - a];
            // singularity reference: |assembled pivot| + sum of |l u| subtracted from it. A pivot below
            // CANCEL_TOL of that is the round-off of a cancelled row (an island the LU cannot see). The
            // row's largest entry is no reference: a gain row [1, -1, -1e15] has a true pivot 1
            let mut pm = row[d - a].mag();
            for p in a..d {
                let k = cols[p];
                let (ks, ke) = (diag[k] + 1, rowptr[k + 1]);
                let l = row[p - a] / done[diag[k]];
                row[p - a] = l;
                if l != T::zero() {
                    growth = growth.max(l.mag());
                    for (&o, &u) in upd[t..t + (ke - ks)].iter().zip(&done[ks..ke]) {
                        row[o as usize] -= l * u;
                    }
                    let q = self.ut[p];
                    if q != usize::MAX {
                        pm += l.mag() * done[q].mag();
                    }
                }
                t += ke - ks;
            }
            let pv = row[d - a].mag();
            if pv == 0.0 || !pv.is_finite() || pv < CANCEL_TOL * pm {
                return Err(i);
            }
        }
        Ok(growth)
    }

    fn solve(&mut self, b: &mut [T]) {
        let n = self.n;
        let w = &mut self.work;
        let (lu, cols, rowptr, diag) = (&self.lu, &self.cols, &self.rowptr, &self.diag);
        for i in 0..n {
            w[i] = b[self.rperm[i] + 1];
        }
        for i in 0..n {
            let mut s = w[i];
            let (a, d) = (rowptr[i], diag[i]);
            for (&c, &v) in cols[a..d].iter().zip(&lu[a..d]) {
                s -= v * w[c];
            }
            w[i] = s;
        }
        for i in (0..n).rev() {
            let (d, e) = (diag[i], rowptr[i + 1]);
            let mut s = w[i];
            for (&c, &v) in cols[d + 1..e].iter().zip(&lu[d + 1..e]) {
                s -= v * w[c];
            }
            w[i] = s / lu[d];
        }
        for i in 0..n {
            b[self.cperm[i] + 1] = w[i];
        }
    }
}

/// Symbolic fill in pivot order: `row_i = A_i ∪ ⋃_{k < i, k ∈ row_i} upper_k` with `upper_i = row_i ∩ (i, n)`,
/// emitted as the CSR pattern (`rowptr`, `cols`, `diag`).
///
/// The reference held a `BTreeSet` per row and grew it with `range(k..i).next()`: every fill entry was a tree-node
/// insert with a comparison chain. Here a row is a worklist over a stamp array: `marks[j] == stamp` says column `j`
/// is in the row, so adding a fill entry is one comparison and one push, and the row is sorted once when it is
/// emitted. The worklist visits every element of the closure once - the result is the least fixed point of the same
/// recurrence - so it emits the same set.
fn symbolic_fill(n: usize, inp: &[(usize, usize)], rinv: &[usize], cinv: &[usize]) -> (Vec<usize>, Vec<usize>, Vec<usize>) {
    debug_assert!(n <= u32::MAX as usize, "pattern columns are held in u32");
    let mut arow: Vec<Vec<u32>> = vec![Vec::new(); n];
    for &(r, c) in inp {
        if r != usize::MAX {
            arow[rinv[r]].push(cinv[c] as u32);
        }
    }
    // column -> stamp of the row that holds it: no clearing pass between rows
    let mut marks = vec![0u32; n];
    let mut upper: Vec<Vec<u32>> = vec![Vec::new(); n];
    let mut list: Vec<u32> = Vec::new();
    let mut rowptr = Vec::with_capacity(n + 1);
    let mut cols = Vec::new();
    let mut diag = Vec::with_capacity(n);
    rowptr.push(0);
    for i in 0..n {
        let stamp = i as u32 + 1;
        list.clear();
        marks[i] = stamp;
        list.push(i as u32);
        for &j in &arow[i] {
            if marks[j as usize] != stamp {
                marks[j as usize] = stamp;
                list.push(j);
            }
        }
        // every earlier row that is in this row adds its upper part; new columns join the worklist
        let mut q = 0;
        while q < list.len() {
            let k = list[q] as usize;
            q += 1;
            if k < i {
                for &j in &upper[k] {
                    if marks[j as usize] != stamp {
                        marks[j as usize] = stamp;
                        list.push(j);
                    }
                }
            }
        }
        list.sort_unstable();
        let split = list.partition_point(|&c| (c as usize) <= i);
        upper[i].extend_from_slice(&list[split..]);
        for &c in list.iter() {
            if c as usize == i {
                diag.push(cols.len());
            }
            cols.push(c as usize);
        }
        rowptr.push(cols.len());
    }
    (rowptr, cols, diag)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::num::C64;

    fn build(a: &[&[f64]]) -> (Pattern, Vec<f64>) {
        let mut p = Pattern::new();
        let mut v = vec![0.0];
        for (r, row) in a.iter().enumerate() {
            for (c, &x) in row.iter().enumerate() {
                if x != 0.0 {
                    let h = p.entry(r + 1, c + 1);
                    if h >= v.len() {
                        v.resize(h + 1, 0.0);
                    }
                    v[h] += x;
                }
            }
        }
        (p, v)
    }

    #[test]
    fn pattern_handles_unique() {
        let mut p = Pattern::new();
        let a = p.entry(1, 1);
        let b = p.entry(1, 2);
        let a2 = p.entry(1, 1);
        assert_eq!(a, a2);
        assert_ne!(a, b);
        assert_eq!(p.entry(0, 3), 0);
        assert_eq!(p.len(), 3);
    }

    #[test]
    fn dense_and_sparse_agree() {
        // MNA-like matrix with a zero diagonal (voltage source branch)
        let a: [&[f64]; 4] = [&[2.0, -1.0, 0.0, 1.0], &[-1.0, 2.0, -1.0, 0.0], &[0.0, -1.0, 1.5, 0.0], &[1.0, 0.0, 0.0, 0.0]];
        let (p, v) = build(&a);
        let rhs = [0.0, 0.0, 1.0, 0.5, 5.0];
        for sparse in [false, true] {
            let mut lu: Lu<f64> = if sparse { Lu::new_sparse(4, &p) } else { Lu::new_dense(4, &p) };
            lu.factor(&v).unwrap();
            let mut b = rhs;
            lu.solve(&mut b);
            // check A x = rhs
            for (r, row) in a.iter().enumerate() {
                let s: f64 = row.iter().enumerate().map(|(c, &x)| x * b[c + 1]).sum();
                assert!((s - rhs[r + 1]).abs() < 1e-12, "row {r}: {s}");
            }
            // refactor with same pattern
            lu.factor(&v).unwrap();
        }
    }

    #[test]
    fn sparse_ladder_and_complex() {
        let n = 300;
        let mut p = Pattern::new();
        let mut v = vec![0.0];
        let mut add = |p: &mut Pattern, r, c, x: f64| {
            let h = p.entry(r, c);
            if h >= v.len() {
                v.resize(h + 1, 0.0);
            }
            v[h] += x;
        };
        for i in 1..=n {
            add(&mut p, i, i, 2.0 + 1e-3);
            if i > 1 {
                add(&mut p, i, i - 1, -1.0);
                add(&mut p, i - 1, i, -1.0);
            }
        }
        let mut lu: Lu<f64> = Lu::new(n, &p);
        assert!(matches!(lu, Lu::Sparse(_)));
        lu.factor(&v).unwrap();
        let mut b = vec![1.0; n + 1];
        b[0] = 0.0;
        let rhs = b.clone();
        lu.solve(&mut b);
        for i in 1..=n {
            let mut s = (2.0 + 1e-3) * b[i];
            if i > 1 {
                s -= b[i - 1];
            }
            if i < n {
                s -= b[i + 1];
            }
            assert!((s - rhs[i]).abs() < 1e-9);
        }
        // complex
        let cv: Vec<C64> = v.iter().map(|&x| C64::new(x, 0.1 * x)).collect();
        let mut clu: Lu<C64> = Lu::new(n, &p);
        clu.factor(&cv).unwrap();
        let mut cb = vec![C64::new(1.0, 0.0); n + 1];
        clu.solve(&mut cb);
        assert!(cb[5].norm() > 0.0);
    }

    #[test]
    fn sparse_reorders_when_old_pivots_become_poor() {
        // ordered on [[1, 1], [1, 2]] (pivot a00), then a00 drops to 1e-9: keeping the old order makes
        // the multiplier 1e9 and loses 7 digits; the LU re-orders instead (as dense partial pivoting does)
        let (p, v) = build(&[&[1.0, 1.0], &[1.0, 2.0]]);
        let mut lu: Lu<f64> = Lu::new_sparse(2, &p);
        lu.factor(&v).unwrap();
        assert_eq!(lu.reorders(), 1);
        let (_, v2) = build(&[&[1e-9, 1.0], &[1.0, 1.0]]);
        lu.factor(&v2).unwrap();
        assert_eq!(lu.reorders(), 2, "a 1e9 multiplier re-orders");
        let mut b = [0.0, 1.0, 2.0];
        lu.solve(&mut b);
        let r = [1e-9 * b[1] + b[2] - 1.0, b[1] + b[2] - 2.0];
        assert!(r.iter().all(|x| x.abs() < 1e-15), "{r:?}");
        // small value changes keep the order
        let (_, v3) = build(&[&[2e-9, 1.0], &[1.0, 1.0]]);
        lu.factor(&v3).unwrap();
        assert_eq!(lu.reorders(), 2);
    }

    /// The factor as it was before the index lists: the same order on a dense work row. Ok(growth) or Err(step).
    fn numeric_work_row<T: Scalar>(s: &SparseLu<T>, vals: &[T]) -> (Vec<T>, Result<f64, usize>) {
        let (n, cols, rowptr, diag) = (s.n, &s.cols, &s.rowptr, &s.diag);
        let mut lu = vec![T::zero(); cols.len()];
        let mut w = vec![T::zero(); n];
        for (&k, &v) in s.scat.iter().zip(vals) {
            if k != usize::MAX {
                lu[k] += v;
            }
        }
        let mut growth = 0.0f64;
        for i in 0..n {
            let (a, b, d) = (rowptr[i], rowptr[i + 1], diag[i]);
            for (&c, &v) in cols[a..b].iter().zip(&lu[a..b]) {
                w[c] = v;
            }
            let mut pm = w[i].mag();
            for p in a..d {
                let k = cols[p];
                let l = w[k] / lu[diag[k]];
                w[k] = l;
                if l != T::zero() {
                    growth = growth.max(l.mag());
                    let (ks, ke) = (diag[k] + 1, rowptr[k + 1]);
                    for (&j, &u) in cols[ks..ke].iter().zip(&lu[ks..ke]) {
                        w[j] -= l * u;
                    }
                    let q = s.ut[p];
                    if q != usize::MAX {
                        pm += l.mag() * lu[q].mag();
                    }
                }
            }
            for (&c, x) in cols[a..b].iter().zip(lu[a..b].iter_mut()) {
                *x = w[c];
                w[c] = T::zero();
            }
            let pv = lu[d].mag();
            if pv == 0.0 || !pv.is_finite() || pv < CANCEL_TOL * pm {
                return (lu, Err(i));
            }
        }
        (lu, Ok(growth))
    }

    /// The factor on index lists gives the bits of the work-row factor, with fill, cancellation, signed zeros, a
    /// failing pivot and complex values, on many random patterns.
    #[test]
    fn numeric_keeps_the_bits_of_the_work_row() {
        let mut seed = 0x2545_F491_4F6C_DD1Du64;
        let mut rnd = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        for case in 0..300 {
            let n = 3 + (rnd() % 60) as usize;
            let mut p = Pattern::new();
            for i in 1..=n {
                p.entry(i, i);
            }
            for _ in 0..(n * (1 + (rnd() % 4) as usize)) {
                p.entry(1 + (rnd() % n as u64) as usize, 1 + (rnd() % n as u64) as usize);
            }
            let val = |r: u64| -> f64 {
                match r % 9 {
                    0 => 0.0,
                    1 => -0.0,
                    2 => 1.0,
                    3 => -1.0,
                    _ => ((r >> 8) % 2001) as f64 / 100.0 - 10.0 + ((r >> 20) % 7) as f64 * 1e-9,
                }
            };
            let first: Vec<f64> = (0..p.len()).map(|_| val(rnd()) + 3.0).collect();
            let mut lu: SparseLu<f64> = SparseLu::new(n, &p);
            if lu.order(&first).is_err() {
                continue;
            }
            for rep in 0..4 {
                // diagonally heavier values factor through every row; raw ones also fail and cancel
                let shift = if rep % 2 == 0 { 3.0 } else { 0.0 };
                let v: Vec<f64> = (0..p.len()).map(|_| val(rnd()) + shift).collect();
                let (want, want_r) = numeric_work_row(&lu, &v);
                let got_r = lu.numeric(&v);
                assert_eq!(got_r.is_ok(), want_r.is_ok(), "case {case}");
                match (got_r, want_r) {
                    (Ok(g), Ok(h)) => assert_eq!(g.to_bits(), h.to_bits(), "case {case}"),
                    (Err(a), Err(b)) => assert_eq!(a, b, "case {case}"),
                    _ => unreachable!(),
                }
                if want_r.is_ok() {
                    assert!(lu.lu.iter().zip(&want).all(|(a, b)| a.to_bits() == b.to_bits()), "case {case}");
                }
                let cv: Vec<C64> = v.iter().zip(&first).map(|(&a, &b)| C64::new(a, 0.25 * b - 0.5)).collect();
                let mut clu: SparseLu<C64> = SparseLu::new(n, &p);
                if clu.order(&cv).is_ok() {
                    let (want, want_r) = numeric_work_row(&clu, &cv);
                    let got_r = clu.numeric(&cv);
                    assert_eq!(got_r.is_ok(), want_r.is_ok(), "complex case {case}");
                    if want_r.is_ok() {
                        assert!(
                            clu.lu.iter().zip(&want).all(|(a, b)| a.re.to_bits() == b.re.to_bits() && a.im.to_bits() == b.im.to_bits()),
                            "complex case {case}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn singular_reported() {
        let a: [&[f64]; 2] = [&[1.0, 1.0], &[1.0, 1.0]];
        let (p, v) = build(&a);
        let mut lu: Lu<f64> = Lu::new_sparse(2, &p);
        assert!(lu.factor(&v).is_err());
        let mut lu: Lu<f64> = Lu::new_dense(2, &p);
        assert!(lu.factor(&v).is_err());
        // round-off leaves 1.1e-16 instead of an exact zero pivot: both solvers call it singular
        let a: [&[f64]; 2] = [&[0.1, 0.3], &[0.3, 0.9]];
        let (p, v) = build(&a);
        let mut lu: Lu<f64> = Lu::new_sparse(2, &p);
        assert!(lu.factor(&v).is_err());
        let mut lu: Lu<f64> = Lu::new_dense(2, &p);
        assert!(lu.factor(&v).is_err(), "dense must apply the same cancellation rule as sparse");
        // a true pivot of 1 in a row with a 1e15 gain entry (op-amp macromodel) is not singular
        // (the row-max rule called the open-loop AC bench of a one-pole op-amp singular at 17.8 kHz)
        let a: [&[f64]; 3] = [&[1.0, 0.0, -1e15], &[0.0, 1.0, 1.0], &[1e-3, 0.0, 1.0]];
        let (p, v) = build(&a);
        let mut lu: Lu<f64> = Lu::new_dense(3, &p);
        assert!(lu.factor(&v).is_ok());
        let mut lu: Lu<f64> = Lu::new_sparse(3, &p);
        assert!(lu.factor(&v).is_ok(), "sparse: a large entry in the row does not make a unit pivot round-off");
        let (g1, g2) = (1e6, 1.0 / 4990.0);
        // 1 uohm + 4990 ohm held by 1 Gohm shunts is a value, 1e-15 of its terms
        let a: [&[f64]; 3] = [&[g1 + g2 + 1e-9, -g1, -g2], &[-g1, g1 + g2, -g2], &[-g2, -g2, 2.0 * g2 + 1e-9]];
        let (p, v) = build(&a);
        let mut lu: Lu<f64> = Lu::new_sparse(3, &p);
        assert!(lu.factor(&v).is_ok(), "held by 1 Gohm shunts");
        // a small but well-scaled matrix is not singular
        let a: [&[f64]; 2] = [&[1e-20, 0.0], &[0.0, 1e-20]];
        let (p, v) = build(&a);
        let mut lu: Lu<f64> = Lu::new_dense(2, &p);
        assert!(lu.factor(&v).is_ok());
    }

    /// The symbolic fill as it was before the worklist: a `BTreeSet` per row and `range` scans. The reference
    /// the worklist fill has to reproduce element for element.
    fn symbolic_fill_reference(n: usize, inp: &[(usize, usize)], rperm: &[usize], cperm: &[usize]) -> (Vec<usize>, Vec<usize>, Vec<usize>) {
        let mut rinv = vec![0; n];
        let mut cinv = vec![0; n];
        for k in 0..n {
            rinv[rperm[k]] = k;
            cinv[cperm[k]] = k;
        }
        let mut pat: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); n];
        for &(r, c) in inp {
            if r != usize::MAX {
                pat[rinv[r]].insert(cinv[c]);
            }
        }
        let mut upper: Vec<Vec<usize>> = vec![Vec::new(); n];
        for i in 0..n {
            let mut s = std::mem::take(&mut pat[i]);
            s.insert(i);
            let mut k = 0;
            while let Some(&kk) = s.range(k..i).next() {
                for &j in &upper[kk] {
                    s.insert(j);
                }
                k = kk + 1;
            }
            upper[i] = s.range(i + 1..).copied().collect();
            pat[i] = s;
        }
        let mut rowptr = Vec::with_capacity(n + 1);
        let mut cols = Vec::new();
        let mut diag = Vec::with_capacity(n);
        rowptr.push(0);
        for (i, s) in pat.iter().enumerate() {
            for &c in s {
                if c == i {
                    diag.push(cols.len());
                }
                cols.push(c);
            }
            rowptr.push(cols.len());
        }
        (rowptr, cols, diag)
    }

    /// One captured ordering dump: the matrix pattern, the pivot order and the fill triple the engine made.
    /// The file is little-endian u64 words (f64 for the values): an 8-byte format tag, the matrix size, the
    /// handle count, the fill-entry count, the (row, column) of every handle (`u64::MAX` for the trash slot),
    /// the handle values, the row and column permutations, `rowptr`, `cols`, `diag` and the LU values. The
    /// values and the LU are not read here.
    struct OrderingDump {
        n: usize,
        inp: Vec<(usize, usize)>,
        rperm: Vec<usize>,
        cperm: Vec<usize>,
        rowptr: Vec<usize>,
        cols: Vec<usize>,
        diag: Vec<usize>,
    }

    fn read_ordering_dump(path: &std::path::Path) -> OrderingDump {
        use std::io::Read;
        fn word(r: &mut impl Read) -> u64 {
            let mut b = [0u8; 8];
            r.read_exact(&mut b).unwrap_or_else(|e| panic!("short ordering dump: {e}"));
            u64::from_le_bytes(b)
        }
        let mut r = std::io::BufReader::new(std::fs::File::open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display())));
        let mut tag = [0u8; 8];
        r.read_exact(&mut tag).expect("ordering dump tag");
        let n = word(&mut r) as usize;
        let handles = word(&mut r) as usize;
        let entries = word(&mut r) as usize;
        let mut inp = Vec::with_capacity(handles);
        for _ in 0..handles {
            let (row, col) = (word(&mut r), word(&mut r));
            let at = |x: u64| if x == u64::MAX { usize::MAX } else { x as usize };
            inp.push((at(row), at(col)));
        }
        for _ in 0..handles {
            word(&mut r);
        }
        let rperm = (0..n).map(|_| word(&mut r) as usize).collect();
        let cperm = (0..n).map(|_| word(&mut r) as usize).collect();
        let rowptr = (0..=n).map(|_| word(&mut r) as usize).collect();
        let cols = (0..entries).map(|_| word(&mut r) as usize).collect();
        let diag = (0..n).map(|_| word(&mut r) as usize).collect();
        OrderingDump { n, inp, rperm, cperm, rowptr, cols, diag }
    }

    /// The worklist fill gives the reference's `rowptr`/`cols`/`diag` element for element: on the five large
    /// matrices captured from the engine (their pattern, their Markowitz order and the fill triple the reference
    /// fill made), and on 360 random patterns whose values are zeros, signed zeros, entries near the 1e-3 pivot
    /// threshold and singular matrices. The capture folder is named by `BSPICE_ORDER_DUMP_DIR`; without it the
    /// five-matrix case is skipped loudly and the random corpus still runs.
    #[test]
    fn symbolic_fill_matches_the_reference() {
        if let Some(dir) = std::env::var_os("BSPICE_ORDER_DUMP_DIR") {
            let dir = std::path::PathBuf::from(dir);
            for (file, n) in [
                ("mat-4097-0.bin", 4097),
                ("mat-10001-0.bin", 10001),
                ("mat-5002-0.bin", 5002),
                ("mat-20002-0.bin", 20002),
                ("mat-10002-0.bin", 10002),
            ] {
                let path = dir.join(file);
                assert!(path.is_file(), "BSPICE_ORDER_DUMP_DIR={}: {file} is not there", dir.display());
                let d = read_ordering_dump(&path);
                assert_eq!(d.n, n, "{file}: matrix size");
                let want = symbolic_fill_reference(d.n, &d.inp, &d.rperm, &d.cperm);
                assert_eq!((&want.0, &want.1, &want.2), (&d.rowptr, &d.cols, &d.diag), "{file}: the capture is the reference fill's own output");
                let mut rinv = vec![0; d.n];
                let mut cinv = vec![0; d.n];
                for k in 0..d.n {
                    rinv[d.rperm[k]] = k;
                    cinv[d.cperm[k]] = k;
                }
                let got = symbolic_fill(d.n, &d.inp, &rinv, &cinv);
                assert_eq!((&got.0, &got.1, &got.2), (&want.0, &want.1, &want.2), "{file}: rowptr/cols/diag");
                eprintln!("{file}: n = {}, pattern = {}, fill = {} - identical", d.n, d.inp.len() - 1, d.cols.len());
            }
        } else {
            eprintln!(
                "SKIPPED the five captured matrices (set BSPICE_ORDER_DUMP_DIR to the folder holding mat-4097-0.bin, mat-10001-0.bin, mat-5002-0.bin, mat-20002-0.bin and mat-10002-0.bin); the random corpus below ran"
            );
        }
        let mut seed = 0x2545_F491_4F6C_DD1Du64;
        let mut rnd = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let mut compared = 0usize;
        let mut singular = 0usize;
        let mut refused = 0usize;
        for case in 0..360 {
            // every fifth case is above the dense pick's range, so both picks supply the order
            let n = if case % 5 == 4 { 97 + (rnd() % 40) as usize } else { 3 + (rnd() % 60) as usize };
            let mut p = Pattern::new();
            for i in 1..=n {
                p.entry(i, i);
            }
            for _ in 0..(n * (1 + (rnd() % 4) as usize)) {
                p.entry(1 + (rnd() % n as u64) as usize, 1 + (rnd() % n as u64) as usize);
            }
            // zeros, signed zeros, and magnitudes on both sides of the 1e-3 relative pivot threshold
            let val = |r: u64| -> f64 {
                match r % 12 {
                    0 => 0.0,
                    1 => -0.0,
                    2 => 3e-3 * (1.0 + (1.0 / 1048576.0)),
                    3 => 3e-3 * (1.0 - (1.0 / 1048576.0)),
                    4 => -3e-3,
                    5 => 0.5,
                    6 => -0.5,
                    7 => 1.0,
                    8 => -1.0,
                    9 => 1e-3,
                    _ => ((r >> 8) % 2001) as f64 / 100.0 - 10.0 + ((r >> 20) % 7) as f64 * 1e-9,
                }
            };
            let raw: Vec<f64> = (0..p.len()).map(|_| val(rnd())).collect();
            // order on the same values with a heavier diagonal (a matrix the pick always finishes); the
            // factorization below runs on the raw ones, which cancel and leave a singular pivot
            let mut ord_vals = raw.clone();
            for (h, &(r, c)) in p.pos.iter().enumerate() {
                if h > 0 && r == c {
                    ord_vals[h] += 3.0;
                }
            }
            let mut lu: SparseLu<f64> = SparseLu::new(n, &p);
            if lu.order(&ord_vals).is_err() {
                refused += 1;
                continue;
            }
            let mut rinv = vec![0; n];
            let mut cinv = vec![0; n];
            for k in 0..n {
                rinv[lu.rperm[k]] = k;
                cinv[lu.cperm[k]] = k;
            }
            let want = symbolic_fill_reference(n, &lu.inp, &lu.rperm, &lu.cperm);
            assert_eq!((&lu.rowptr, &lu.cols, &lu.diag), (&want.0, &want.1, &want.2), "case {case}: order() uses the worklist fill");
            let got = symbolic_fill(n, &lu.inp, &rinv, &cinv);
            assert_eq!((&got.0, &got.1, &got.2), (&want.0, &want.1, &want.2), "case {case}: rowptr/cols/diag");
            if lu.numeric(&raw).is_err() {
                singular += 1;
            }
            compared += 1;
        }
        assert!(compared >= 300, "only {compared} of the 360 random matrices ordered");
        assert!(singular >= 1, "the corpus must hold singular factorizations of an ordered pattern, found {singular}");
        eprintln!("random patterns: {compared} compared, {singular} singular factorizations, {refused} with no usable pivot");
    }
}
