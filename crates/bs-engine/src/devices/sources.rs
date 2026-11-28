//! Independent and controlled sources.

use crate::math::CrMath as _;
use crate::num::ClampF;
use std::f64::consts::PI;

use crate::circuit::Part;
use crate::device::{Device, G2};
use crate::diag::Diag;
use crate::engine::{LoadCtx, Setup, States};

/// Time function of an independent source.
#[derive(Clone, Debug)]
pub enum Wave {
    Dc(f64),
    /// `offset + amp sin(2π freq (t - delay) + phase)` from `delay` on; before it the value at `delay` (no jump; a
    /// negative delay is a plain time shift)
    /// `theta` (1/s): damping, the SPICE SIN `theta`: the amplitude is multiplied by exp(-theta (t - delay)); 0 = none
    Sin { amp: f64, freq: f64, offset: f64, phase: f64, delay: f64, theta: f64 },
    Pulse { v1: f64, v2: f64, delay: f64, rise: f64, fall: f64, width: f64, period: f64 },
    /// SPICE EXP(v1 v2 td1 tau1 td2 tau2): v1 until td1, then rises towards v2 with tau1, from td2 falls back towards v1 with tau2
    Exp { v1: f64, v2: f64, td1: f64, tau1: f64, td2: f64, tau2: f64 },
    /// SPICE SFFM(vo va fc mdi fs): vo + va sin(2 pi fc t + mdi sin(2 pi fs t)), from t = 0 (SPICE has no delay here)
    Sffm { vo: f64, va: f64, fc: f64, mdi: f64, fs: f64 },
    /// SPICE AM(va oc fm fc td): va (oc + sin(2 pi fm (t - td))) sin(2 pi fc (t - td)) from td, 0 before
    Am { va: f64, oc: f64, fm: f64, fc: f64, td: f64 },
    /// points (time order), time offset `td` (the list starts td later) and the repeat time `rep` (SPICE `r=`:
    /// after the last point the section from `rep` to the last point repeats forever; None = play once)
    Pwl { pts: Vec<(f64, f64)>, td: f64, rep: Option<f64> },
}

/// Repeat time of a PWL list: `r` when it lies inside the list, before the last point (else no repeat).
pub fn pwl_repeat(pts: &[(f64, f64)], r: Option<f64>) -> Option<f64> {
    let r = r?;
    let (first, last) = (pts.first()?.0, pts.last()?.0);
    (r.is_finite() && r >= first && r < last).then_some(r)
}

