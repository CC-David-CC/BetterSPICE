// Analysis result shapes shared by the setup dialog, the waveform viewer and the engine adapter.
import type { TolResult } from './tolerance';
export type AnalysisKind = 'tran' | 'ac' | 'dc' | 'op' | 'step' | 'fft' | 'tol';

export interface Series { name: string; unit: string; values: Float32Array | Float64Array | number[]; color?: string; /** the kept reference run's trace: drawn dashed, with a delta in the readout */ ref?: boolean }
/** x axis values in `t` (time, frequency or swept value). `series` is what the plot shows: the circuit's probes and
 *  the cross-probed traces; `all` is every signal the engine returned (the "All signals" view), absent when the run
 *  only computed the probed ones. */
export interface Waves { t: Float32Array | Float64Array | number[]; xUnit?: string; xLog?: boolean; series: Series[]; all?: Series[];
  /** time axis of `all` when it is not `t`: a long run keeps every signal as a peak-detect copy (two points per time slice,
   *  the lowest and highest value in it) on its own coarser axis, the probes at every step on `t` */
  allT?: Float32Array | Float64Array | number[] }

export interface BodeSeries { name: string; magDb: Float64Array; phaseDeg: Float64Array; ref?: boolean }
export interface BodeResult { f: Float64Array; series: BodeSeries[]; all?: BodeSeries[] }
export interface OpResult { rows: { name: string; value: number; unit: string }[] }

export type AnalysisResult = (
  | { kind: 'tran' | 'dc' | 'step' | 'fft'; waves: Waves; elapsedMs: number }
  | { kind: 'ac'; bode: BodeResult; elapsedMs: number }
  | { kind: 'op'; op: OpResult; elapsedMs: number }
  /** (`waves` stays empty: the code that reads the waveforms of a result then sees a plot with no traces) */
  | { kind: 'tol'; waves: Waves; tol: TolResult; elapsedMs: number }
) & {
  /** produced by the preview generator, not the engine */ synthetic?: boolean;
  /** an accurate-mode (ngspice, vendor models) run */ ngspice?: boolean;
  /** the accurate-mode run went to PSpice (Cadence-encrypted vendor models; `ngspice` is true as well) */ pspice?: boolean;
  /** a long accurate-mode run kept only the probed signals: a cross-probed trace needs another run */ limited?: boolean;
  /** labels of probes / traces the result has no signal for (shown under the plot, never dropped silently) */ missing?: string[];
  /** the part of `missing` a new run would supply: traces asked for after the run, which it did not save (the plot offers "Run again") */ rerun?: string[];
  /** a setup choice this run could not honour, shown under the plot */ note?: string;
};

export type Params = Record<string, string>;
