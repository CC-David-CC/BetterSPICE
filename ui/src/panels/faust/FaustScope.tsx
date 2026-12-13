// The Faust tab's Render (state/faust.ts renderFaustToScope): the program rendered offline on the circuit's own
// sources, the export's model run in Rust and the transient analysis on one time axis, one output at a time, with
// their relative RMS differences as `bspice verify-faust` measures them.
import { useState } from 'preact/hooks';
import { faustRender } from '@/state/faust';
import { TRAN_TOL } from '@/faust/drive';

const W = 1000, H = 200;

/** An SVG path of `v` on the plot: sample k at x (k + off) of `n`, values from `lo` to `hi`. */
function trace(v: ArrayLike<number>, off: number, n: number, lo: number, hi: number): string {
  const sx = W / Math.max(1, n - 1), sy = H / (hi - lo || 1);
  const parts: string[] = [];
  for (let k = 0; k < v.length; k++) {
    const y = v[k];
    if (!Number.isFinite(y)) continue;
    parts.push(`${parts.length ? 'L' : 'M'}${((k + off) * sx).toFixed(1)} ${(H - (y - lo) * sy).toFixed(1)}`);
  }
  return parts.join('');
}

const fmtRel = (x: number) => (x === 0 ? '0' : x.toExponential(1));

function fmtV(v: number): string {
  const a = Math.abs(v);
  if (a >= 1) return `${v.toPrecision(3)} V`;
  if (a >= 1e-3) return `${(v * 1e3).toPrecision(3)} mV`;
  return a > 0 ? `${(v * 1e6).toPrecision(3)} µV` : '0 V';
}

export function FaustScope() {
  const r = faustRender.value;
  const [pick, setPick] = useState(0);
  if (!r) return null;
  const o = Math.min(pick, r.outputs.length - 1);
  const prog = r.program[o] ?? new Float32Array(0), model = r.model[o] ?? [], tran = r.tran[o] ?? [];
  const n = Math.max(prog.length, model.length);
  let lo = Infinity, hi = -Infinity;
  for (const v of [prog, model, tran]) for (let k = 0; k < v.length; k++) { const y = v[k]; if (Number.isFinite(y)) { if (y < lo) lo = y; if (y > hi) hi = y; } }
  if (!Number.isFinite(lo)) { lo = -1; hi = 1; }
  const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.1 || 1e-3;
  lo -= pad; hi += pad;
  const f = r.figures;
  const zeroY = H - (0 - lo) * (H / (hi - lo));
  const ms = (n / r.sr) * 1000;
  const input = r.inputs.map((id, i) => (r.sine[i] ? `${id} as a 1 kHz sine of 1 V, since it holds still in the circuit` : id)).join(', ');
  return (
    <div class="fxp-scope" aria-label="Faust render">
      <div class="fxp-row">
        <b>Render</b>
        <span class="muted">{r.outputs.length > 1 ? '' : `V(${r.outputs[0]}), `}{ms.toFixed(ms < 10 ? 1 : 0)} ms at {r.sr} Hz on the circuit's own source{r.inputs.length > 1 ? 's' : ''}: {input}. {r.ms} ms.</span>
        {r.outputs.length > 1 && (
          <div class="seg" role="group" aria-label="Output shown">{r.outputs.map((name, k) => <button key={name} aria-pressed={k === o} onClick={() => setPick(k)}>V({name})</button>)}</div>
        )}
        <span class="grow" />
        <button class="btn2 sm" title="Remove the render" onClick={() => { faustRender.value = null; }}>Clear</button>
      </div>
      <div class="fxp-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`V(${r.outputs[o]}): the program, the Rust model and the transient analysis`}>
          {zeroY > 0 && zeroY < H && <line class="fxp-zero" x1={0} x2={W} y1={zeroY} y2={zeroY} />}
          {tran.length > 0 && <path class="fxp-tr-tran" d={trace(tran, r.lag, n, lo, hi)} />}
          <path class="fxp-tr-model" d={trace(model, 0, n, lo, hi)} />
          <path class="fxp-tr-prog" d={trace(prog, 0, n, lo, hi)} />
        </svg>
        <span class="fxp-axis fxp-ax-top">{fmtV(hi)}</span>
        <span class="fxp-axis fxp-ax-bot">{fmtV(lo)}</span>
        <span class="fxp-axis fxp-ax-end">{ms.toFixed(ms < 10 ? 1 : 0)} ms</span>
      </div>
      <div class="fxp-legend">
        <span><i class="fxp-sw fxp-sw-prog" />Program, compiled by libfaust</span>
        <span title="The export's model run in Rust on the same input. Only the float32 audio buffers separate the two."><i class="fxp-sw fxp-sw-model" />Rust model: the program differs by {fmtRel(f.programVsModel[o])}</span>
        {f.programVsTran && f.modelVsTran
          ? <span title={`Relative RMS differences from the transient analysis, as verify-faust measures them. It holds dk and wdf to ${TRAN_TOL}.`}><i class="fxp-sw fxp-sw-tran" />Transient analysis: the program differs by {fmtRel(f.programVsTran[o])}, the model by {fmtRel(f.modelVsTran[o])}{r.method !== 'sos' ? ` (tolerance ${TRAN_TOL})` : ''}</span>
          : <span class="muted">No transient analysis: {r.noTran}</span>}
      </div>
    </div>
  );
}