impl Wave {
    pub fn from_part(p: &Part) -> Wave {
        match p.kind.as_str() {
            "vdc" | "battery" => Wave::Dc(p.num("v", if p.kind == "battery" { 3.7 } else { 5.0 })),
            "idc" => Wave::Dc(p.num("i", 1e-3)),
            "vsin" | "isin" if matches!(p.str("wave"), Some("exp" | "sffm" | "am")) => {
                let cur = p.kind == "isin";
                let amp = p.num("amp", if cur { 1e-3 } else { 5.0 });
                match p.str("wave") {
                    Some("exp") => {
                        let td1 = p.num("td1", 0.0).max(0.0);
                        Wave::Exp {
                            v1: p.num("v1", 0.0),
                            v2: p.num("v2", if cur { 1e-3 } else { 5.0 }),
                            td1,
                            tau1: p.num("tau1", 1e-3).max(1e-15),
                            td2: p.num("td2", td1 + 1e-3).max(td1),
                            tau2: p.num("tau2", 1e-3).max(1e-15),
                        }
                    }
                    Some("sffm") => Wave::Sffm { vo: p.num("offset", 0.0), va: amp, fc: p.num("freq", 1e3), mdi: p.num("mdi", 5.0), fs: p.num("fs", 100.0) },
                    _ => Wave::Am { va: amp, oc: p.num("oc", 0.0), fm: p.num("fm", 100.0), fc: p.num("freq", 1e3), td: p.num("delay", 0.0).max(0.0) },
                }
            }
            "vsin" | "isin" => Wave::Sin {
                amp: p.num("amp", if p.kind == "vsin" { 5.0 } else { 1e-3 }),
                freq: p.num("freq", 50.0),
                offset: p.num("offset", 0.0),
                phase: p.num("phase", 0.0),
                delay: p.num("delay", 0.0).max(0.0),
                theta: p.num("theta", 0.0),
            },
            "vpulse" => {
                let period = p.num("period", 1e-5).max(1e-15);
                Wave::Pulse {
                    v1: p.num("v1", 0.0),
                    v2: p.num("v2", 5.0),
                    delay: p.num("delay", 0.0).max(0.0),
                    rise: p.num("rise", 1e-9).max(1e-12),
                    fall: p.num("fall", 1e-9).max(1e-12),
                    width: p.num("width", 5e-6).max(0.0),
                    period,
                }
            }
            "vfunc" | "ifunc" => Wave::func(p),
            "vsquare" => {
                // simple square: low / high, frequency, duty (high time at the 50 % level); 1 ns edges unless
                // `rise` / `fall` are set (then at most 45 % of the period each, like the function generator)
                let period = 1.0 / p.num("freq", 1e3).max(1e-12);
                let duty = p.num("duty", 0.5).clamp(0.0, 1.0);
                let edge = (1e-9f64).min(period * 1e-3);
                let rise = if p.has("rise") { p.num("rise", edge).clampf(1e-12, period * 0.45) } else { edge };
                let fall = if p.has("fall") { p.num("fall", edge).clampf(1e-12, period * 0.45) } else { edge };
                let width = (duty * period - (rise + fall) / 2.0).clampf(0.0, (period - rise - fall).max(0.0));
                Wave::Pulse { v1: p.num("vlo", 0.0), v2: p.num("vhi", 5.0), delay: p.num("delay", 0.0).max(0.0), rise, fall, width, period }
            }
            "vpwl" => {
                let mut pts = Vec::new();
                if let Some(a) = p.p.get("points").and_then(|v| v.as_array()) {
                    for q in a {
                        if let Some(q) = q.as_array() {
                            if let (Some(t), Some(v)) = (q.first().and_then(|x| x.as_f64()), q.get(1).and_then(|x| x.as_f64())) {
                                pts.push((t, v));
                            }
                        }
                    }
                }
                if pts.is_empty() {
                    pts.push((0.0, 0.0));
                }
                // lookups bisect: keep the table in time order (stable, so equal times keep their order)
                pts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
                let rep = pwl_repeat(&pts, p.p.get("r").and_then(|v| v.as_f64()));
                Wave::Pwl { td: p.num("td", 0.0), rep, pts }
            }
            _ => Wave::Dc(0.0),
        }
    }

