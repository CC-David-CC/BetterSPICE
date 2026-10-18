// Analysis result shapes shared by the setup dialog, the waveform viewer and the engine adapter.
export type AnalysisKind = 'tran' | 'ac' | 'dc' | 'op' | 'step' | 'fft';

export interface Series { name: string; unit: string; values: Float32Array | Float64Array | number[]; color?: string }
/** x axis values in `t` (time, frequency or swept value). */
export interface Waves { t: Float32Array | Float64Array | number[]; xUnit?: string; xLog?: boolean; series: Series[] }

export interface BodeResult { f: Float64Array; series: { name: string; magDb: Float64Array; phaseDeg: Float64Array }[] }
export interface OpResult { rows: { name: string; value: number; unit: string }[] }

export type AnalysisResult = (
  | { kind: 'tran' | 'dc' | 'step' | 'fft'; waves: Waves; elapsedMs: number }
  | { kind: 'ac'; bode: BodeResult; elapsedMs: number }
  | { kind: 'op'; op: OpResult; elapsedMs: number }
) & { /** produced by the preview generator, not the engine */ synthetic?: boolean };

export type Params = Record<string, string>;
