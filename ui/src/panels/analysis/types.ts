// Analysis result shapes shared by the setup dialog, the waveform viewer and the engine adapter.
import type { TolResult } from './tolerance';
import type { FmeaReportJson } from './failure';
import type { DerateResult } from '../derate/derate';
export type AnalysisKind = 'tran' | 'ac' | 'dc' | 'op' | 'step' | 'fft' | 'tol' | 'fail' | 'derate' | 'noise' | 'pz' | 'loop' | 'thd' | 'tf' | 'sens';

export interface Series { name: string; unit: string; values: Float32Array | Float64Array | number[]; color?: string; /** a parameter step's later values: the probe's colour mixed this far (0..1) toward the plot background, so every step of
   *  a probe keeps the probe's colour family (panels/analysis/WaveView.tsx seriesColor) */ shade?: number; /** the kept reference run's trace: drawn dashed, with a delta in the readout */ ref?: boolean; /** a reference trace: the live trace it compares with */ refOf?: string;
  /** the live tolerance band (state/band.ts): each corner's points, x in run time (the plot's x plus `off`), drawn as a
   *  shaded band under the trace */
  band?: { off: number; corners: { x: ArrayLike<number>; v: ArrayLike<number> }[] };
  /** a waveform math trace: a pane of its own when the plot splits by unit */ own?: boolean }
/** x axis values in `t` (time, frequency or swept value). `series` is what the plot shows: the circuit's probes and
 *  the cross-probed traces; `all` is every signal the engine returned (the "All signals" view), absent when the run
 *  only computed the probed ones. */
export interface Waves { t: Float32Array | Float64Array | number[]; xUnit?: string; xLog?: boolean; series: Series[]; all?: Series[];
  /** time axis of `all` when it is not `t`: a long run keeps every signal as a peak-detect copy (two points per time slice,
   *  the lowest and highest value in it) on its own coarser axis, the probes at every step on `t` */
  allT?: Float32Array | Float64Array | number[] }

export interface BodeSeries { name: string; magDb: Float64Array; phaseDeg: Float64Array; ref?: boolean; refOf?: string; color?: string; /** a stepped sweep's later runs: as Series.shade */ shade?: number }
export interface BodeResult { f: Float64Array; series: BodeSeries[]; all?: BodeSeries[] }
export interface OpResult { rows: { name: string; value: number; unit: string }[] }

/** One noise generator's or part's share of the output noise: density V/√Hz per frequency, rms over the sweep. */
export interface NoiseShare { name: string; density: Float64Array; total: number }
/** Noise analysis (bs_engine::noise::NoiseResult): densities in V/√Hz (the input one in A/√Hz for a current source). */
export interface NoiseData {
  f: Float64Array; output: string; source: string; inputUnit: 'V' | 'A';
  onoise: Float64Array; inoise: Float64Array; gain: Float64Array; onoiseTotal: number; inoiseTotal: number;
  /** each part, largest first, with its generators (thermal, shot, flicker ...) */
  parts: (NoiseShare & { type: string; totalIn: number; sources: NoiseShare[] })[];
  /** parts whose model has no noise generators */
  noiseless: string[];
  /** ngspice ran it (a circuit with vendor models) */
  engine?: string;
}
/** One pole or zero: s = re + j im (rad/s), f = |s| / 2π, Q of a complex pair. */
export interface PzRoot { re: number; im: number; f: number; q?: number | null }
/** Pole-zero analysis (bs_engine::pz::PzResult). */
export interface PzData {
  output: string; source: string; transfer: string; poles: PzRoot[]; zeros: PzRoot[];
  /** k in H(s) = k Π(s - z) / Π(s - p); null from ngspice */ gain: number | null;
  dcGain?: number | null;
  /** largest relative difference between the response rebuilt from the roots and a direct AC solve; null from ngspice */ check: number | null;
  engine?: string;
}

/** One frequency where |T| = 1 ('gain': margin = the phase margin there, degrees) or T is real and negative ('phase':
 *  margin = the gain margin, dB). */
export interface LoopCross { kind: 'gain' | 'phase'; f: number; magDb: number; phaseDeg: number; margin: number }
/** Loop-gain analysis (bs_engine::loopgain::LoopGainResult): T(f) of a feedback loop by double injection at a break. */
export interface LoopData {
  f: Float64Array; magDb: Float64Array; phaseDeg: Float64Array;
  /** the break as asked, the series source there (added for the run when `addedSource`), in words */
  at: string; source: string; addedSource: boolean; breakDesc: string;
  /** the nets on the two sides: where the loop's signal leaves the break and where it comes back */
  enters: string; returns: string;
  crossover: number | null; phaseMargin: number | null; gainMargin: number | null; gainMarginF: number | null;
  lowGainDb: number; crossings: LoopCross[];
  /** ngspice ran it (a circuit with vendor models) */
  engine?: string;
}

