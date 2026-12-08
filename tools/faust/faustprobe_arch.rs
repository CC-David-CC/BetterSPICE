// Architecture file of `faustprobe` (tools/faust/faustprobe.rs): it wraps the Rust code the official Faust compiler
// writes (`faust -lang rust -double -a faustprobe_arch.rs`) in a command line program that runs it offline.
//
//   <program> SR N IN.wav|- OUT.npy [NAME=VALUE ...]
//
// It reads IN.wav (32-bit float, one channel per input of the program), sets the controls by label, computes N frames
// at sample rate SR and writes the outputs as a float64 `.npy` file of N rows and one column per output.
#![allow(unused_parens, non_snake_case, non_camel_case_types, dead_code, unused_variables, unused_mut, non_upper_case_globals)]

type F32 = f32;
type F64 = f64;
type FaustFloat = F64;

#[derive(Copy, Clone)]
pub struct ParamIndex(pub i32);

pub const MAX_SOUNDFILE_PARTS: usize = 256;

pub struct Soundfile<T> {
    pub fBuffers: Vec<Vec<T>>,
    pub fLength: Vec<i32>,
    pub fSR: Vec<i32>,
    pub fOffset: Vec<i32>,
    pub fChannels: i32,
}

pub trait FaustDsp {
    type T;
    fn new() -> Self where Self: Sized;
    fn metadata(&self, m: &mut dyn Meta);
    fn get_sample_rate(&self) -> i32;
    fn get_num_inputs(&self) -> i32;
    fn get_num_outputs(&self) -> i32;
    fn class_init(sample_rate: i32) where Self: Sized;
    fn instance_reset_params(&mut self);
    fn instance_clear(&mut self);
    fn instance_constants(&mut self, sample_rate: i32);
    fn instance_init(&mut self, sample_rate: i32);
    fn init(&mut self, sample_rate: i32);
    fn build_user_interface(&self, ui_interface: &mut dyn UI<Self::T>);
    fn build_user_interface_static(ui_interface: &mut dyn UI<Self::T>) where Self: Sized;
    fn get_param(&self, param: ParamIndex) -> Option<Self::T>;
    fn set_param(&mut self, param: ParamIndex, value: Self::T);
    fn compute(&mut self, count: i32, inputs: &[&[Self::T]], outputs: &mut [&mut [Self::T]]);
}

pub trait Meta {
    fn declare(&mut self, key: &str, value: &str);
}

pub trait UI<T> {
    fn open_tab_box(&mut self, label: &str);
    fn open_horizontal_box(&mut self, label: &str);
    fn open_vertical_box(&mut self, label: &str);
    fn close_box(&mut self);
    fn add_button(&mut self, label: &str, param: ParamIndex);
    fn add_check_button(&mut self, label: &str, param: ParamIndex);
    fn add_vertical_slider(&mut self, label: &str, param: ParamIndex, init: T, min: T, max: T, step: T);
    fn add_horizontal_slider(&mut self, label: &str, param: ParamIndex, init: T, min: T, max: T, step: T);
    fn add_num_entry(&mut self, label: &str, param: ParamIndex, init: T, min: T, max: T, step: T);
    fn add_horizontal_bargraph(&mut self, label: &str, param: ParamIndex, min: T, max: T);
    fn add_vertical_bargraph(&mut self, label: &str, param: ParamIndex, min: T, max: T);
    fn add_soundfile(&mut self, label: &str, url: &str, param: ParamIndex) {}
    fn declare(&mut self, param: Option<ParamIndex>, key: &str, value: &str);
}

/// Collects the active controls: the label, the group path and the parameter index of each.
struct Controls {
    path: Vec<String>,
    found: Vec<(String, String, ParamIndex)>,
}

impl Controls {
    fn add(&mut self, label: &str, p: ParamIndex) {
        self.found.push((label.to_string(), self.path.join("/"), p));
    }
}

impl UI<F64> for Controls {
    fn open_tab_box(&mut self, label: &str) { self.path.push(label.to_string()); }
    fn open_horizontal_box(&mut self, label: &str) { self.path.push(label.to_string()); }
    fn open_vertical_box(&mut self, label: &str) { self.path.push(label.to_string()); }
    fn close_box(&mut self) { self.path.pop(); }
    fn add_button(&mut self, label: &str, p: ParamIndex) { self.add(label, p); }
    fn add_check_button(&mut self, label: &str, p: ParamIndex) { self.add(label, p); }
    fn add_vertical_slider(&mut self, label: &str, p: ParamIndex, _i: F64, _a: F64, _b: F64, _s: F64) { self.add(label, p); }
    fn add_horizontal_slider(&mut self, label: &str, p: ParamIndex, _i: F64, _a: F64, _b: F64, _s: F64) { self.add(label, p); }
    fn add_num_entry(&mut self, label: &str, p: ParamIndex, _i: F64, _a: F64, _b: F64, _s: F64) { self.add(label, p); }
    fn add_horizontal_bargraph(&mut self, _l: &str, _p: ParamIndex, _a: F64, _b: F64) {}
    fn add_vertical_bargraph(&mut self, _l: &str, _p: ParamIndex, _a: F64, _b: F64) {}
    fn declare(&mut self, _p: Option<ParamIndex>, _k: &str, _v: &str) {}
}