    /// Function generator (`vfunc` / `ifunc`): `wave` sine | square | triangle | sawtooth, `freq`, `vpp` (peak to
    /// peak; `ipp` for ifunc), `levels` from0 (0 .. vpp) | centred (-vpp/2 .. +vpp/2) | custom (`offset` = mid level),
    /// `duty` (0..1: high time of a square at the 50 % level, rising fraction of a triangle), `rise`, `fall` (square
    /// edges; the sawtooth's fall), `phase` (degrees), `delay` (s). Square / triangle / sawtooth are exact
    /// piecewise-linear pulses (corners are breakpoints), sine is a sine; phase becomes a time shift.
    fn func(p: &Part) -> Wave {
        let current = p.kind == "ifunc";
        // `wave` wins; the variant (library entry "Square wave", "Triangle wave"...) is the default
        let wave = p.p.get("wave").and_then(|v| v.as_str()).map(str::to_string)
            .or_else(|| p.variant.clone().filter(|v| !v.is_empty()))
            .unwrap_or_else(|| "square".into());
        let freq = p.num("freq", 1e3).max(1e-12);
        let period = 1.0 / freq;
        let pp = p.num(if current { "ipp" } else { "vpp" }, if current { 2e-3 } else { 5.0 }).abs();
        let levels = p.p.get("levels").and_then(|v| v.as_str()).unwrap_or("from0");
        let mid = match levels {
            "centred" | "centered" => 0.0,
            "custom" => p.num("offset", 0.0),
            _ => pp / 2.0,
        };
        let (lo, hi) = (mid - pp / 2.0, mid + pp / 2.0);
        let duty = p.num("duty", 0.5).clamp(0.0, 1.0);
        let phase = p.num("phase", 0.0);
        let delay = p.num("delay", 0.0).max(0.0);
        // phase as a time shift; a negative delay keeps the waveform periodic from t = 0
        let shift = delay - (phase / 360.0).rem_euclid(1.0) * period;
        match wave.as_str() {
            // starts at the beginning of its period (the mid level, rising) at `shift`, like the other waves: a start
            // delay holds the mid level until then
            "sine" | "sin" => Wave::Sin { amp: pp / 2.0, freq, offset: mid, phase: 0.0, delay: shift, theta: 0.0 },
            "triangle" | "tri" => {
                let rise = (duty * period).clampf(period * 1e-6, period * (1.0 - 1e-6));
                Wave::Pulse { v1: lo, v2: hi, delay: shift, rise, fall: period - rise, width: 0.0, period }
            }
            "sawtooth" | "saw" | "ramp" => {
                let fall = p.num("fall", period * 1e-3).clampf(1e-12, period * 0.5);
                Wave::Pulse { v1: lo, v2: hi, delay: shift, rise: period - fall, fall, width: 0.0, period }
            }
            _ => {
                // square: duty measured at the 50 % level, edges of length rise / fall inside the period
                let rise = p.num("rise", 1e-9).clampf(1e-12, period * 0.45);
                let fall = p.num("fall", 1e-9).clampf(1e-12, period * 0.45);
                let width = (duty * period - (rise + fall) / 2.0).clampf(0.0, (period - rise - fall).max(0.0));
                Wave::Pulse { v1: lo, v2: hi, delay: shift, rise, fall, width, period }
            }
        }
    }

    pub fn value(&self, t: f64) -> f64 {
        match self {
            Wave::Dc(v) => *v,
            Wave::Sin { amp, freq, offset, phase, delay, theta } => {
                let s = (2.0 * PI * freq * (t - delay).max(0.0) + phase * PI / 180.0).cr_sin();
                if *theta == 0.0 {
                    offset + amp * s
                } else {
                    offset + amp * (-theta * (t - delay).max(0.0)).cr_exp() * s
                }
            }
            Wave::Exp { v1, v2, td1, tau1, td2, tau2 } => {
                if t <= *td1 {
                    return *v1;
                }
                let up = (v2 - v1) * (1.0 - (-(t - td1) / tau1).cr_exp());
                if t <= *td2 {
                    v1 + up
                } else {
                    v1 + up + (v1 - v2) * (1.0 - (-(t - td2) / tau2).cr_exp())
                }
            }
            Wave::Sffm { vo, va, fc, mdi, fs } => vo + va * (2.0 * PI * fc * t + mdi * (2.0 * PI * fs * t).cr_sin()).cr_sin(),
            Wave::Am { va, oc, fm, fc, td } => {
                if t <= *td {
                    return 0.0;
                }
                let u = t - td;
                va * (oc + (2.0 * PI * fm * u).cr_sin()) * (2.0 * PI * fc * u).cr_sin()
            }
            Wave::Pulse { v1, v2, delay, rise, fall, width, period } => {
                if t < *delay {
                    return *v1;
                }
                let tt = (t - delay) % period;
                if tt < *rise {
                    v1 + (v2 - v1) * tt / rise
                } else if tt < rise + width {
                    *v2
                } else if tt < rise + width + fall {
                    v2 + (v1 - v2) * (tt - rise - width) / fall
                } else {
                    *v1
                }
            }
            Wave::Pwl { pts: p, td, rep } => {
                let t = Self::pwl_local(p, *td, *rep, t);
                if t <= p[0].0 {
                    return p[0].1;
                }
                // first point at or after t (bisection: a long table is read at every Newton iteration)
                let i = p.partition_point(|q| q.0 < t);
                if i >= p.len() {
                    return p[p.len() - 1].1;
                }
                let (a, b) = (p[i - 1], p[i]);
                let dt = b.0 - a.0;
                if dt <= 0.0 {
                    return b.1;
                }
                a.1 + (b.1 - a.1) * (t - a.0) / dt
            }
        }
    }