export type AnalysisResult = (
  | { kind: 'tran' | 'dc' | 'step' | 'fft'; waves: Waves; elapsedMs: number }
  | { kind: 'ac'; bode: BodeResult; elapsedMs: number }
  | { kind: 'op'; op: OpResult; elapsedMs: number }
  /** (`waves` stays empty: the code that reads the waveforms of a result then sees a plot with no traces) */
  | { kind: 'tol'; waves: Waves; tol: TolResult; elapsedMs: number }
  /** the failure estimate (FailView): the engine's FMEA report; `waves` stays empty */
  | { kind: 'fail'; waves: Waves; fmea: FmeaReportJson; elapsedMs: number }
  /** derating (DerateResultView): the backend's rows; `waves` stays empty */
  | { kind: 'derate'; waves: Waves; derate: DerateResult; elapsedMs: number }
  /** noise and pole-zero have their own views (NoiseView, PzView); `waves` stays empty as for 'tol' */
  | { kind: 'noise'; waves: Waves; noise: NoiseData; elapsedMs: number }
  | { kind: 'pz'; waves: Waves; pz: PzData; elapsedMs: number }
  /** Transfer function (.tf): bs_engine::tf::TfResult as the engine gives it (panels/analysis/tfResult.ts reads it). */
  | { kind: 'tf'; waves: Waves; tf: import('./tfResult').TfJson; elapsedMs: number }
  /** Sensitivity (.sens): bs_engine::sens::SensResult (panels/analysis/sensResult.ts reads it). */
  | { kind: 'sens'; waves: Waves; sens: import('./sensResult').SensJson; elapsedMs: number }
  /** loop gain has its own view (LoopView); `waves` stays empty */
  | { kind: 'loop'; waves: Waves; loop: LoopData; elapsedMs: number }
  /** THD: the Fourier core's harmonics of one probe of a transient, its own view (ThdView); `waves` stays empty as for 'loop' */
  | { kind: 'thd'; waves: Waves; thd: ThdData; elapsedMs: number }
) & {
  /** produced by the preview generator, not the engine */ synthetic?: boolean;
  /** an accurate-mode (ngspice, vendor models) run */ ngspice?: boolean;
  /** the accurate-mode run went to PSpice (Cadence-encrypted vendor models; `ngspice` is true as well) */ pspice?: boolean;
  /** a long accurate-mode run kept only the probed signals: a cross-probed trace needs another run */ limited?: boolean;
  /** labels of probes / traces the result has no signal for (shown under the plot, never dropped silently) */ missing?: string[];
  /** the part of `missing` a new run would supply: traces asked for after the run, which it did not save (the plot offers "Run again") */ rerun?: string[];
  /** a setup choice this run could not honour, shown under the plot */ note?: string;
  /** a Simulate transient run with the Newton predictor (state/predictor.ts): its header says so */ predictor?: boolean;
};

export type Params = Record<string, string>;

/** A THD run: the probe, the Fourier detail (fundamental, harmonics, THD and THD+N fractions) and how it was taken. */
export interface ThdData {
  signal: string; f0: number; from: number; to: number; periods: number; settle: number; step: number;
  /** the probe's unit: V, or A for a current */
  unit?: string;
  harmonics: { n: number; freq: number; mag: number; normMag: number }[];
  thd: number; thdn: number; band: [number, number] | null;
  /** the dB spectrum of the analysed periods (x in hertz) */
  spectrum: Waves;
  /** signal to noise and spurious-free dynamic range of that spectrum, in dB */
  snr?: number; sfdr?: number;
  /** the THD limit in dB (pass at or below), when the setup gives one */
  max?: number;
  /** what makes the result unreliable, each with its fix (a setup key and value) */
  problems: { what: string; fix: string; kind: 'tran' | 'thd'; key: string; value: string }[];
  /** the units shown: 'both' (dB and %), 'db' or 'pct' */
  show?: string;
  /** THD against the sine source's amplitude and frequency, one run per point (Run sweeps) */
  sweeps?: { source: string; amp: ThdSweepPoint[]; freq: ThdSweepPoint[] };
}

/** One sweep run: the swept value, its THD (a fraction, NaN when the run gave none) and the stop time it ran to. */
export interface ThdSweepPoint { x: number; thd: number; stop: number; error?: string }
