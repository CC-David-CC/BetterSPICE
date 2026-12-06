//! The MCU language on the `mcu` part (docs/MCU_PERIPHERALS.md): interpreter timing, pins
//! with real electrical behaviour, and every peripheral talking to real models.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

/// mcu parameters with a program.
fn prog(code: &str) -> &'static str {
    leak(serde_json::json!({ "code": code }).to_string())
}

fn live(parts: &[(&str, &str, &[&str], &str)], variants: &[(&str, &str)], dt: f64) -> Live {
    let mut l = Live::new(&net_var(parts, variants)).unwrap_or_else(|d| panic!("{d:#?}"));
    l.set_dt(dt);
    l
}

fn node(l: &Live, n: &str) -> f64 {
    let f = l.frame();
    f.node_v[f.net_names.iter().position(|x| x == n).unwrap_or_else(|| panic!("no net {n}"))]
}

fn ro(l: &Live, part: &str, name: &str) -> f64 {
    let k = l.circuit().part_index(part).unwrap();
    let f = l.frame();
    let j = f.extra_names[k].iter().position(|x| x == name).unwrap_or_else(|| panic!("{part} has no readout {name}: {:?}", f.extra_names[k]));
    f.extra[k][j]
}

fn logs(l: &mut Live, part: &str) -> Vec<String> {
    l.take_logs().into_iter().filter(|x| x.1 == part).map(|x| x.2).collect()
}

/// Run and collect every diag (advance in slices so nothing is missed).
fn run(l: &mut Live, t: f64) -> Vec<Diag> {
    let mut d = Vec::new();
    let n = 20;
    for _ in 0..n {
        d.extend(l.advance(t / n as f64, 1e9).diags);
    }
    d
}

/// Times where a waveform crosses `th` upwards.
fn rises(w: &Waves, name: &str, th: f64) -> Vec<f64> {
    let s = &w.get(name).unwrap_or_else(|| panic!("no {name}")).values;
    (1..s.len()).filter(|&k| s[k - 1] < th && s[k] >= th).map(|k| w.t[k]).collect()
}

// ------------------------------------------------------------- language and timing

#[test]
fn blink_toggles_on_exact_wait_times() {
    let code = "pin LED out\nloop\n  LED toggle\n  wait 5ms\nend\n";
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "led"], prog(code)), ("R1", "res", &["led", "0"], r#"{"r":1000}"#)]);
    let w = analysis::tran(&c, 26e-3, 1e-4).unwrap();
    let r = rises(&w, "V(led)", 1.6);
    assert_eq!(r.len(), 3, "{r:?}");
    for (k, t) in r.iter().enumerate() {
        assert!((t - 10e-3 * k as f64).abs() < 2e-6, "rise {k} at {t}");
    }
    // high level: 3.3 V behind rout 25 ohm into 1 k
    let v = wave_at(&w, "V(led)", 2.5e-3);
    assert!(close(v, 3.3 * 1000.0 / 1025.0, 1e-3), "{v}");
    assert!(wave_at(&w, "V(led)", 7.5e-3) < 0.01);
}

#[test]
fn every_when_variables_and_print() {
    let code = "pin BTN in pullup\nn = 0\npresses = 0\nevery 1ms\n  n = n + 1\nend\nwhen BTN falls\n  presses = presses + 1\n  print \"press\" presses \"at tick\" n\nend\nloop\n  wait 10ms\n  print \"ticks\" n\nend\n";
    // BTN pulled low through 1 k at 3.5 ms and 7.5 ms
    let pts = r#"{"points":[[0,5],[3.5e-3,5],[3.50001e-3,0],[4e-3,0],[4.00001e-3,5],[7.5e-3,5],[7.50001e-3,0],[8e-3,0],[8.00001e-3,5]]}"#;
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("VB", "vpwl", &["b0", "0"], pts), ("RB", "res", &["b0", "btn"], r#"{"r":100}"#), ("U1", "mcu", &["v", "0", "btn"], prog(code))], &[], 1e-5);
    let d = run(&mut l, 10.5e-3);
    assert!(d.is_empty(), "{d:?}");
    let lg = logs(&mut l, "U1");
    assert_eq!(lg, ["press 1 at tick 3", "press 2 at tick 7", "ticks 10"], "{lg:?}");
}

#[test]
fn loop_without_wait_lasts_one_tick_and_while_does_not_hang() {
    let code = "pin A in pullup\nn = 0\nloop\n  n = n + 1\n  while A is low\n  end\n  if n == 5\n    print \"five at\" time\n  end\nend\n";
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "a"], prog(code))], &[], 1e-4);
    let d = run(&mut l, 6e-3);
    assert!(d.is_empty(), "{d:?}");
    let lg = logs(&mut l, "U1");
    assert_eq!(lg.len(), 1, "{lg:?}");
    assert!(lg[0].starts_with("five at 0.004"), "{lg:?}");
}

