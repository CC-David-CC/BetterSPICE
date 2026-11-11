// Multiplexed 4-digit 7-segment display (seg7x4): which segment of which digit is lit, from the twelve pin currents,
// averaged over the multiplex period the way the eye sees it (persistence of vision). Pure (no DOM, no signals).
//
// Pins: a, b, c, d, e, f, g, dp (shared by the four digits), then the digit commons d1 to d4. On a common-cathode part
// (cc) the segment pins are anodes and the commons cathodes; on a common-anode one (ca) the other way round. The LED of
// segment j in digit k carries current when segment pin j and common k both do. Only the pin currents are known, so
// the current of segment j is shared among the digits in proportion to their commons' currents: exact when one digit
// is selected at a time (multiplexing), and a fair split when several are.

/** Current of each LED (index 8 * digit + segment, 32 of them) from the pin currents (current into the part, A). */
export function muxLedCurrents(pinI: ArrayLike<number>, ca: boolean, out = new Float64Array(32)): Float64Array {
  const sg = ca ? -1 : 1;
  let sum = 0;
  const dig = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) { const v = -sg * Number(pinI[8 + k] ?? 0); dig[k] = v > 0 && Number.isFinite(v) ? v : 0; sum += dig[k]; }
  for (let j = 0; j < 8; j++) {
    const v = sg * Number(pinI[j] ?? 0), s = v > 0 && Number.isFinite(v) ? v : 0;
    for (let k = 0; k < 4; k++) out[8 * k + j] = sum > 0 ? (s * dig[k]) / sum : 0;
  }
  return out;
}

/** Window used before the multiplex period is known, and the longest one (s of run time). */
export const MUX_DEFAULT_WIN = 0.02;
export const MUX_MAX_WIN = 0.5;
/** Fewest frames in the window: frames further apart than a digit's time each catch one digit, and only many of them
 *  average out to the true share (about 15 % off at 48). */
export const MUX_MIN_SAMPLES = 48;

/** Time-weighted mean of the LED currents over the last multiplex period. Each sample stands for the run time since
 *  the one before it. The period is the time between two turn-ons of the same digit; the window is that period (at
 *  least MUX_MIN_SAMPLES frames long, so frames far apart in run time still average over many), MUX_DEFAULT_WIN until a
 *  period is seen. Time going back (a restart, a scrub of the playhead) starts over. */
export class MuxAverager {
  private ts: number[] = [];
  private dts: number[] = [];
  private leds: Float64Array[] = [];
  private head = 0;
  private sum = new Float64Array(32);
  private sumDt = 0;
  private lastT = NaN;
  private on = [false, false, false, false];
  private lastOn = [NaN, NaN, NaN, NaN];
  private periods: number[] = [];
  private pushes = 0;
  /** the averaging window now in use (s of run time) */
  win = MUX_DEFAULT_WIN;
  readonly avg = new Float64Array(32);

  reset() {
    this.ts = []; this.dts = []; this.leds = []; this.head = 0; this.sum.fill(0); this.sumDt = 0; this.lastT = NaN;
    this.on = [false, false, false, false]; this.lastOn = [NaN, NaN, NaN, NaN]; this.periods = []; this.win = MUX_DEFAULT_WIN;
  }

  /** Take in the LED currents at run time t and return the averages (the same array each call). */
  push(t: number, led: ArrayLike<number>): Float64Array {
    if (!Number.isFinite(t)) return this.avg;
    if (Number.isNaN(this.lastT) || t < this.lastT - 1e-15 || t - this.lastT > MUX_MAX_WIN) {
      this.reset();
      this.lastT = t;
      for (let k = 0; k < 32; k++) this.avg[k] = Number(led[k]) || 0;
      this.digits(t, led);
      return this.avg;
    }
    const dt = t - this.lastT;
    if (dt <= 0) return this.avg; // the same moment drawn again (paused)
    this.lastT = t;
    const copy = Float64Array.from({ length: 32 }, (_, k) => Number(led[k]) || 0);
    this.ts.push(t); this.dts.push(dt); this.leds.push(copy);
    for (let k = 0; k < 32; k++) this.sum[k] += copy[k] * dt;
    this.sumDt += dt;
    this.digits(t, copy);
    // the window: the multiplex period, but never fewer than MUX_MIN_SAMPLES frames
    const n = this.ts.length - this.head;
    const spacing = n > 0 ? this.sumDt / n : dt;
    const per = this.period();
    this.win = Math.min(MUX_MAX_WIN, Math.max(per > 0 ? per : MUX_DEFAULT_WIN, MUX_MIN_SAMPLES * spacing));
    while (this.head < this.ts.length - 1 && t - this.ts[this.head] >= this.win) {
      const o = this.leds[this.head], d = this.dts[this.head];
      for (let k = 0; k < 32; k++) this.sum[k] -= o[k] * d;
      this.sumDt -= d;
      this.head++;
    }
    if (this.head > 512) { this.ts = this.ts.slice(this.head); this.dts = this.dts.slice(this.head); this.leds = this.leds.slice(this.head); this.head = 0; }
    // (now and then add up again from scratch, so rounding in the running sums cannot build up)
    if (++this.pushes % 1000 === 0) {
      this.sum.fill(0); this.sumDt = 0;
      for (let i = this.head; i < this.ts.length; i++) { for (let k = 0; k < 32; k++) this.sum[k] += this.leds[i][k] * this.dts[i]; this.sumDt += this.dts[i]; }
    }
    for (let k = 0; k < 32; k++) this.avg[k] = this.sumDt > 0 ? Math.max(0, this.sum[k] / this.sumDt) : 0;
    return this.avg;
  }

  /** Note the digits that just turned on, for the multiplex period. */
  private digits(t: number, led: ArrayLike<number>) {
    const cur = [0, 0, 0, 0];
    let mx = 0;
    for (let k = 0; k < 4; k++) { for (let j = 0; j < 8; j++) cur[k] += Number(led[8 * k + j]) || 0; mx = Math.max(mx, cur[k]); }
    for (let k = 0; k < 4; k++) {
      const now = mx > 1e-5 && cur[k] > 0.3 * mx;
      if (now && !this.on[k]) {
        if (Number.isFinite(this.lastOn[k])) { this.periods.push(t - this.lastOn[k]); if (this.periods.length > 8) this.periods.shift(); }
        this.lastOn[k] = t;
      }
      this.on[k] = now;
    }
  }
  /** Median of the recent periods (0 while none is known). */
  private period(): number {
    if (this.periods.length < 2) return 0;
    const p = this.periods.slice().sort((a, b) => a - b);
    return p[p.length >> 1];
  }
}