    pub fn has_breakpoints(&self) -> bool {
        matches!(self, Wave::Pulse { .. } | Wave::Pwl { .. } | Wave::Exp { .. }) || matches!(self, Wave::Sin { delay, .. } if *delay > 0.0)
    }

    pub fn next_breakpoint(&self, t: f64) -> f64 {
        match self {
            Wave::Pulse { delay, rise, fall, width, period, .. } => {
                if t < *delay {
                    return *delay;
                }
                let k = ((t - delay) / period).floor();
                let base = delay + k * period;
                for off in [0.0, *rise, rise + width, rise + width + fall, *period, period + rise] {
                    let b = base + off;
                    if b > t {
                        return b;
                    }
                }
                base + 2.0 * period
            }
            Wave::Pwl { pts: p, td, rep } => {
                let u = t - td;
                let last = p[p.len() - 1].0;
                match rep {
                    // repeating: corners of the pass that holds u (and the start of the next pass)
                    Some(r) if u >= last => {
                        let per = last - r;
                        let k = ((u - last) / per).floor();
                        let base = last + k * per;
                        let i0 = p.partition_point(|q| q.0 < *r);
                        for q in &p[i0..] {
                            let b = base + (q.0 - r) + td;
                            if b > t && q.0 > *r {
                                return b;
                            }
                        }
                        base + per + td
                    }
                    _ => p.get(p.partition_point(|q| q.0 <= u)).map(|q| q.0 + td).unwrap_or(if rep.is_some() { last + td } else { f64::INFINITY }),
                }
            }
            Wave::Sin { delay, .. } if t < *delay => *delay,
            Wave::Exp { td1, td2, .. } => [*td1, *td2].into_iter().find(|&b| b > t).unwrap_or(f64::INFINITY),
            _ => f64::INFINITY,
        }
    }

    /// Time to look up in a PWL list: shifted by `td`; past the last point of a repeating list, folded back into
    /// the section rep .. last.
    fn pwl_local(p: &[(f64, f64)], td: f64, rep: Option<f64>, t: f64) -> f64 {
        let u = t - td;
        let last = p[p.len() - 1].0;
        match rep {
            // the end of each repeat is the last point (the value just before the jump back to `r`), as at the first
            // end and in ngspice; a remainder of 0 (or round-off of the breakpoint time above it) used to give the
            // value at `r` there from the second repeat on
            Some(r) if u > last => match (u - last).rem_euclid(last - r) {
                m if m <= 1e-12 * (last - r) => last,
                m => r + m,
            },
            _ => u,
        }
    }

    pub fn max_step(&self) -> f64 {
        match self {
            Wave::Sin { freq, .. } if *freq > 0.0 => 1.0 / (20.0 * freq),
            Wave::Sffm { fc, fs, .. } if *fc > 0.0 => 1.0 / (20.0 * fc.max(*fs)),
            Wave::Am { fc, fm, .. } if *fc > 0.0 => 1.0 / (20.0 * fc.max(*fm)),
            // a period already ends a step at its edges; saying so lets a transient refuse a period of 1e-15 s at once
            Wave::Pulse { period, .. } if *period > 0.0 => *period,
            _ => f64::INFINITY,
        }
    }

