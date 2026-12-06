//! `chip:usb_uart` (CH340C-class USB-UART bridge): UART frames on TXD / RXD, the Console as the USB side,
//! DTR# / RTS# outputs and the V3 regulator (DEVICES_EXT B9, devices/ext/chip_uart.rs).
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

/// CH340C pins: GND TXD RXD V3 UD+ UD- NC1 NC2 CTS DSR RI DCD DTR RTS R232 VCC.
fn bridge_pins<'a>(vcc: &'a str, v3: &'a str, txd: &'a str, rxd: &'a str) -> Vec<&'a str> {
    vec!["0", txd, rxd, v3, "udp", "udm", "nc1", "nc2", "cts", "dsr", "ri", "dcd", "dtr", "rts", "r232", vcc]
}

fn logs(l: &mut Live, part: &str) -> Vec<String> {
    l.take_logs().into_iter().filter(|x| x.1 == part).map(|x| x.2).collect()
}

fn run(l: &mut Live, t: f64) -> Vec<Diag> {
    let mut d = Vec::new();
    for _ in 0..20 {
        d.extend(l.advance(t / 20.0, 1e9).diags);
    }
    d
}

fn node(l: &Live, n: &str) -> f64 {
    let f = l.frame();
    f.node_v[f.net_names.iter().position(|x| x == n).unwrap_or_else(|| panic!("no net {n}"))]
}

