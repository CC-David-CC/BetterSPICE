//! `chip` placeholder ICs (DEVICES_EXT B9) and the `csa` current-sense
//! amplifier (B4).
//!
//! chip: the bus variants are built in chip_mem.rs (eeprom, spi_flash, rtc),
//! chip_uart.rs (usb_uart) and chip_reg.rs (i2c_dev, spi_dev). `generic` is a
//! generic IC box: supply pins (VCC, VDD, V3, VBAT, AVDD, DVDD, VIN, V+) draw
//! `idd` to the ground pins (GND, VSS, AGND, DGND, V-); every other pin is a
//! high-impedance input: ESD clamps to the first supply / ground pin, 1 GOhm
//! to ground (so nets driven only by the chip still have a DC path),
//! optional 50 k pull-ups (`pullups`). Its inside can be drawn as a sheet in
//! the editor (Edit subcircuit). `generic` takes its pin names from `pinout`
//! ("name:side name:side ...") or numbers them.
//!
//! csa: out = clamp(gain (V(IN+) - V(IN-) - vos) + V(REF), rails) with a
//! single pole at `bw` (internal node), output stage from VS / GND, bias
//! current ib into IN+ and IN-.

use crate::math::CrMath as _;
use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Cap2, Device, FdBlock, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use std::sync::OnceLock;

pub const CHIP_VARIANTS: &[&str] = &["generic", "eeprom", "spi_flash", "i2c_dev", "spi_dev", "usb_uart", "rtc"];
pub const CSA_VARIANTS: &[&str] = &["uni", "bidir", "hs"];

const P_EEPROM: &[&str] = &["A0", "A1", "A2", "VSS", "SDA", "SCL", "WP", "VCC"];
const P_FLASH: &[&str] = &["nCS", "DO", "nWP", "GND", "DI", "CLK", "nHOLD", "VCC"];
const P_I2C: &[&str] = &["VDD", "GND", "SCL", "SDA", "INT", "ADDR"];
const P_SPI: &[&str] = &["VDD", "GND", "SCK", "MOSI", "MISO", "CS", "INT"];
const P_UART: &[&str] = &["GND", "TXD", "RXD", "V3", "UD+", "UD-", "NC1", "NC2", "CTS", "DSR", "RI", "DCD", "DTR", "RTS", "R232", "VCC"];
const P_RTC: &[&str] = &["32K", "VCC", "INT", "RST", "GND", "VBAT", "SDA", "SCL"];
const P_CSA: &[&str] = &["IN+", "IN-", "OUT", "VS", "GND"];
const P_CSA_B: &[&str] = &["IN+", "IN-", "OUT", "VS", "GND", "REF"];
const P_CSA_HS: &[&str] = &["IN+", "IN-", "OUT", "VS", "GND", "REF1", "REF2"];

/// "1" .. "512" (static, built once).
fn numbered() -> &'static [&'static str] {
    static N: OnceLock<Vec<&'static str>> = OnceLock::new();
    N.get_or_init(|| (1..=512).map(|k| &*Box::leak(k.to_string().into_boxed_str())).collect())
}