    /// The frequency (a sine) or the period (a pulse train) was edited while the circuit runs: this wave, already built from
    /// the new values, goes on from the point of its cycle `old` was at time `t`. A sine keeps its angle (its `phase` moves
    /// by the difference), a pulse train its place in the period (its `delay` moves). Without it sin(2 pi f t) at t of
    /// seconds jumps by whole turns for a small edit of f, and a dragged frequency slider tears the waveform to pieces.
    /// Edits of anything but the frequency (phase, delay, amplitude, duty) and every other wave are left as they are.
    pub fn continue_from(&mut self, old: &Wave, t: f64) {
        match (self, old) {
            (Wave::Sin { freq, phase, delay, .. }, Wave::Sin { freq: f1, phase: ph1, delay: d1, .. }) if freq != f1 && freq.is_finite() && f1.is_finite() && t.is_finite() => {
                let a1 = 2.0 * PI * f1 * (t - d1).max(0.0) + ph1 * PI / 180.0;
                let a2 = 2.0 * PI * *freq * (t - *delay).max(0.0);
                *phase = (a1 - a2).rem_euclid(2.0 * PI) * 180.0 / PI;
            }
            (Wave::Pulse { delay, period, .. }, Wave::Pulse { delay: d1, period: p1, .. })
                if period != p1 && *period > 0.0 && *p1 > 0.0 && period.is_finite() && p1.is_finite() && t.is_finite() && t > *d1 =>
            {
                let frac = ((t - d1) % p1) / p1;
                *delay = t - frac * *period;
            }
            _ => {}
        }
    }

    /// Change the DC value (dc_sweep): the source gives `v`, as ngspice's `.dc` replaces a source's DC value. A sine
    /// used to keep `amp sin(phase)` on top of the swept offset (V7: a 1 V sine at phase 30 deg swept to 1 V gave 1.5 V).
    pub fn set_dc(&mut self, v: f64) {
        match self {
            Wave::Dc(x) => *x = v,
            _ => *self = Wave::Dc(v),
        }
    }
}

impl Wave {
    /// Move a sine's phase (degrees) or a pulse train's start (s) by `off` (the shift of earlier frequency edits).
    fn shifted(&mut self, off: f64) {
        match self {
            Wave::Sin { phase, .. } => *phase += off,
            Wave::Pulse { delay, .. } => *delay += off,
            _ => {}
        }
    }
    /// How far this wave's phase or start is from `base`'s (what `shifted` would take back).
    fn shift_from(&self, base: &Wave) -> f64 {
        match (self, base) {
            (Wave::Sin { phase, .. }, Wave::Sin { phase: p0, .. }) => phase - p0,
            (Wave::Pulse { delay, .. }, Wave::Pulse { delay: d0, .. }) => delay - d0,
            _ => 0.0,
        }
    }
}

/// A source whose frequency was edited while running goes on in its cycle (`Wave::continue_from`): the shift that took
/// it there stays on the wave through every later edit of the part, so an amplitude or offset edit does not move the phase.
/// Nothing is stored for a source that was never edited (the wave is the part's, bit for bit).
#[derive(Clone, Debug, Default)]
struct Cont {
    off: f64,
    prev: Option<Wave>,
}

impl Cont {
    /// The part was edited: `wave` becomes `new` with the shift so far; the wave it replaced waits for `keep`.
    fn replace(&mut self, wave: &mut Wave, new: Wave) {
        let old = std::mem::replace(wave, new);
        if self.off != 0.0 {
            wave.shifted(self.off);
        }
        self.prev = Some(old);
    }
    /// At accepted time `t`, after `replace`: a changed frequency or period continues the old wave's cycle.
    fn keep(&mut self, wave: &mut Wave, new: &Part, t: f64) {
        if let Some(old) = self.prev.take() {
            wave.continue_from(&old, t);
            self.off = wave.shift_from(&Wave::from_part(new));
        }
    }
}

/// Voltage source (vdc, vsin, vpulse, vpwl) and battery (with series r).
pub struct VSource {
    a: usize,
    b: usize,
    pub wave: Wave,
    r: f64,
    br: usize,
    h: [usize; 5],
    cont: Cont,
}

impl VSource {
    pub fn new(p: &Part) -> VSource {
        // a battery's internal resistance `r`; any other source: the series resistance `rs` of a real source (0 = ideal)
        let r = if p.kind == "battery" { p.num("r", 0.05) } else { p.num("rs", 0.0).max(0.0) };
        VSource { a: p.nets[0], b: p.nets[1], wave: Wave::from_part(p), r, br: 0, h: [0; 5], cont: Cont::default() }
    }
}