#[test]
fn bridge_talks_to_an_mcu_both_ways() {
    // the MCU echoes every byte it gets, plus 1 (so "hi" comes back as "ij"), and sends "ok\n" at 0.5 ms
    let code = "bus U uart TX RX 115200\nwhen U gets\n  send U U.byte + 1\nend\nwait 0.5ms\nsend U \"ok\" 10\n";
    let mcu_p = leak(serde_json::json!({ "code": code }).to_string());
    let br_p = r#"{"baud":115200,"send":"hi\\n","send_at":2e-3}"#;
    let pins = bridge_pins("v", "v", "b2m", "m2b");
    let parts: Vec<(&str, &str, &[&str], &str)> = vec![("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("UM", "mcu", &["v", "0", "m2b", "b2m"], mcu_p), ("UB", "chip", &pins, br_p)];
    let mut l = Live::new(&net_var(&parts, &[("UB", "usb_uart")])).unwrap_or_else(|d| panic!("{d:#?}"));
    l.set_dt(1e-6);
    let d = run(&mut l, 1.5e-3);
    assert!(d.is_empty(), "{d:?}");
    // MCU -> bridge: "ok\n" shows as one Console line
    assert_eq!(logs(&mut l, "UB"), ["ok"]);
    // bridge -> MCU at send_at: 'h' 'i' '\n' echoed as 'i' 'j' '\x0B' (a partial line, shown after 5 idle byte times)
    let d = run(&mut l, 2.0e-3);
    assert!(d.is_empty(), "{d:?}");
    assert_eq!(logs(&mut l, "UB"), ["ij\\x0B"]);
    // text typed in the Console goes out with a LF; the MCU echoes "A" + 1 = "B" and LF + 1 = VT
    l.send_text("UB", "A").unwrap();
    run(&mut l, 1.0e-3);
    assert_eq!(logs(&mut l, "UB"), ["B\\x0B"]);
    // TXD idles high at VCC between frames
    assert!(node(&l, "b2m") > 3.2, "{}", node(&l, "b2m"));
    // a part that takes no text says so
    assert!(l.send_text("V1", "x").is_err());
}

#[test]
fn txd_frame_timing_and_idle_levels() {
    // 'U' = 0x55 at 9600 baud from 1 ms: start low, then bits 1 0 1 0 1 0 1 0 (LSB first), stop high
    let pins = bridge_pins("v", "v", "txd", "rxd");
    let parts: Vec<(&str, &str, &[&str], &str)> = vec![("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("UB", "chip", &pins, r#"{"baud":9600,"send":"U","send_at":1e-3}"#), ("RL", "res", &["txd", "0"], r#"{"r":100000}"#)];
    let c = net_var(&parts, &[("UB", "usb_uart")]);
    let w = analysis::tran(&c, 2.3e-3, 2e-6).unwrap();
    let tb = 1.0 / 9600.0;
    assert!(wave_at(&w, "V(txd)", 0.9e-3) > 3.2);
    assert!(wave_at(&w, "V(txd)", 1e-3 + 0.5 * tb) < 0.1);
    for k in 0..8 {
        let v = wave_at(&w, "V(txd)", 1e-3 + (1.5 + k as f64) * tb);
        let bit = (0x55 >> k) & 1 == 1;
        assert_eq!(v > 1.65, bit, "bit {k}: {v}");
    }
    assert!(wave_at(&w, "V(txd)", 1e-3 + 9.5 * tb) > 3.2);
    // RXD left open sits high on its 50 k pull-up; DTR# / RTS# not asserted: high
    assert!(wave_at(&w, "V(rxd)", 1e-3) > 3.2);
    assert!(wave_at(&w, "V(dtr)", 1e-3) > 3.2 && wave_at(&w, "V(rts)", 1e-3) > 3.2);
}

#[test]
fn dtr_asserted_pulls_low_and_v3_regulates_at_5v() {
    let pins = bridge_pins("v", "v3", "txd", "rxd");
    let parts: Vec<(&str, &str, &[&str], &str)> =
        vec![("V1", "vdc", &["v", "0"], r#"{"v":5}"#), ("UB", "chip", &pins, r#"{"dtr":1}"#), ("C1", "cap", &["v3", "0"], r#"{"c":1e-7}"#), ("RL", "res", &["v3", "0"], r#"{"r":10000}"#)];
    let op = analysis::op(&net_var(&parts, &[("UB", "usb_uart")])).unwrap();
    assert!(v(&op, "dtr") < 0.05, "{}", v(&op, "dtr"));
    assert!(v(&op, "rts") > 4.9, "{}", v(&op, "rts"));
    assert!(close(v(&op, "v3"), 3.3, 0.02), "{}", v(&op, "v3"));
    assert!(v(&op, "txd") > 4.9);
    // live: releasing DTR (a terminal closing the port) brings the pin back high
    let mut l = Live::new(&net_var(&parts, &[("UB", "usb_uart")])).unwrap();
    l.set_dt(1e-6);
    run(&mut l, 1e-4);
    assert!(node(&l, "dtr") < 0.05);
    l.set_param("UB", "dtr", 0.0).unwrap();
    run(&mut l, 1e-4);
    assert!(node(&l, "dtr") > 4.9, "{}", node(&l, "dtr"));
    // no "no functional model" warning for this variant
    assert!(!op.diags.iter().any(|d| d.code == "W_NO_MODEL"), "{:?}", op.diags);
}

#[test]
fn baud_mismatch_is_a_framing_warning() {
    let code = "bus U uart TX RX 9600\nwait 0.2ms\nsend U 0\n";
    let mcu_p = leak(serde_json::json!({ "code": code }).to_string());
    let pins = bridge_pins("v", "v", "b2m", "m2b");
    let parts: Vec<(&str, &str, &[&str], &str)> = vec![("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("UM", "mcu", &["v", "0", "m2b", "b2m"], mcu_p), ("UB", "chip", &pins, r#"{"baud":19200}"#)];
    let mut l = Live::new(&net_var(&parts, &[("UB", "usb_uart")])).unwrap();
    l.set_dt(1e-6);
    let d = run(&mut l, 2e-3);
    assert!(d.iter().any(|d| d.code == "W_UART" && d.message.contains("framing error")), "{d:?}");
}

#[test]
fn changing_send_while_running_sends_the_new_text() {
    let code = "bus U uart TX RX 115200\nwhen U gets\n  print U.byte\nend\n";
    let mcu_p = leak(serde_json::json!({ "code": code }).to_string());
    let pins = bridge_pins("v", "v", "b2m", "m2b");
    let parts: Vec<(&str, &str, &[&str], &str)> = vec![("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("UM", "mcu", &["v", "0", "m2b", "b2m"], mcu_p), ("UB", "chip", &pins, r#"{"send":"A","send_at":1e-4}"#)];
    let c = net_var(&parts, &[("UB", "usb_uart")]);
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-6);
    run(&mut l, 1e-3);
    assert_eq!(logs(&mut l, "UM"), ["65"]);
    // an edit with the same text sends nothing; a new text is sent once
    let mut c2 = c.clone();
    let k = c2.parts.iter().position(|p| p.id == "UB").unwrap();
    c2.parts[k].p.insert("send".into(), serde_json::json!("Z"));
    if let Some(fp) = c2.file.parts.iter_mut().find(|p| p.id == "UB") {
        fp.p.insert("send".into(), serde_json::json!("Z"));
    }
    l.edit(&c2).unwrap();
    run(&mut l, 1e-3);
    assert_eq!(logs(&mut l, "UM"), ["90"]);
    l.edit(&c2).unwrap();
    run(&mut l, 1e-3);
    assert!(logs(&mut l, "UM").is_empty());
}

#[test]
fn unescape_send_text() {
    use bs_engine::devices::ext::chip_uart::unescape;
    assert_eq!(unescape(r"a\nb\r\t\\\x41\x7"), b"a\nb\r\t\\A\\x7".to_vec());
}

#[test]
fn console_text_after_a_long_run_with_a_coarse_step() {
    let code = "bus U uart TX RX 115200\nwhen U gets\n  send U U.byte + 1\nend\n";
    let mcu_p = leak(serde_json::json!({ "code": code }).to_string());
    let pins = bridge_pins("v", "v", "b2m", "m2b");
    let parts: Vec<(&str, &str, &[&str], &str)> = vec![("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("UM", "mcu", &["v", "0", "m2b", "b2m"], mcu_p), ("UB", "chip", &pins, "{}")];
    let mut l = Live::new(&net_var(&parts, &[("UB", "usb_uart")])).unwrap();
    l.set_dt(1e-3);
    run(&mut l, 2.0);
    l.send_text("UB", "xyz").unwrap();
    let d = run(&mut l, 0.5);
    assert!(d.is_empty(), "{d:?}");
    assert_eq!(logs(&mut l, "UB"), ["yz{\\x0B"]);
}