<<includeIntrinsic>>
<<includeclass>>

fn die(msg: &str) -> ! {
    eprintln!("{msg}");
    std::process::exit(1);
}

/// The samples of a 32-bit float or 16-bit PCM WAV file, one vector per channel.
fn read_wav(path: &str) -> Vec<Vec<f64>> {
    let b = std::fs::read(path).unwrap_or_else(|e| die(&format!("cannot read {path}: {e}")));
    if b.len() < 12 || &b[..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        die(&format!("{path} is not a WAV file"));
    }
    let (mut at, mut fmt, mut nc) = (12, 0u16, 0usize);
    let mut bits = 0u16;
    while at + 8 <= b.len() {
        let len = u32::from_le_bytes(b[at + 4..at + 8].try_into().unwrap()) as usize;
        let body = &b[at + 8..(at + 8 + len).min(b.len())];
        if &b[at..at + 4] == b"fmt " {
            fmt = u16::from_le_bytes([body[0], body[1]]);
            nc = u16::from_le_bytes([body[2], body[3]]) as usize;
            bits = u16::from_le_bytes([body[14], body[15]]);
        } else if &b[at..at + 4] == b"data" {
            let w = (bits / 8) as usize;
            if nc == 0 || w == 0 || !((fmt == 3 && bits == 32) || (fmt == 1 && bits == 16)) {
                die(&format!("{path}: only 32-bit float and 16-bit PCM WAV files are read"));
            }
            let n = body.len() / (w * nc);
            let mut ch = vec![Vec::with_capacity(n); nc];
            for k in 0..n {
                for (c, v) in ch.iter_mut().enumerate() {
                    let s = &body[(k * nc + c) * w..][..w];
                    v.push(if w == 4 { f32::from_le_bytes(s.try_into().unwrap()) as f64 } else { i16::from_le_bytes(s.try_into().unwrap()) as f64 / 32768.0 });
                }
            }
            return ch;
        }
        at += 8 + len + (len & 1);
    }
    die(&format!("{path} has no data chunk"))
}

fn write_npy(path: &str, rows: usize, cols: usize, data: &[f64]) {
    let mut head = format!("{{'descr': '<f8', 'fortran_order': False, 'shape': ({rows}, {cols}), }}");
    while (10 + head.len() + 1) % 64 != 0 {
        head.push(' ');
    }
    head.push('\n');
    let mut b = Vec::with_capacity(10 + head.len() + data.len() * 8);
    b.extend(b"\x93NUMPY\x01\x00");
    b.extend((head.len() as u16).to_le_bytes());
    b.extend(head.as_bytes());
    for v in data {
        b.extend(v.to_le_bytes());
    }
    std::fs::write(path, b).unwrap_or_else(|e| die(&format!("cannot write {path}: {e}")));
}

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    if a.len() < 4 {
        die("usage: <program> SR N IN.wav|- OUT.npy [NAME=VALUE ...]");
    }
    let sr: i32 = a[0].parse().unwrap_or_else(|_| die("SR is not a number"));
    let n: usize = a[1].parse().unwrap_or_else(|_| die("N is not a number"));
    let mut dsp = Box::new(mydsp::new());
    dsp.init(sr);
    let (ni, no) = (dsp.get_num_inputs() as usize, dsp.get_num_outputs() as usize);
    let mut ui = Controls { path: Vec::new(), found: Vec::new() };
    dsp.build_user_interface(&mut ui);
    for s in &a[4..] {
        let (name, val) = s.split_once('=').unwrap_or_else(|| die(&format!("`{s}` is not NAME=VALUE")));
        let val: f64 = val.parse().unwrap_or_else(|_| die(&format!("`{s}`: the value is not a number")));
        let hit: Vec<&(String, String, ParamIndex)> = ui.found.iter().filter(|(l, p, _)| l == name || format!("{p}/{l}") == name || format!("{p}/{l}").ends_with(&format!("/{name}"))).collect();
        match hit.as_slice() {
            [(_, _, p)] => dsp.set_param(*p, val),
            [] => die(&format!("no control `{name}`; the program has: {}", ui.found.iter().map(|c| c.0.as_str()).collect::<Vec<_>>().join(", "))),
            _ => die(&format!("the control `{name}` is ambiguous")),
        }
    }
    let mut input: Vec<Vec<f64>> = if a[2] == "-" { Vec::new() } else { read_wav(&a[2]) };
    if input.len() < ni {
        input.resize(ni, Vec::new());
    }
    for c in input.iter_mut().take(ni) {
        c.resize(n, 0.0);
    }
    let ins: Vec<&[f64]> = input.iter().take(ni).map(|c| &c[..]).collect();
    let mut outs: Vec<Vec<f64>> = vec![vec![0.0; n]; no];
    {
        let mut os: Vec<&mut [f64]> = outs.iter_mut().map(|c| &mut c[..]).collect();
        FaustDsp::compute(&mut *dsp, n as i32, &ins, &mut os);
    }
    let mut flat = Vec::with_capacity(n * no);
    for k in 0..n {
        for c in &outs {
            flat.push(c[k]);
        }
    }
    write_npy(&a[3], n, no, &flat);
}
