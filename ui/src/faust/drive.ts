// The circuit's own drive of a Faust program (bs-wasm faustDrive, crates/bs-engine/src/export_faust/drive.rs) and
// what the Render button measures with it: the program rendered on the drive against the export's model run in Rust
// and against the transient analysis, as relative RMS differences, the way `bspice verify-faust` measures them. Pure,
// so the node tests run it.

/** What faustDrive returns: per input the source less its operating-point value (V) at `sr` over the circuit's
 *  simulation time (`sine`: the source holds still, so it is a 1 kHz sine of 1 V); per output the model's output and,
 *  unless `noTran` says why not, the transient analysis at the same instants, both less their operating-point value.
 *  The program lags `tran` by `lag` samples (oversampling) and the comparison starts at sample `from`. */
export interface FaustDrive {
  method: 'sos' | 'dk' | 'wdf';
  sr: number;
  inputs: string[];
  outputs: string[];
  u: number[][];
  sine: boolean[];
  uOp: number[];
  yOp: number[];
  model: number[][];
  tran: number[][];
  lag: number;
  from: number;
  modelVsTran: number[];
  noTran: string | null;
}

/** Relative RMS difference of `y` from a reference `r` that it lags by `lag` samples, from sample `from` on (the
 *  absolute RMS difference when the reference is zero): verify.rs rel_rms. */
export function relRms(y: ArrayLike<number>, r: ArrayLike<number>, lag = 0, from = 0): number {
  const n = Math.min(r.length, Math.max(0, y.length - lag));
  let e2 = 0, r2 = 0;
  for (let k = Math.min(from, n); k < n; k++) {
    const d = y[k + lag] - r[k];
    e2 += d * d;
    r2 += r[k] * r[k];
  }
  return r2 > 0 ? Math.sqrt(e2 / r2) : Math.sqrt(e2);
}

/** The Render's figures, per output: the program against the Rust model (the same arithmetic: only the float32 of
 *  the Web Audio buffers between them), the program and the model against the transient analysis (null without it). */
export interface RenderFigures {
  programVsModel: number[];
  programVsTran: number[] | null;
  modelVsTran: number[] | null;
}

export function renderFigures(program: ArrayLike<number>[], d: FaustDrive): RenderFigures {
  const tranOk = !d.noTran && d.tran.length === d.outputs.length;
  return {
    programVsModel: d.outputs.map((_, o) => relRms(program[o] ?? [], d.model[o] ?? [])),
    programVsTran: tranOk ? d.outputs.map((_, o) => relRms(program[o] ?? [], d.tran[o], d.lag, d.from)) : null,
    modelVsTran: tranOk ? d.modelVsTran : null,
  };
}

/** The drive's inputs as the program's input buffers, in volts. */
export function driveInputs(d: FaustDrive): Float32Array<ArrayBuffer>[] {
  return d.u.map(a => Float32Array.from(a));
}

/** Whether two drives give the program the same input. */
export function sameInput(a: FaustDrive | null, b: FaustDrive | null): boolean {
  if (!a || !b || a.sr !== b.sr || a.u.length !== b.u.length) return false;
  return a.u.every((x, i) => x.length === b.u[i].length && x.every((v, k) => v === b.u[i][k]));
}

/** The tolerance `bspice verify-faust` holds a model to against the transient analysis (dk and wdf, export_faust/
 *  verify.rs DK_TOL); the sos method is checked against the AC analysis instead. */
export const TRAN_TOL = 1e-2;