impl Device for VSource {
    fn setup(&mut self, s: &mut Setup) {
        self.br = s.branch("");
        self.h = [
            s.entry(self.a, self.br),
            s.entry(self.b, self.br),
            s.entry(self.br, self.a),
            s.entry(self.br, self.b),
            s.entry(self.br, self.br),
        ];
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let m = &mut cx.m;
        m[self.h[0]] += 1.0;
        m[self.h[1]] -= 1.0;
        m[self.h[2]] += 1.0;
        m[self.h[3]] -= 1.0;
        // v(+) - v(-) - r i = V  (current i flows into + through the source)
        m[self.h[4]] -= self.r;
        cx.rhs[self.br] += self.wave.value(cx.t) * cx.srcfact;
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        out[0] = x[self.br];
        out[1] = -x[self.br];
    }
    fn has_breakpoints(&self) -> bool {
        self.wave.has_breakpoints()
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.wave.next_breakpoint(t)
    }
    fn max_step(&self) -> f64 {
        self.wave.max_step()
    }
    fn noise(&self, _x: &[f64], out: &mut Vec<crate::noise::NoiseSrc>) {
        // a battery's internal resistance, in series with the branch
        if self.r > 0.0 {
            out.push(crate::noise::NoiseSrc::thermal_v("r", self.br, self.r, crate::noise::T_NOM));
        }
    }
    fn branch(&self) -> Option<usize> {
        Some(self.br)
    }
    fn set_dc(&mut self, v: f64) -> bool {
        self.wave.set_dc(v);
        true
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.cont.replace(&mut self.wave, Wave::from_part(p));
        self.r = if p.kind == "battery" { p.num("r", 0.05) } else { p.num("rs", 0.0).max(0.0) };
        Ok(true)
    }
    fn keep_phase(&mut self, _old: &Part, new: &Part, t: f64) {
        self.cont.keep(&mut self.wave, new, t);
    }
}

/// Current source: current leaves the + pin into the circuit.
pub struct ISource {
    a: usize,
    b: usize,
    pub wave: Wave,
    t: f64,
    /// parallel (output) resistance `rp` of a real current source; 0 = ideal
    rp: f64,
    g2: G2,
    cont: Cont,
}

impl ISource {
    pub fn new(p: &Part) -> ISource {
        ISource { a: p.nets[0], b: p.nets[1], wave: Wave::from_part(p), t: 0.0, rp: Self::rp_of(p), g2: G2::default(), cont: Cont::default() }
    }
    fn rp_of(p: &Part) -> f64 {
        let r = p.num("rp", 0.0);
        if r.is_finite() && r > 0.0 { r } else { 0.0 }
    }
    fn i(&self, t: f64, f: f64) -> f64 {
        self.wave.value(t) * f
    }
}

