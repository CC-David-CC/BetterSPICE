// The test signals of the Faust panel, as samples of peak 1: a sine, a logarithmic sweep, white noise and an impulse
// train, an audio file the user gives, the circuit's own sources (bs-wasm faustDrive, in volts, one channel per
// input), and a live input (live.ts). The player (player.ts) plays them in loops and the safety render (render.ts)
// feeds the same samples to the program offline before it may play (white noise at full scale for a live input,
// whose samples are not known). Pure, so the node tests run it.

export type SignalKind = 'sine' | 'sweep' | 'noise' | 'impulse' | 'file' | 'circuit' | 'live';

export interface SignalSpec {
  kind: SignalKind;
  /** The sine's frequency, in Hz. */
  freq: number;
  /** The peak voltage of the input: sample value 1.0 is 1 V in an exported program (not used by `circuit`, whose
   *  samples are volts). */
  volts: number;
}

/** The sweep goes from 20 Hz to 20 kHz (or 0.45 of the rate, if lower) in this time, then starts again. */
export const SWEEP_SECONDS = 4;
/** Impulses per second. */
export const IMPULSE_RATE = 2;
/** Length of the noise loop. */
export const NOISE_SECONDS = 2;

/** The frames of one loop of a looped signal at `sr` (the sine is played by an oscillator, not a loop). */
export function loopFrames(kind: Exclude<SignalKind, 'sine' | 'file' | 'circuit' | 'live'>, sr: number): number {
  return Math.round(sr * (kind === 'sweep' ? SWEEP_SECONDS : kind === 'noise' ? NOISE_SECONDS : 1 / IMPULSE_RATE));
}

/** A small deterministic generator (mulberry32), so the noise of the safety render is the noise that plays. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `frames` samples of the signal at `sr`, peak 1 (the volts are applied by the caller). Looped kinds repeat their
 *  loop, so the first `loopFrames` samples are the loop the player plays. */
export function signalSamples(kind: Exclude<SignalKind, 'file' | 'circuit' | 'live'>, sr: number, frames: number, freq = 1000): Float32Array<ArrayBuffer> {
  const out = new Float32Array(frames);
  if (kind === 'sine') {
    const w = 2 * Math.PI * freq / sr;
    for (let n = 0; n < frames; n++) out[n] = Math.sin(w * n);
    return out;
  }
  const loop = loopFrames(kind, sr);
  if (kind === 'impulse') {
    for (let n = 0; n < frames; n += loop) out[n] = 1;
    return out;
  }
  const one = new Float32Array(loop);
  if (kind === 'noise') {
    const r = rng(0x5eed);
    for (let n = 0; n < loop; n++) one[n] = 2 * r() - 1;
  } else {
    // exponential sweep: the phase is the integral of f(t) = f0 (f1/f0)^(t/T)
    const f0 = 20, f1 = Math.min(20_000, 0.45 * sr), T = SWEEP_SECONDS, k = Math.log(f1 / f0);
    for (let n = 0; n < loop; n++) {
      const t = n / sr;
      one[n] = Math.sin(2 * Math.PI * f0 * T / k * (Math.exp(k * t / T) - 1));
    }
  }
  for (let n = 0; n < frames; n++) out[n] = one[n % loop];
  return out;
}

/** `frames` samples of a file's samples (or of one input of the circuit's drive) played in a loop, as the player loops
 *  it. */
export function fileSamples(data: ArrayLike<number>, frames: number): Float32Array<ArrayBuffer> {
  const src = data instanceof Float32Array ? data : Float32Array.from(data);
  const out = new Float32Array(frames);
  if (!src.length) return out;
  for (let n = 0; n < frames; n += src.length) out.set(src.subarray(0, Math.min(src.length, frames - n)), n);
  return out;
}

/** One channel from a file's channels: their mean. */
export function monoMix(channels: Float32Array[]): Float32Array<ArrayBuffer> {
  const n = channels[0]?.length ?? 0, out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i] / channels.length;
  return out;
}