fn counts_any() -> &'static [usize] {
    static C: OnceLock<Vec<usize>> = OnceLock::new();
    C.get_or_init(|| (1..=512).collect())
}

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    Some(match (kind, variant) {
        ("chip", Some("eeprom")) => P_EEPROM,
        ("chip", Some("spi_flash")) => P_FLASH,
        ("chip", Some("i2c_dev")) => P_I2C,
        ("chip", Some("spi_dev")) => P_SPI,
        ("chip", Some("usb_uart")) => P_UART,
        ("chip", Some("rtc")) => P_RTC,
        ("chip", _) => numbered(),
        ("csa", Some("bidir")) => P_CSA_B,
        ("csa", Some("hs")) => P_CSA_HS,
        ("csa", _) => P_CSA,
        _ => return None,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    let n = pin_names(kind, variant)?.len();
    Some(if n == 512 { counts_any() } else { &counts_any()[n - 1..n] })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    Some(match kind {
        "chip" => vec![
            ge0("idd"),
            range("baud", 50.0, 12e6),
            ge0("send_at"),
            range("addr", 0.0, 127.0),
            range("size", 1.0, 256.0),
            range("value_reg", 0.0, 255.0),
            range("value_bytes", 1.0, 2.0),
            any("value"),
            any("scale"),
            any("int_above"),
            range("cpol", 0.0, 1.0),
            range("cpha", 0.0, 1.0),
        ],
        "csa" => vec![any("gain"), gt0("bw"), any("vos"), gt0("vcm_max"), ge0("rail"), ge0("ib")],
        _ => return None,
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let allowed = if p.kind == "chip" { CHIP_VARIANTS } else { CSA_VARIANTS };
    if let Some(v) = p.variant.as_deref() {
        if !allowed.contains(&v) {
            out.push(variant_err(p, allowed));
        }
        // register map text (regs, ro, value_reg) of the I2C / SPI devices
        if v == "i2c_dev" || v == "spi_dev" {
            if let Err(d) = super::chip_reg::RegMap::parse(p, if v == "spi_dev" { 128 } else { 256 }) {
                out.push(d);
            }
        }
    }
}

/// Pin names of a chip part: variant table, `pinout`, or numbers.
fn chip_names(p: &Part) -> Vec<String> {
    let v = p.variant.as_deref();
    if matches!(v, None | Some("generic")) {
        if let Some(po) = p.str("pinout") {
            let names: Vec<String> = po.split_whitespace().map(|t| t.rsplit_once(':').map_or(t, |x| x.0).to_string()).collect();
            if names.len() == p.pins.len() {
                return names;
            }
        }
    }
    let t = pin_names("chip", v).unwrap();
    (0..p.pins.len()).map(|k| t.get(k).map_or_else(|| (k + 1).to_string(), |s| s.to_string())).collect()
}

fn base(n: &str) -> String {
    // "VCC_4" -> "VCC", "GND_21" -> "GND"
    let u = n.to_ascii_uppercase();
    match u.rsplit_once('_') {
        Some((b, d)) if d.chars().all(|c| c.is_ascii_digit()) => b.to_string(),
        _ => u,
    }
}

fn is_supply(n: &str) -> bool {
    let u = base(n);
    if matches!(u.as_str(), "VM" | "VMOT" | "VS" | "VCC1" | "VCC2" | "VIN+" | "VDDA" | "VCCA" | "VCCB") {
        return true;
    }
    matches!(u.as_str(), "VCC" | "VDD" | "V3" | "VBAT" | "AVDD" | "DVDD" | "VIN" | "V+" | "VDDIO" | "VCCIO" | "3V3" | "5V") || u.starts_with("VCC") || u.starts_with("VDD")
}

fn is_ground(n: &str) -> bool {
    let u = base(n);
    if matches!(u.as_str(), "VSSA" | "VIN-" | "GND1" | "GND2") {
        return true;
    }
    matches!(u.as_str(), "GND" | "VSS" | "AGND" | "DGND" | "V-" | "PGND" | "EP" | "PAD") || u.starts_with("GND") || u.starts_with("VSS")
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    if p.kind == "csa" {
        let n = p.pins.len();
        return Some(DcInfo { groups: vec![(0..n).collect()], vbranches: vec![], ibranches: vec![], optional: vec![] });
    }
    if p.kind != "chip" {
        return None;
    }
    Some(placeholder_dc(p, &chip_names(p)))
}

/// DC info of a placeholder part with the given pin names.
pub fn placeholder_dc(p: &Part, names: &[String]) -> DcInfo {
    // every pin has its 1 G leak to ground: all pins join ground at DC; nothing is required to be wired
    let n = p.pins.len();
    let mut g: Vec<usize> = (0..n).collect();
    g.push(crate::checks::GND);
    let optional = (0..n).filter(|&k| !is_supply(&names[k]) && !is_ground(&names[k])).collect();
    DcInfo { groups: vec![g], vbranches: vec![], ibranches: vec![], optional }
}

// -------------------------------------------------------------------- chip

pub struct Chip {
    id: String,
    nets: Vec<usize>,
    sup: Vec<(G2, usize, usize)>,
    leak: Vec<(G2, usize)>,
    pulls: Vec<(G2, usize, usize)>,
    clamps: Vec<(Led, Led, usize, usize, usize)>,
    idd: f64,
    gnd_pin: Option<usize>,
    warned: bool,
    diags: Vec<Diag>,
}

impl Chip {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        if p.variant.as_deref().is_some_and(|v| !CHIP_VARIANTS.contains(&v)) {
            return Err(variant_err(p, CHIP_VARIANTS));
        }
        if matches!(p.variant.as_deref(), Some("eeprom" | "spi_flash" | "rtc")) {
            return super::chip_mem::MemChip::build(p, chip_names(p));
        }
        if p.variant.as_deref() == Some("usb_uart") {
            return super::chip_uart::UsbUart::build(p, chip_names(p));
        }
        if matches!(p.variant.as_deref(), Some("i2c_dev" | "spi_dev")) {
            return super::chip_reg::RegChip::build(p, chip_names(p));
        }
        // generic: a documented IC box (supply load, high-impedance pins); its inside can be drawn as a sheet
        Self::build_with(p, chip_names(p))
    }

    /// Placeholder with explicit pin names (other placeholder types).
    pub fn build_with(p: &Part, names: Vec<String>) -> Result<Box<dyn Device>, Diag> {
        let sups: Vec<usize> = (0..names.len()).filter(|&k| is_supply(&names[k])).collect();
        let gnds: Vec<usize> = (0..names.len()).filter(|&k| is_ground(&names[k])).collect();
        let pullups: Vec<String> = p.str("pullups").unwrap_or("").split([' ', ',']).filter(|s| !s.is_empty()).map(|s| s.to_string()).collect();
        let mut c = Chip {
            id: p.id.clone(),
            nets: p.nets.clone(),
            sup: Vec::new(),
            leak: Vec::new(),
            pulls: Vec::new(),
            clamps: Vec::new(),
            idd: p.num("idd", match p.kind.as_str() { "mcu" => 10e-3, "display" => 1.5e-3, _ => 1e-3 }),
            gnd_pin: gnds.first().copied(),
            // chip generic is a documented IC box, not a missing model: no W_NO_MODEL (other placeholder types warn)
            warned: p.kind == "chip",
            diags: Vec::new(),
        };
        let g0 = gnds.first().copied();
        for &s in &sups {
            if let Some(g) = g0 {
                c.sup.push((G2::default(), s, g));
            }
        }
        for k in 0..names.len() {
            if sups.contains(&k) || gnds.contains(&k) {
                continue;
            }
            c.leak.push((G2::default(), k));
            if let (Some(&s), Some(g)) = (sups.first(), g0) {
                c.clamps.push((Led::with_is(p.nets[k], p.nets[s], 1e-14, 1.0), Led::with_is(p.nets[g], p.nets[k], 1e-14, 1.0), k, s, g));
                if pullups.iter().any(|n| *n == names[k]) {
                    c.pulls.push((G2::default(), k, s));
                }
            }
        }
        Ok(Box::new(c))
    }
}

impl Device for Chip {
    fn setup(&mut self, s: &mut Setup) {
        let n = &self.nets;
        for (g, a, b) in self.sup.iter_mut() {
            *g = G2::new(s, n[*a], n[*b]);
        }
        let gnet = self.gnd_pin.map_or(0, |g| n[g]);
        for (g, k) in self.leak.iter_mut() {
            // to the chip ground when it has one, else to net 0
            *g = G2::new(s, n[*k], gnet);
        }
        for (g, a, b) in self.pulls.iter_mut() {
            *g = G2::new(s, n[*a], n[*b]);
        }
        for (u, d, _, _, _) in self.clamps.iter_mut() {
            u.setup(s);
            d.setup(s);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for (g, _, _) in &self.sup {
            let v = g.v(cx.x);
            let th = (v / 0.3).cr_tanh();
            let gg = self.idd * (1.0 - th * th) / 0.3;
            g.conductance(cx, gg);
            g.current(cx, self.idd * th - gg * v);
        }
        for (g, _) in &self.leak {
            g.conductance(cx, 1e-9);
        }
        for (g, _, _) in &self.pulls {
            g.conductance(cx, 1.0 / 50e3);
        }
        for (u, d, _, _, _) in self.clamps.iter_mut() {
            u.load(cx);
            d.load(cx);
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.clamps.iter().all(|(u, d, _, _, _)| u.converged(x) && d.converged(x))
    }
    fn accept(&mut self, a: &crate::engine::AcceptCtx) -> bool {
        if !self.warned {
            self.warned = true;
            self.diags.push(
                Diag::warning(
                    wcodes::W_NO_MODEL,
                    format!("{} has no functional model; it only loads its supply pins.", self.id),
                    format!("Assign a model to {} if its behaviour matters.", self.id),
                )
                .with_parts([self.id.clone()])
                .at_time(a.t),
            );
        }
        false
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        for (g, a, b) in &self.sup {
            let i = self.idd * (g.v(x) / 0.3).cr_tanh();
            out[*a] += i;
            out[*b] -= i;
        }
        for (g, k) in &self.leak {
            let i = g.v(x) * 1e-9;
            out[*k] += i;
            if let Some(gp) = self.gnd_pin {
                out[gp] -= i;
            }
        }
        for (g, a, b) in &self.pulls {
            let i = g.v(x) / 50e3;
            out[*a] += i;
            out[*b] -= i;
        }
        for (u, d, k, s, g) in &self.clamps {
            let (iu, id) = (u.current(x), d.current(x));
            out[*k] += iu - id;
            out[*s] -= iu;
            out[*g] += id;
        }
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        // supply current drawn (sum over the supply pins) and the first supply voltage
        let idd: f64 = self.sup.iter().map(|(g, _, _)| self.idd * (g.v(x) / 0.3).cr_tanh()).sum();
        out.push(("idd", idd));
        out.push(("vdd", self.sup.first().map_or(0.0, |(g, _, _)| g.v(x))));
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
}

// --------------------------------------------------------------------- csa

#[derive(Clone, Copy, Debug)]
struct CsaP {
    gain: f64,
    vos: f64,
    rail: f64,
    refs: u8,
}

/// Nodes: Y, IN+, IN-, VS, GND, REF1, REF2; "current" into Y = y - target.
fn csa_target(p: &CsaP, v: &[f64], i: &mut [f64]) {
    let (y, ip, im, vs, vg) = (v[0], v[1], v[2], v[3], v[4]);
    let vref = match p.refs {
        0 => vg,
        1 => v[5],
        _ => 0.5 * (v[5] + v[6]),
    };
    let raw = p.gain * (ip - im - p.vos) + vref;
    // the output rounds into its swing limit over half the rail headroom (at most 20 mV): an INA240 with a 1 mV
    // swing to GND stays linear down to a few mV instead of reading ~10 mV at zero current
    let t = crate::num::sclamp(raw, vg + p.rail, vs - p.rail, (0.5 * p.rail).clamp(1e-4, 0.02));
    for x in i.iter_mut() {
        *x = 0.0;
    }
    i[0] = y - t;
}

/// Output stage: nodes OUT, VS, GND, Y; out follows Y through 10 ohm; source from VS, sink to GND.
fn csa_out(v: &[f64], i: &mut [f64]) {
    let io = (v[0] - v[3]) / 10.0;
    let w = 1e-6;
    // sourced current enters through VS, sunk current leaves through GND (exact KCL)
    i[0] = io;
    i[1] = crate::num::smax(-io, 0.0, w);
    i[2] = -crate::num::smax(io, 0.0, w);
    i[3] = 0.0;
}

pub struct Csa {
    nets: Vec<usize>,
    y: usize,
    p: CsaP,
    tgt: FdBlock,
    outb: FdBlock,
    cy: Cap2,
    tau: f64,
    bias: [G2; 2],
    ib: f64,
    sup: G2,
    /// common-mode rating (W_RATING once the inputs pass it), part id, pending warnings
    vcm_max: f64,
    id: String,
    diags: Vec<Diag>,
}

impl Csa {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let v = p.variant.as_deref().unwrap_or("uni");
        if !CSA_VARIANTS.contains(&v) {
            return Err(variant_err(p, CSA_VARIANTS));
        }
        Ok(Box::new(Csa {
            nets: p.nets.clone(),
            y: 0,
            p: CsaP { gain: p.num("gain", 50.0), vos: p.num("vos", 100e-6), rail: p.num("rail", 0.03), refs: match v { "bidir" => 1, "hs" => 2, _ => 0 } },
            tgt: FdBlock::default(),
            outb: FdBlock::default(),
            cy: Cap2::default(),
            tau: 1.0 / (2.0 * std::f64::consts::PI * p.num("bw", 350e3)),
            bias: [G2::default(); 2],
            ib: p.num("ib", 75e-6),
            sup: G2::default(),
            vcm_max: p.num("vcm_max", 26.0),
            id: p.id.clone(),
            diags: Vec::new(),
        }))
    }
}

impl Device for Csa {
    fn setup(&mut self, s: &mut Setup) {
        self.y = s.internal("filtered output");
        let n = &self.nets;
        let r1 = if n.len() > 5 { n[5] } else { 0 };
        let r2 = if n.len() > 6 { n[6] } else { 0 };
        self.tgt = FdBlock::new(s, &[self.y, n[0], n[1], n[3], n[4], r1, r2]);
        self.outb = FdBlock::new(s, &[n[2], n[3], n[4], self.y]);
        self.cy = Cap2::new(s, self.y, 0);
        self.bias = [G2::new(s, n[0], n[4]), G2::new(s, n[1], n[4])];
        self.sup = G2::new(s, n[3], n[4]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let p = self.p;
        self.tgt.load(cx, |v, i| csa_target(&p, v, i));
        self.cy.load(cx, self.tau);
        self.outb.load(cx, csa_out);
        // bias currents into IN+ / IN- (to GND), quiescent 0.1 mA; the bias collapses
        // smoothly near GND (tanh over 0.3 V), so a floating sense node (both phases of a
        // bridge off at the op) settles at GND instead of being pushed to kilovolts
        for b in &self.bias {
            let v = b.v(cx.x);
            let th = (v / 0.3).cr_tanh();
            let g = self.ib * (1.0 - th * th) / 0.3;
            b.conductance(cx, g);
            b.current(cx, self.ib * th - g * v);
        }
        let v = self.sup.v(cx.x);
        let th = (v / 0.3).cr_tanh();
        let g = 1e-4 * (1.0 - th * th) / 0.3;
        self.sup.conductance(cx, g);
        self.sup.current(cx, 1e-4 * th - g * v);
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let n = &self.nets;
        let mut i = [0.0; 4];
        csa_out(&[x[n[2]], x[n[3]], x[n[4]], x[self.y]], &mut i);
        out[2] += i[0];
        out[3] += i[1];
        out[4] += i[2];
        let ib0 = self.ib * (self.bias[0].v(x) / 0.3).cr_tanh();
        let ib1 = self.ib * (self.bias[1].v(x) / 0.3).cr_tanh();
        out[0] += ib0;
        out[1] += ib1;
        out[4] -= ib0 + ib1;
        let is = 1e-4 * (self.sup.v(x) / 0.3).cr_tanh();
        out[3] += is;
        out[4] -= is;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("out", x[self.y]));
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        // pins IN+, IN-, OUT, VS, GND, ...: the shunt's common mode against GND
        let n = &self.nets;
        let vcm = a.x[n[0]].max(a.x[n[1]]) - a.x[n[4]];
        if vcm > self.vcm_max {
            self.diags.push(rating(&self.id, "input common-mode voltage", vcm, "V", "vcm_max", self.vcm_max, a.t));
            self.vcm_max = f64::INFINITY;
        }
        false
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
}