impl Device for ISource {
    fn setup(&mut self, s: &mut Setup) {
        if self.rp > 0.0 {
            self.g2 = G2::new(s, self.a, self.b);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        if self.rp > 0.0 {
            self.g2.conductance(cx, 1.0 / self.rp);
        }
        let i = self.i(cx.t, cx.srcfact);
        // flows out of + into the circuit: injected at a, drawn from b
        cx.rhs[self.a] += i;
        cx.rhs[self.b] -= i;
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        // reported at the last solved time is not known here; use DC value
        let i = self.wave.value(self.t_last());
        if self.rp > 0.0 {
            let ig = self.g2.v(x) / self.rp;
            out[0] = -i + ig;
            out[1] = i - ig;
        } else {
            // (an ideal source: exactly what it always reported, including the sign of a zero)
            out[0] = -i;
            out[1] = i;
        }
    }
    fn has_breakpoints(&self) -> bool {
        self.wave.has_breakpoints()
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.wave.next_breakpoint(t)
    }
    fn max_step(&self) -> f64 {
        self.wave.max_step()
    }
    fn set_dc(&mut self, v: f64) -> bool {
        self.wave.set_dc(v);
        true
    }
    fn accept(&mut self, a: &crate::engine::AcceptCtx) -> bool {
        self.t = a.t;
        false
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let rp = Self::rp_of(p);
        if (rp > 0.0) != (self.rp > 0.0) {
            return Ok(false);
        }
        self.rp = rp;
        self.cont.replace(&mut self.wave, Wave::from_part(p));
        Ok(true)
    }
    fn keep_phase(&mut self, _old: &Part, new: &Part, t: f64) {
        self.cont.keep(&mut self.wave, new, t);
    }
}

impl ISource {
    fn t_last(&self) -> f64 {
        self.t
    }
}

/// VCVS: v(+,-) = gain * v(c+,c-).
pub struct Vcvs {
    n: [usize; 4],
    gain: f64,
    /// output limits (`vmin`, `vmax`; ±infinity when not given): the output is limit(gain v(c), vmin, vmax)
    lim: Option<(f64, f64)>,
    br: usize,
    h: [usize; 6],
}
/// `(lo, hi)` of a controlled source's output limit keys, or None when it sets neither.
pub fn out_limits(p: &Part, lo_key: &str, hi_key: &str) -> Option<(f64, f64)> {
    if !p.has(lo_key) && !p.has(hi_key) {
        return None;
    }
    let (a, b) = (p.num(lo_key, f64::NEG_INFINITY), p.num(hi_key, f64::INFINITY));
    Some((a.min(b), a.max(b)))
}
impl Vcvs {
    pub fn new(p: &Part) -> Vcvs {
        Vcvs { n: [p.nets[0], p.nets[1], p.nets[2], p.nets[3]], gain: p.num("gain", 1.0), lim: out_limits(p, "vmin", "vmax"), br: 0, h: [0; 6] }
    }
}
impl Device for Vcvs {
    fn setup(&mut self, s: &mut Setup) {
        let [a, b, c, d] = self.n;
        self.br = s.branch("output");
        let br = self.br;
        self.h = [s.entry(a, br), s.entry(b, br), s.entry(br, a), s.entry(br, b), s.entry(br, c), s.entry(br, d)];
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let m = &mut cx.m;
        m[self.h[0]] += 1.0;
        m[self.h[1]] -= 1.0;
        m[self.h[2]] += 1.0;
        m[self.h[3]] -= 1.0;
        if let Some((lo, hi)) = self.lim {
            // saturated: the output sits at the limit and no longer follows the control voltage
            let lin = self.gain * (cx.x[self.n[2]] - cx.x[self.n[3]]);
            if lin > hi || lin < lo {
                cx.rhs[self.br] += if lin > hi { hi } else { lo };
                return;
            }
        }
        cx.m[self.h[4]] -= self.gain;
        cx.m[self.h[5]] += self.gain;
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        out[0] = x[self.br];
        out[1] = -x[self.br];
        out[2] = 0.0;
        out[3] = 0.0;
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.gain = p.num("gain", 1.0);
        self.lim = out_limits(p, "vmin", "vmax");
        Ok(true)
    }
}

/// VCCS: current gm * v(c+,c-) flows from + through the part to - (into +).
pub struct VccsDev {
    n: [usize; 4],
    gm: f64,
    /// output current limits (`imin`, `imax`)
    lim: Option<(f64, f64)>,
    v: crate::device::Vccs,
    _g: G2,
}
impl VccsDev {
    pub fn new(p: &Part) -> VccsDev {
        VccsDev { n: [p.nets[0], p.nets[1], p.nets[2], p.nets[3]], gm: p.num("gm", 1e-3), lim: out_limits(p, "imin", "imax"), v: Default::default(), _g: G2::default() }
    }
}
impl Device for VccsDev {
    fn setup(&mut self, s: &mut Setup) {
        let [a, b, c, d] = self.n;
        self.v = crate::device::Vccs::new(s, a, b, c, d);
        if self.lim.is_some() {
            self._g = G2::new(s, a, b);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        if let Some((lo, hi)) = self.lim {
            let lin = self.gm * (cx.x[self.n[2]] - cx.x[self.n[3]]);
            if lin > hi || lin < lo {
                // saturated: a fixed current from + through the part to -
                self._g.current(cx, if lin > hi { hi } else { lo });
                return;
            }
        }
        self.v.stamp(cx, self.gm);
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let mut i = self.gm * (x[self.n[2]] - x[self.n[3]]);
        if let Some((lo, hi)) = self.lim {
            i = i.clamp(lo, hi);
        }
        out[0] = i;
        out[1] = -i;
        out[2] = 0.0;
        out[3] = 0.0;
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let lim = out_limits(p, "imin", "imax");
        if lim.is_some() != self.lim.is_some() {
            return Ok(false);
        }
        self.lim = lim;
        self.gm = p.num("gm", 1e-3);
        Ok(true)
    }
}

/// Stamps of a 0 V sense branch from s+ (c) to s- (d): KCL rows carry the branch current, the branch row
/// forces V(s+) = V(s-). Returns the matrix handles [c,br  d,br  br,c  br,d].
fn sense_branch(s: &mut Setup, c: usize, d: usize, br: usize) -> [usize; 4] {
    [s.entry(c, br), s.entry(d, br), s.entry(br, c), s.entry(br, d)]
}
fn load_sense(m: &mut crate::par::Stamps, h: &[usize; 4]) {
    m[h[0]] += 1.0;
    m[h[1]] -= 1.0;
    m[h[2]] += 1.0;
    m[h[3]] -= 1.0;
}

/// CCVS (SPICE H): V(+, -) = rt * I(sense), I(sense) = the current into s+ through the 0 V sense branch and out of
/// s- (wire the sense port in series with the branch to measure).
pub struct Ccvs {
    n: [usize; 4],
    rt: f64,
    bs: usize,
    bo: usize,
    hs: [usize; 4],
    h: [usize; 5],
}
impl Ccvs {
    pub fn new(p: &Part) -> Ccvs {
        Ccvs { n: [p.nets[0], p.nets[1], p.nets[2], p.nets[3]], rt: p.num("rt", 1000.0), bs: 0, bo: 0, hs: [0; 4], h: [0; 5] }
    }
}
impl Device for Ccvs {
    fn setup(&mut self, s: &mut Setup) {
        let [a, b, c, d] = self.n;
        self.bs = s.branch("sense");
        self.bo = s.branch("output");
        self.hs = sense_branch(s, c, d, self.bs);
        let bo = self.bo;
        self.h = [s.entry(a, bo), s.entry(b, bo), s.entry(bo, a), s.entry(bo, b), s.entry(bo, self.bs)];
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let m = &mut cx.m;
        load_sense(m, &self.hs);
        m[self.h[0]] += 1.0;
        m[self.h[1]] -= 1.0;
        m[self.h[2]] += 1.0;
        m[self.h[3]] -= 1.0;
        m[self.h[4]] -= self.rt;
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        out[0] = x[self.bo];
        out[1] = -x[self.bo];
        out[2] = x[self.bs];
        out[3] = -x[self.bs];
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("i_sense", x[self.bs]));
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.rt = p.num("rt", 1000.0);
        Ok(true)
    }
}

/// CCCS (SPICE F): gain * I(sense) flows into + through the part and out of - (as a VCCS); I(sense) is the current
/// into s+ through the 0 V sense branch.
pub struct Cccs {
    n: [usize; 4],
    gain: f64,
    bs: usize,
    hs: [usize; 4],
    h: [usize; 2],
}
impl Cccs {
    pub fn new(p: &Part) -> Cccs {
        Cccs { n: [p.nets[0], p.nets[1], p.nets[2], p.nets[3]], gain: p.num("gain", 1.0), bs: 0, hs: [0; 4], h: [0; 2] }
    }
}
impl Device for Cccs {
    fn setup(&mut self, s: &mut Setup) {
        let [a, b, c, d] = self.n;
        self.bs = s.branch("sense");
        self.hs = sense_branch(s, c, d, self.bs);
        self.h = [s.entry(a, self.bs), s.entry(b, self.bs)];
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let m = &mut cx.m;
        load_sense(m, &self.hs);
        m[self.h[0]] += self.gain;
        m[self.h[1]] -= self.gain;
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let is = x[self.bs];
        out[0] = self.gain * is;
        out[1] = -self.gain * is;
        out[2] = is;
        out[3] = -is;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("i_sense", x[self.bs]));
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.gain = p.num("gain", 1.0);
        Ok(true)
    }
}