#[test]
fn compile_errors_name_the_line() {
    let code = "pin FAN pwm 25kHz\nloop\n  FAN on\n  wait 1ms\nend\n";
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "fan"], prog(code))]);
    let e = match Live::new(&c) {
        Err(e) => e,
        Ok(_) => panic!("compiled"),
    };
    let d = e.iter().find(|d| d.code == "E_SCRIPT").unwrap_or_else(|| panic!("{e:?}"));
    assert!(d.message.contains("U1 line 3 col 3") && d.message.contains("FAN = 0.5"), "{}", d.message);
}

// ------------------------------------------------------------- pins

#[test]
fn floating_input_warns_and_pullup_fixes_it() {
    let code = |pull: &str| format!("pin BTN in {pull}\npin LED out\nloop\n  LED = BTN\n  wait 1ms\nend\n");
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "btn", "led"], prog(&code("")))], &[], 1e-4);
    let d = run(&mut l, 5e-3);
    assert!(d.iter().any(|d| d.code == "W_MCU_PIN" && d.message.contains("BTN floats")), "{d:?}");
    assert!((node(&l, "btn") - 1.65).abs() < 0.05, "{}", node(&l, "btn"));
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "btn", "led"], prog(&code("pullup")))], &[], 1e-4);
    let d = run(&mut l, 5e-3);
    assert!(d.is_empty(), "{d:?}");
    assert!(node(&l, "btn") > 3.29 && node(&l, "led") > 3.2);
}

#[test]
fn shorted_output_warns() {
    let code = "pin LED out high\nloop\n  wait 1ms\nend\n";
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "led"], prog(code)), ("D1", "led", &["led", "0"], "{}")], &[], 1e-4);
    let d = run(&mut l, 3e-3);
    assert!(d.iter().any(|d| d.code == "W_MCU_PIN" && d.message.contains("LED sources")), "{d:?}");
}

