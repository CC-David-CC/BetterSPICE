// A frame of the circuit's state out of a finished transient run at one moment, for the readouts (Measurements, the
// inspector, the values on the schematic) while the Analysis plot's playhead is on the run. Pure (no app state), so
// it runs under plain node for the tests (ui/tests/tran-frame.test.mjs).
//
// The run saves only some signals (the probes; every net and part current when "All signals" was on). What it did not
// save is NaN here, which the readouts show as "–": a readout never claims a value the run did not produce.
import type { Frame } from '../../engine/types';
import { interpAt } from './decimate';

export interface FrameSource {
  /** the viewed circuit's nets (index 0 is ground when `hasGround`) and its grid point -> net map */
  nNets: number; hasGround: boolean; netOf: Map<string, number>;
  /** pin count of each part, in document order */
  pins: number[];
  /** parts that carry no current of their own (the ground symbol): not counted as missing */
  silent?: boolean[];
  /** the run's column for a net's voltage / a part's current into pin 0 (index = net / part); null = not saved */
  voltage(net: number): ArrayLike<number> | null;
  current(part: number): ArrayLike<number> | null;
  /** the time axis of a column that is not on the run's own (a peak-detect copy of every signal) */
  xOf?(col: ArrayLike<number>): ArrayLike<number> | undefined;
}

export interface TranFrame {
  frame: Frame;
  /** how many nets (ground excluded) and parts the run has a value for, of how many there are */
  nets: number; netsSaved: number; parts: number; partsSaved: number;
}

/** The state at time `t` of a run sampled at `x`. A two-pin part's current leaves by the other pin; for a part with more
 *  pins only pin 0's current is known (the run keeps one current per part). */
export function frameAt(src: FrameSource, x: ArrayLike<number>, t: number): TranFrame {
  const nodeV = new Float64Array(src.nNets).fill(NaN);
  let nets = 0, netsSaved = 0;
  for (let n = 0; n < src.nNets; n++) {
    if (src.hasGround && n === 0) { nodeV[0] = 0; continue; }
    nets++;
    const c = src.voltage(n);
    if (c) { const v = interpAt(src.xOf?.(c) ?? x, c, t); nodeV[n] = v; if (isFinite(v)) netsSaved++; }
  }
  const pinI: Float64Array[] = [];
  let partsSaved = 0, parts = 0;
  src.pins.forEach((m, k) => {
    const a = new Float64Array(m).fill(NaN);
    if (src.silent?.[k]) { a.fill(0); pinI.push(a); return; }
    parts++;
    const c = src.current(k);
    if (c) {
      const i = interpAt(src.xOf?.(c) ?? x, c, t);
      if (isFinite(i)) { a[0] = i; if (m === 2) a[1] = -i; partsSaved++; }
    }
    pinI.push(a);
  });
  return { frame: { t, nodeV, pinI, netOfPoint: src.netOf }, nets, netsSaved, parts, partsSaved };
}