#[test]
fn adc_to_pwm_and_dac() {
    let code = "pin POT analog bits 10\npin FAN pwm 20kHz\npin OUT dac\nloop\n  FAN = POT / 3.3V\n  OUT = POT / 2\n  print POT.counts\n  wait 1ms\nend\n";
    let c = net(&[
        ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
        ("VP", "vdc", &["pot", "0"], r#"{"v":0.825}"#),
        ("U1", "mcu", &["v", "0", "pot", "fan", "out"], prog(code)),
        ("RF", "res", &["fan", "0"], r#"{"r":10000}"#),
        ("RO", "res", &["out", "0"], r#"{"r":1e6}"#),
    ]);
    let w = analysis::tran(&c, 5e-3, 2e-6).unwrap();
    // duty 0.25 at 20 kHz from the second period after the first write
    let fan = &w.get("V(fan)").unwrap().values;
    let (t0, t1) = (3e-3, 4e-3);
    let mut hi = 0.0;
    for k in 1..w.t.len() {
        if w.t[k] > t0 && w.t[k] <= t1 && fan[k - 1] > 1.6 {
            hi += w.t[k] - w.t[k - 1];
        }
    }
    assert!((hi / (t1 - t0) - 0.25).abs() < 0.01, "duty {}", hi / (t1 - t0));
    let r = rises(&w, "V(fan)", 1.6);
    let per = r[r.len() - 1] - r[r.len() - 2];
    assert!((per - 50e-6).abs() < 1e-8, "{per}");
    // DAC: 0.4125 V (12 bits of 3.3 V) into 1 Mohm behind 100 ohm
    let vo = wave_at(&w, "V(out)", 4.5e-3);
    assert!((vo - 0.4125).abs() < 1e-3, "{vo}");
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-5);
    l.advance(1.5e-3, 1e9);
    let lg = logs(&mut l, "U1");
    assert_eq!(lg[0], "256", "{lg:?}");
}

// ------------------------------------------------------------- UART

#[test]
fn two_mcus_talk_over_uart() {
    let a = "bus U uart TX RX 115200\nwait 1ms\nsend U \"hi\" 65\n";
    let b = "bus U uart TX RX 115200\nwhen U gets\n  print \"got\" U.byte\nend\n";
    let parts: Vec<(&str, &str, &[&str], &str)> = vec![
        ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
        ("UA", "mcu", &["v", "0", "ab", "ba"], prog(a)),
        ("UB", "mcu", &["v", "0", "ba", "ab"], prog(b)),
    ];
    let mut l = live(&parts, &[], 1e-6);
    let d = run(&mut l, 1.5e-3);
    assert!(d.is_empty(), "{d:?}");
    assert_eq!(logs(&mut l, "UB"), ["got 104", "got 105", "got 65"]);
    // bit timing on the wire: start bit low for 1/115200 s from 1 ms
    let w = analysis::tran(&net(&parts), 1.2e-3, 1e-6).unwrap();
    let tb = 1.0 / 115200.0;
    assert!(wave_at(&w, "V(ab)", 1e-3 - 1e-6) > 3.2);
    assert!(wave_at(&w, "V(ab)", 1e-3 + 0.5 * tb) < 0.1);
    // 'h' = 0x68 = 0b01101000, LSB first: bits 0..2 low, bit 3 high
    assert!(wave_at(&w, "V(ab)", 1e-3 + 4.5 * tb) > 3.2);
}

#[test]
fn uart_baud_mismatch_is_a_framing_error() {
    let a = "bus U uart TX RX 9600\nwait 1ms\nsend U 0\n";
    let b = "bus U uart TX RX 19200\nwhen U gets\n  print U.byte\nend\n";
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("UA", "mcu", &["v", "0", "ab", "ba"], prog(a)), ("UB", "mcu", &["v", "0", "ba", "ab"], prog(b))], &[], 1e-6);
    let d = run(&mut l, 3e-3);
    assert!(d.iter().any(|d| d.code == "W_MCU_BUS" && d.message.contains("framing error")), "{d:?}");
}

// ------------------------------------------------------------- I2C

fn digipot_i2c(pullups: bool, addr: u8) -> (Live, Vec<Diag>) {
    let code = format!("bus POT i2c SDA SCL 100kHz\nwait 100us\nsend POT 0x{addr:02X} 32\nprint \"ack\" POT.ack\n");
    let mut parts: Vec<(&str, &str, &[&str], &str)> = vec![
        ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
        ("U1", "mcu", &["v", "0", "sda", "scl"], prog(&code)),
        ("U2", "digipot", &["v", "0", "scl", "sda", "w", "0"], "{}"),
        ("I1", "idc", &["w", "0"], r#"{"i":1e-4}"#),
    ];
    if pullups {
        parts.push(("RP1", "res", &["sda", "v"], r#"{"r":4700}"#));
        parts.push(("RP2", "res", &["scl", "v"], r#"{"r":4700}"#));
    }
    let mut l = live(&parts, &[("U2", "i2c")], 1e-6);
    let d = run(&mut l, 0.5e-3);
    (l, d)
}

#[test]
fn i2c_writes_the_digipot_with_pullups() {
    let (mut l, d) = digipot_i2c(true, 0x2F);
    assert!(d.is_empty(), "{d:?}");
    assert_eq!(ro(&l, "U2", "code"), 32.0);
    assert_eq!(logs(&mut l, "U1"), ["ack 1"]);
}

#[test]
fn i2c_without_pullups_fails_and_says_why() {
    let (mut l, d) = digipot_i2c(false, 0x2F);
    assert!(d.iter().any(|d| d.code == "W_MCU_BUS" && d.message.contains("no pull-up")), "{d:?}");
    assert_ne!(ro(&l, "U2", "code"), 32.0);
    assert_eq!(logs(&mut l, "U1"), ["ack 0"]);
}

#[test]
fn i2c_wrong_address_is_a_nack() {
    let (mut l, d) = digipot_i2c(true, 0x2C);
    assert!(d.iter().any(|d| d.code == "W_MCU_BUS" && d.message.contains("NACK")), "{d:?}");
    assert_eq!(logs(&mut l, "U1"), ["ack 0"]);
}

#[test]
fn i2c_oled_shows_font_text() {
    let code = "bus OLED i2c SDA SCL 400kHz\nsend OLED 0x3C 0x00 0x8D 0x14 0x20 0x00 0xAF\nsend OLED 0x3C 0x40 font \"HI\"\nprint OLED.ack\n";
    let mut l = live(
        &[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("U1", "mcu", &["v", "0", "sda", "scl"], prog(code)),
            ("U2", "display", &["0", "v", "scl", "sda"], "{}"),
            ("RP1", "res", &["sda", "v"], r#"{"r":2200}"#),
            ("RP2", "res", &["scl", "v"], r#"{"r":2200}"#),
        ],
        &[("U2", "oled_i2c")],
        1e-6,
    );
    let d = run(&mut l, 1e-3);
    assert!(d.is_empty(), "{d:?}");
    assert_eq!(logs(&mut l, "U1"), ["1"]);
    assert_eq!(ro(&l, "U2", "on"), 1.0);
    assert_eq!(ro(&l, "U2", "bytes"), 12.0);
    // H: 7+1+1+1+7 lit pixels, I: 2+7+2 -> 28 of 8192
    assert!(close(ro(&l, "U2", "lit"), 28.0 / 8192.0, 1e-9), "{}", ro(&l, "U2", "lit"));
}

// ------------------------------------------------------------- SPI

#[test]
fn spi_writes_the_digipot_and_cs_floats_in_reset() {
    let code = "bus D spi SCK MOSI MISO CS 1MHz\nwait 50us\nsend D 0x00 100\n";
    let parts = |pull: bool| {
        let mut v: Vec<(&str, &str, &[&str], &str)> = vec![
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("U1", "mcu", &["v", "0", "sck", "mosi", "miso", "cs"], prog(code)),
            ("U2", "digipot", &["cs", "sck", "mosi", "0", "v", "w", "0", "v"], "{}"),
        ];
        if pull {
            v.push(("RCS", "res", &["cs", "v"], r#"{"r":10000}"#));
        }
        v
    };
    let mut l = live(&parts(false), &[("U2", "spi")], 1e-6);
    let d0 = l.advance(0.0, 1e9).diags;
    let d = run(&mut l, 0.2e-3);
    let all: Vec<&Diag> = d0.iter().chain(d.iter()).collect();
    assert!(all.iter().any(|d| d.code == "W_MCU_BUS" && d.message.contains("chip select CS floats")), "{all:?}");
    assert_eq!(ro(&l, "U2", "code"), 100.0);
    let mut l = live(&parts(true), &[("U2", "spi")], 1e-6);
    let d0 = l.advance(0.0, 1e9).diags;
    let d = run(&mut l, 0.2e-3);
    assert!(d0.is_empty() && d.is_empty(), "{d0:?} {d:?}");
    assert_eq!(ro(&l, "U2", "code"), 100.0);
}

// ------------------------------------------------------------- CAN

#[test]
fn can_frame_between_two_mcus() {
    let a = "bus CAN can TX RX 500k\nwait 100us\nsend CAN 0x123 1 2 0xAB\nprint \"ack\" CAN.ack\n";
    let b = "bus CAN can TX RX 500k\nwhen CAN gets\n  print \"id\" CAN.id \"len\" CAN.len CAN.byte(0) CAN.byte(1) CAN.byte(2)\nend\n";
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("UA", "mcu", &["v", "0", "ab", "ba"], prog(a)), ("UB", "mcu", &["v", "0", "ba", "ab"], prog(b))], &[], 1e-6);
    let d = run(&mut l, 0.5e-3);
    assert!(d.is_empty(), "{d:?}");
    let lg = l.take_logs();
    let of = |p: &str| lg.iter().filter(|x| x.1 == p).map(|x| x.2.clone()).collect::<Vec<_>>();
    assert_eq!(of("UB"), ["id 291 len 3 1 2 171"]);
    assert_eq!(of("UA"), ["ack 1"]);
}

#[test]
fn can_through_transceivers() {
    let a = "bus CAN can TX RX 500k\nwait 100us\nsend CAN 0x100 0 0\nprint \"ack\" CAN.ack\n";
    let b = "bus CAN can TX RX 500k\nwhen CAN gets\n  print CAN.id CAN.byte\nend\n";
    let mut l = live(
        &[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("UA", "mcu", &["v", "0", "txa", "rxa"], prog(a)),
            ("UB", "mcu", &["v", "0", "txb", "rxb"], prog(b)),
            ("XA", "can", &["txa", "0", "v", "rxa", "", "canl", "canh", "0"], "{}"),
            ("XB", "can", &["txb", "0", "v", "rxb", "", "canl", "canh", "0"], "{}"),
            ("RT1", "res", &["canh", "canl"], r#"{"r":120}"#),
            ("RT2", "res", &["canh", "canl"], r#"{"r":120}"#),
        ],
        &[("XA", "3v3"), ("XB", "3v3")],
        1e-6,
    );
    let d = run(&mut l, 1e-3);
    assert!(d.iter().all(|d| d.code != "W_MCU_BUS"), "{d:?}");
    let lg = l.take_logs();
    let of = |p: &str| lg.iter().filter(|x| x.1 == p).map(|x| x.2.clone()).collect::<Vec<_>>();
    assert_eq!(of("UB"), ["256 0"]);
    assert_eq!(of("UA"), ["ack 1"]);
}

#[test]
fn old_rhai_program_on_mcu_still_uses_ctrl() {
    let code = "fn step(s, t, ain) { dout(0, t > 1e-3); }";
    let p = serde_json::json!({ "code": code, "pinout": "VDD:l GND:l PA0:r", "pinmap": { "PA0": "out0" } }).to_string();
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "o"], leak(p)), ("R1", "res", &["o", "0"], r#"{"r":10000}"#)], &[("U1", "generic")], 1e-5);
    run(&mut l, 2e-3);
    assert!(node(&l, "o") > 3.2);
}

/// Every template of the code tab (ui/src/panels/inspector/mculang.ts) compiles and runs.
#[test]
fn code_tab_templates_compile() {
    let src = std::fs::read_to_string(format!("{}/../../ui/src/panels/inspector/mculang.ts", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let mut n = 0;
    for chunk in src.split("code: `").skip(1) {
        let code: String = chunk.split('`').next().unwrap().lines().filter(|l| !l.contains("${")).collect::<Vec<_>>().join("\n");
        let pins = bs_engine::devices::ext::mcu_lang::pin_names(&code);
        let mut nets: Vec<&'static str> = vec!["v", "0"];
        for k in 2..pins.len() {
            nets.push(leak(format!("n{k}")));
        }
        let nets: &'static [&'static str] = Box::leak(nets.into_boxed_slice());
        let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", nets, prog(&code))], &[], 1e-5);
        let d = run(&mut l, 2e-3);
        assert!(d.iter().all(|d| d.code != "E_SCRIPT"), "{code}\n{d:?}");
        n += 1;
    }
    assert_eq!(n, 14);
}

/// The MCU-language examples (examples/_src/46-mcu.mjs) run without warnings and do what they say.
#[test]
fn mcu_examples_run() {
    let open = |f: &str| {
        let txt = std::fs::read_to_string(format!("{}/../../examples/digital-control/{f}.bsc", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let mut l = Live::new(&load(&txt).unwrap_or_else(|d| panic!("{f}: {d:#?}"))).unwrap_or_else(|d| panic!("{f}: {d:#?}"));
        l.set_steps_per_ms(1e9);
        l
    };
    let quiet = |f: &str, d: &[Diag]| assert!(d.iter().all(|d| !d.code.starts_with("W_MCU") && d.code != "E_SCRIPT"), "{f}: {d:?}");
    let mut l = open("mcu-blink");
    let d = run(&mut l, 0.25);
    quiet("blink", &d);
    assert!(ro(&l, "U1", "run") == 1.0 && node(&l, "A") > 1.5, "LED on for the first 0.5 s: {}", node(&l, "A"));
    let mut l = open("mcu-button-led");
    let d = run(&mut l, 0.05);
    quiet("button", &d);
    assert!(node(&l, "BTN") > 3.2 && node(&l, "LED") < 0.1);
    let mut l = open("mcu-pot-pwm-fan");
    let d = run(&mut l, 0.03);
    quiet("pot", &d);
    assert!((ro(&l, "U1", "FAN_duty") - 0.5).abs() < 0.01, "{}", ro(&l, "U1", "FAN_duty"));
    let mut l = open("mcu-uart-two-mcus");
    let d = run(&mut l, 0.05);
    quiet("uart", &d);
    assert_eq!(logs(&mut l, "U2"), ["got 127"]);
    let mut l = open("mcu-i2c-oled");
    let d = run(&mut l, 2e-3);
    quiet("oled", &d);
    assert_eq!(logs(&mut l, "U1"), ["text written"]);
    assert!(ro(&l, "U2", "on") == 1.0 && ro(&l, "U2", "lit") > 0.005);
    let mut l = open("mcu-can-two-nodes");
    let d = run(&mut l, 0.012);
    quiet("can", &d);
    assert_eq!(logs(&mut l, "U2"), ["frame 0 button 0"]);
    let mut l = open("mcu-i2c-rtc-clock");
    let d = run(&mut l, 2.05);
    quiet("rtc", &d);
    assert_eq!(logs(&mut l, "U1"), ["time 12 h 30 min 0 s", "time 12 h 30 min 1 s"]);
}

// ------------------------------------------------------------- memories and RTC on the chip part

fn i2c_chip(variant: &str, code: &str, t: f64) -> (Live, Vec<Diag>) {
    let pins: &[&str] = if variant == "eeprom" { &["0", "0", "0", "0", "sda", "scl", "0", "v"] } else { &["", "v", "", "", "0", "", "sda", "scl"] };
    let mut l = live(
        &[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("U1", "mcu", &["v", "0", "sda", "scl"], prog(code)),
            ("U2", "chip", pins, "{}"),
            ("RP1", "res", &["sda", "v"], r#"{"r":4700}"#),
            ("RP2", "res", &["scl", "v"], r#"{"r":4700}"#),
        ],
        &[("U2", variant)],
        1e-5,
    );
    let d = run(&mut l, t);
    (l, d)
}

#[test]
fn eeprom_page_write_ack_polling_and_read_back() {
    let code = "bus E i2c SDA SCL 400kHz\nsend E 0x50 0x10 11 22 33\nsend E 0x50 0x10\nprint \"busy ack\" E.ack\nwait 6ms\nsend E 0x50 0x10\nread E 0x50 3 into x\nprint E.byte(0) E.byte(1) E.byte(2) x\n";
    let (mut l, d) = i2c_chip("eeprom", code, 10e-3);
    assert!(d.iter().all(|d| d.code != "W_NO_MODEL" && d.code != "E_SCRIPT"), "{d:?}");
    assert_eq!(logs(&mut l, "U1"), ["busy ack 0", "11 22 33 726561"]);
}

#[test]
fn rtc_counts_seconds_after_it_is_started() {
    let code = "bus R i2c SDA SCL 100kHz\nsend R 0x68 0 0x55 0x59 0x23\nwait 2s\nsend R 0x68 0\nread R 0x68 3 into t\nprint R.byte(0) R.byte(1) R.byte(2)\n";
    let (mut l, d) = i2c_chip("rtc", code, 2.1);
    assert!(d.iter().all(|d| d.code != "W_NO_MODEL"), "{d:?}");
    // 23:59:55 + 2 s = 23:59:57 (BCD 0x57 0x59 0x23)
    assert_eq!(logs(&mut l, "U1"), ["87 89 35"]);
    assert_eq!(ro(&l, "U2", "seconds"), 57.0);
}

#[test]
fn spi_flash_id_program_and_read() {
    let code = "bus F spi SCK MOSI MISO CS 1MHz\nsend F 0x9F 0 0 0\nprint \"id\" F.byte(1) F.byte(2) F.byte(3)\nsend F 0x06\nsend F 0x02 0 1 0 0xA5 0x3C\nsend F 0x05 0\nprint \"busy\" F.byte(1) & 1\nwait 1ms\nsend F 0x03 0 1 0 0 0\nprint F.byte(4) F.byte(5)\n";
    let mut l = live(
        &[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("U1", "mcu", &["v", "0", "sck", "mosi", "miso", "cs"], prog(code)),
            ("U2", "chip", &["cs", "miso", "v", "0", "mosi", "sck", "v", "v"], "{}"),
            ("RC", "res", &["cs", "v"], r#"{"r":10000}"#),
        ],
        &[("U2", "spi_flash")],
        1e-6,
    );
    let d = run(&mut l, 2e-3);
    assert!(d.iter().all(|d| d.code != "W_NO_MODEL" && !d.code.starts_with("W_MCU")), "{d:?}");
    assert_eq!(logs(&mut l, "U1"), ["id 239 64 21", "busy 1", "165 60"]);
}

// ------------------------------------------------------------- generic I2C / SPI register devices (chip_reg.rs)

/// An MCU, an `i2c_dev` (VDD GND SCL SDA INT ADDR, ADDR on `addr_net`) with pull-ups on SDA, SCL and INT.
fn i2c_dev(code: &str, params: &str, addr_net: &str, t: f64) -> (Live, Vec<Diag>) {
    let mut l = live(
        &[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("U1", "mcu", &["v", "0", "sda", "scl"], prog(code)),
            ("U2", "chip", leak_pins(&["v", "0", "scl", "sda", "int", addr_net]), leak(params.to_string())),
            ("RP1", "res", &["sda", "v"], r#"{"r":4700}"#),
            ("RP2", "res", &["scl", "v"], r#"{"r":4700}"#),
            ("RP3", "res", &["int", "v"], r#"{"r":10000}"#),
        ],
        &[("U2", "i2c_dev")],
        1e-5,
    );
    let d = run(&mut l, t);
    (l, d)
}

fn leak_pins(p: &[&str]) -> &'static [&'static str] {
    Box::leak(p.iter().map(|s| leak(s.to_string())).collect::<Vec<_>>().into_boxed_slice())
}

#[test]
fn i2c_dev_register_map_read_write_ro_value_and_nack() {
    // TMP102-like map: 0x00 / 0x01 initial values, 0x05 read-only, the dragged reading (25 x 16 = 0x0190) at 0x02..0x03
    let params = r#"{"addr":72,"regs":"0x00=0x12 0x01=0x34 0x05=0xAB","ro":"0x05","value":25,"scale":16,"value_reg":2,"int_above":20}"#;
    let code = "bus I i2c SDA SCL 400kHz\nsend I 0x48 0x00\nread I 0x48 4 into x\nprint I.byte(0) I.byte(1) I.byte(2) I.byte(3)\nsend I 0x48 0x01 0x77\nsend I 0x48 0x05 0x00\nsend I 0x48 0x01\nread I 0x48 1 into y\nprint \"w\" I.byte(0)\nsend I 0x48 0x05\nread I 0x48 1 into z\nprint \"ro\" I.byte(0)\nsend I 0x49 0x00\nprint \"other\" I.ack\nsend I 0x48 0x00\nprint \"mine\" I.ack\n";
    let (mut l, d) = i2c_dev(code, params, "0", 3e-3);
    assert!(d.iter().all(|d| d.code != "W_NO_MODEL" && d.code != "E_SCRIPT"), "{d:?}");
    assert_eq!(logs(&mut l, "U1"), ["18 52 1 144", "w 119", "ro 171", "other 0", "mine 1"]);
    // the register contents are live values; INT (open drain) is low: value 25 >= int_above 20
    assert_eq!(ro(&l, "U2", "reg_01"), 119.0);
    assert_eq!(ro(&l, "U2", "reg_02"), 1.0);
    assert_eq!(ro(&l, "U2", "reg_03"), 144.0);
    assert_eq!(ro(&l, "U2", "reg_05"), 171.0);
    assert!(node(&l, "int") < 0.3, "{}", node(&l, "int"));
    // dragging the reading while running: 10 x 16 = 0x00A0 in place, below int_above, so INT is released
    l.set_param("U2", "value", 10.0).unwrap();
    run(&mut l, 1e-4);
    assert_eq!((ro(&l, "U2", "reg_02"), ro(&l, "U2", "reg_03")), (0.0, 160.0));
    assert!(node(&l, "int") > 3.2, "{}", node(&l, "int"));
    assert_eq!(ro(&l, "U2", "reg_01"), 119.0, "the registers keep their contents");
    // ADDR high: the device answers at addr + 1 (0x49) and no longer at 0x48
    let code = "bus I i2c SDA SCL 400kHz\nsend I 0x48 0x00\nprint \"0x48\" I.ack\nsend I 0x49 0x00\nread I 0x49 1 into x\nprint \"0x49\" I.ack I.byte(0)\n";
    let (mut l, _) = i2c_dev(code, r#"{"addr":72,"regs":"0x00=0x5A"}"#, "v", 2e-3);
    assert_eq!(logs(&mut l, "U1"), ["0x48 0", "0x49 1 90"]);
    // no int_above: INT stays released (pulled up)
    assert!(node(&l, "int") > 3.2, "{}", node(&l, "int"));
}

#[test]
fn spi_dev_command_byte_write_read_and_miso_high_z() {
    // two spi_dev on one MISO: U3 is never selected (CS tied high), so its MISO must be high impedance
    let code = "bus S spi SCK MOSI MISO CS 1MHz\nsend S 0x80 0 0\nprint S.byte(1) S.byte(2)\nsend S 0x02 0xC3 0x3C\nsend S 0x82 0 0\nprint S.byte(1) S.byte(2)\nsend S 0xA0 0 0\nprint S.byte(1) S.byte(2)\nsend S 0x00 0x99\nsend S 0x80 0\nprint \"ro\" S.byte(1)\n";
    let mut l = live(
        &[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("U1", "mcu", &["v", "0", "sck", "mosi", "miso", "cs"], prog(code)),
            ("U2", "chip", &["v", "0", "sck", "mosi", "miso", "cs", ""], r#"{"regs":"0x00=0x12 0x01=0x34","ro":"0x00","value":-1,"value_reg":32}"#),
            ("U3", "chip", &["v", "0", "sck", "mosi", "miso", "v", ""], r#"{"regs":"0x00=0xFF 0x01=0xFF"}"#),
            ("RC", "res", &["cs", "v"], r#"{"r":10000}"#),
        ],
        &[("U2", "spi_dev"), ("U3", "spi_dev")],
        1e-6,
    );
    let d = run(&mut l, 1e-3);
    assert!(d.iter().all(|d| d.code != "W_NO_MODEL" && !d.code.starts_with("W_MCU") && d.code != "E_SCRIPT"), "{d:?}");
    assert_eq!(logs(&mut l, "U1"), ["18 52", "195 60", "255 255", "ro 18"]);
    assert_eq!(ro(&l, "U2", "reg_02"), 195.0);
    assert_eq!(ro(&l, "U2", "reg_03"), 60.0);
    assert_eq!(ro(&l, "U2", "reg_00"), 18.0);
    assert_eq!(ro(&l, "U3", "reg_02"), 0.0);
}

#[test]
fn spi_miso_channel_follows_the_pin_it_reads() {
    // MISO wired to MOSI: the MCU reads back what it sends, and the logic channel U1.MISO shows the same bits as
    // U1.MOSI (it stayed at its power-up level, a decoder on it read zeros)
    let code = "bus S spi SCK MOSI MISO CS 100kHz\nsend S 0xA5 into r\nprint \"r\" r\n";
    let mut l = live(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "sck", "d", "d", "cs"], prog(code)), ("RC", "res", &["cs", "v"], r#"{"r":10000}"#)], &[], 1e-6);
    let d = run(&mut l, 2e-4);
    assert!(d.iter().all(|d| !d.code.starts_with("W_MCU")), "{d:?}");
    assert_eq!(logs(&mut l, "U1"), ["r 165"]);
    let ch = l.digital_channels();
    let idx = |n: &str| ch.iter().position(|c| c.0 == n).unwrap_or_else(|| panic!("no channel {n}: {ch:?}"));
    let (mosi, miso) = (idx("U1.MOSI"), idx("U1.MISO"));
    let log = l.take_digital();
    let seq = |k: usize| log.iter().filter(|e| e.1 == k).map(|e| (e.0, e.2)).collect::<Vec<_>>();
    let (a, b) = (seq(mosi), seq(miso));
    assert!(a.len() >= 6, "MOSI {a:?}");
    assert_eq!(a.iter().map(|x| x.1).collect::<Vec<_>>(), b.iter().map(|x| x.1).collect::<Vec<_>>(), "MOSI {a:?} MISO {b:?}");
    // the input follows within a step or two of the driven edge (the pin's output edge takes its rise time)
    for (x, y) in a.iter().zip(&b) {
        assert!(y.0 >= x.0 && y.0 - x.0 < 5e-6, "MOSI edge at {} read on MISO at {}", x.0, y.0);
    }
}
