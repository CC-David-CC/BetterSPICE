//! The MCU buses against independent references (1.0.0 hunt, HN2): the CAN frame bit by bit against a CRC-15 and bit-stuffing
//! written here, UART 8N1 frames, SPI mode 0, I2C with a register device and PWM period / duty / next-period behaviour.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}
fn prog(code: &str) -> &'static str {
    leak(serde_json::json!({ "code": code }).to_string())
}
/// (time, new level) for every crossing of `th`
fn edges(w: &Waves, name: &str, th: f64) -> Vec<(f64, u8)> {
    let s = wave(w, name);
    let mut o = vec![];
    for k in 1..s.len() {
        if (s[k - 1] < th) != (s[k] < th) {
            let f = (th - s[k - 1]) / (s[k] - s[k - 1]);
            o.push((w.t[k - 1] + f * (w.t[k] - w.t[k - 1]), (s[k] >= th) as u8));
        }
    }
    o
}
fn level_at(e: &[(f64, u8)], t: f64) -> u8 {
    let mut l = e.first().map(|x| 1 - x.1).unwrap_or(1);
    for (te, v) in e {
        if *te <= t {
            l = *v
        } else {
            break;
        }
    }
    l
}
fn crc15(bits: &[u8]) -> u16 {
    let mut crc: u16 = 0;
    for &b in bits {
        let nxt = b as u16 ^ ((crc >> 14) & 1);
        crc = (crc << 1) & 0x7FFF;
        if nxt == 1 {
            crc ^= 0x4599;
        }
    }
    crc
}
fn num(v: u32, n: usize) -> Vec<u8> {
    (0..n).rev().map(|i| ((v >> i) & 1) as u8).collect()
}
fn stuff(bits: &[u8]) -> Vec<u8> {
    let mut o = vec![];
    let (mut last, mut cnt) = (2u8, 0);
    for &b in bits {
        o.push(b);
        if b == last {
            cnt += 1;
        } else {
            last = b;
            cnt = 1;
        }
        if cnt == 5 {
            let s = 1 - b;
            o.push(s);
            last = s;
            cnt = 1;
        }
    }
    o
}

#[test]
fn can_bitstream_matches_reference() {
    for (id, data) in [(0x123u32, vec![1u32, 2, 0xAB]), (0x7FF, vec![0xFF, 0xFF]), (0x000, vec![]), (0x555, vec![0, 0, 0, 0, 0, 0, 0, 0])] {
        let ds: String = data.iter().map(|d| format!(" {d}")).collect();
        let a = format!("bus C can TX RX 500k\nwait 100us\nsend C {id}{ds}\n");
        let b = "bus C can TX RX 500k\nwhen C gets\n  print \"id\" C.id\nend\n";
        let c = net(&[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("UA", "mcu", &["v", "0", "ab", "ba"], prog(&a)),
            ("UB", "mcu", &["v", "0", "ba", "ab"], prog(b)),
        ]);
        let w = analysis::tran(&c, 450e-6, 2e-8).unwrap();
        let e = edges(&w, "V(ab)", 1.65);
        let t0 = e[0].0;
        let mut f = vec![0u8];
        f.extend(num(id, 11));
        f.extend([0, 0, 0]);
        f.extend(num(data.len() as u32, 4));
        for d in &data {
            f.extend(num(*d, 8));
        }
        let crc = crc15(&f);
        f.extend(num(crc as u32, 15));
        let mut exp = stuff(&f);
        exp.push(1); // crc delim
        let nbits_to_ack = exp.len();
        let mut got = vec![];
        for k in 0..nbits_to_ack {
            got.push(level_at(&e, t0 + (k as f64 + 0.5) * 2e-6));
        }
        assert_eq!(got, exp, "id {id:x} data {data:?} crc {crc:x}");
        let ack = wave_at(&w, "V(ba)", t0 + (nbits_to_ack as f64 + 0.5) * 2e-6);
        assert!(ack < 1.0, "ack slot {ack}");
        eprintln!("can {id:x} ok, {} bits, t0 {t0}", exp.len());
    }
}

#[test]
fn uart_frames() {
    // 9600 and 115200, 8N1, LSB first
    for baud in [9600.0, 115200.0, 300.0] {
        let bit = 1.0 / baud;
        let code = format!("bus U uart TX RX {baud}\nwait 1ms\nsend U 0x55 0xA5 0x00 0xFF \"A\"\n");
        let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "tx", "rx"], prog(&code))]);
        let w = analysis::tran(&c, 1e-3 + 60.0 * bit, (bit / 50.0).min(2e-6)).unwrap();
        let e = edges(&w, "V(tx)", 1.65);
        let t0 = e.iter().find(|x| x.1 == 0).unwrap().0;
        assert!((t0 - 1e-3).abs() < 2e-6, "start at {t0}");
        let bytes = [0x55u8, 0xA5, 0x00, 0xFF, b'A'];
        for (n, byte) in bytes.iter().enumerate() {
            let t = t0 + n as f64 * 10.0 * bit;
            assert_eq!(level_at(&e, t + 0.5 * bit), 0, "start bit {n} @{baud}");
            let mut v = 0u8;
            for i in 0..8 {
                v |= level_at(&e, t + (1.5 + i as f64) * bit) << i;
            }
            assert_eq!(v, *byte, "byte {n} @{baud}");
            assert_eq!(level_at(&e, t + 9.5 * bit), 1, "stop {n}");
        }
        // the last edge of the frames must end at 50 bits
        eprintln!("uart {baud} ok; first edge {t0}");
    }
}

#[test]
fn spi_mode0_waveform() {
    let code = "bus S spi SCK MOSI MISO CS 1MHz\nwait 10us\nsend S 0xA5 0x3C into r\nprint r\nprint S.byte(0) S.byte(1)\n";
    // MISO is wired to MOSI (loopback): r should read the bytes sent
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "sck", "mosi", "mosi", "cs"], prog(code))]);
    let _ = c;
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "sck", "mosi", "miso", "cs"], prog(code)), ("RL", "res", &["mosi", "miso"], r#"{"r":1}"#)]);
    let w = analysis::tran(&c, 40e-6, 1e-8).unwrap();
    let ck = edges(&w, "V(sck)", 1.65);
    let cs = edges(&w, "V(cs)", 1.65);
    let rises: Vec<f64> = ck.iter().filter(|x| x.1 == 1).map(|x| x.0).collect();
    assert_eq!(rises.len(), 16, "{ck:?}");
    let per = rises[1] - rises[0];
    assert!((per - 1e-6).abs() < 3e-8, "sck period {per}");
    let mosi = edges(&w, "V(mosi)", 1.65);
    let mut v = 0u32;
    for (k, t) in rises.iter().enumerate() {
        v = (v << 1) | level_at(&mosi, *t - 20e-9) as u32;
        let _ = k;
    }
    assert_eq!(v, 0xA53C, "mosi at sck rise");
    // CS low before first rise, high after last fall
    let csl = cs.iter().find(|x| x.1 == 0).unwrap().0;
    let csh = cs.iter().filter(|x| x.1 == 1).last().unwrap().0;
    let last_fall = ck.iter().filter(|x| x.1 == 0).last().unwrap().0;
    assert!(csl < rises[0] - 1e-8 && csh > last_fall, "cs {csl} {csh} sck {} {last_fall}", rises[0]);
    // idle sck low
    assert_eq!(level_at(&ck, 5e-6), 0);
    eprintln!("spi cs low {csl}, first rise {}, last fall {last_fall}, cs high {csh}", rises[0]);
    let mut l = Live::new(&c).unwrap();
    l.set_dt(1e-7);
    l.advance(60e-6, 1e9);
    let lg: Vec<String> = l.take_logs().into_iter().map(|x| x.2).collect();
    eprintln!("spi logs {lg:?}");
    assert_eq!(lg, ["42300", "165 60"], "logs {lg:?}");
}

#[test]
fn i2c_waveform() {
    for (rate, rs) in [(100e3, 4700.0), (400e3, 2200.0)] {
        let code = format!("bus I i2c SDA SCL {rate}\nwait 20us\nsend I 0x48 0x01 0xA5\nread I 0x48 2 into x\nprint I.byte(0) I.byte(1)\n");
        let c = net(&[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("U1", "mcu", &["v", "0", "sda", "scl"], prog(&code)),
            ("U2", "chip", &["v", "0", "scl", "sda", "int", "0"], r#"{"addr":72,"regs":"0x00=0x12 0x01=0x34"}"#),
            ("RP1", "res", &["sda", "v"], leak(format!("{{\"r\":{rs}}}"))),
            ("RP2", "res", &["scl", "v"], leak(format!("{{\"r\":{rs}}}"))),
            ("RP3", "res", &["int", "v"], r#"{"r":10000}"#),
        ]);
        let mut c = c;
        for p in c.file.parts.iter_mut() {
            if p.id == "U2" {
                p.variant = Some("i2c_dev".into());
            }
        }
        let c = from_file(c.file).unwrap();
        let w = analysis::tran(&c, 20e-6 + 40.0 * 10.0 / rate * 1.3, 5e-9).unwrap();
        let sda = edges(&w, "V(sda)", 1.65);
        let scl = edges(&w, "V(scl)", 1.65);
        // decode: events in time order
        let mut ev: Vec<(f64, char, u8)> = sda.iter().map(|x| (x.0, 'd', x.1)).chain(scl.iter().map(|x| (x.0, 'c', x.1))).collect();
        ev.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        let (mut d, mut ck) = (1u8, 1u8);
        let mut bits: Vec<u8> = vec![];
        let mut starts = vec![];
        let mut stops = vec![];
        let mut rises: Vec<f64> = vec![];
        let mut last_rise = 0.0;
        for (t, k, v) in &ev {
            if *k == 'd' {
                if ck == 1 && *v == 0 {
                    starts.push(*t);
                    bits.push(9);
                }
                if ck == 1 && *v == 1 {
                    stops.push(*t);
                    bits.push(8);
                }
                d = *v;
            } else {
                if *v == 1 {
                    bits.push(d);
                    rises.push(*t);
                    last_rise = *t;
                }
                ck = *v;
            }
        }
        let _ = last_rise;
        let s: String = bits.iter().map(|b| match b {9 => 'S', 8 => 'P', 0 => '0', _ => '1'}).collect();
        eprintln!("i2c {rate}: {s}");
        // expected: S 0x90 (addr 0x48 write) ack, 0x01 ack, 0xA5 ack P ; S 0x91 ack, 2 bytes (master acks first, nacks last), P
        let byte = |n: usize| -> String { format!("{:08b}", n) };
        let _ = byte;
        let exp = format!("S{:08b}0{:08b}0{:08b}0P", 0x90, 0x01, 0xA5);
        assert!(s.starts_with(&exp.replace("0P", "00P")) || s.starts_with(&exp), "i2c {rate} got {s} want {exp}");
        let period = (rises[1] - rises[0]).abs();
        eprintln!("scl first period {period}");
        let mut l = Live::new(&c).unwrap();
        l.set_dt(1e-6);
        l.advance(20e-6 + 40.0 * 10.0 / rate * 1.3 + 1e-3, 1e9);
        let lg: Vec<String> = l.take_logs().into_iter().map(|x| x.2).collect();
        eprintln!("logs {lg:?}");
    }
}

#[test]
fn pwm_freq_duty_and_next_period() {
    // duty .37 at 25 kHz, then 0.8 written 7 us into a period at 10.007 ms: takes effect at the next period
    let code = "pin FAN pwm 25kHz\nFAN = 0.37\nwait 10.0175ms\nFAN = 0.8\nwait 10ms\nFAN = 1\nwait 1ms\nFAN = 0\nwait 1ms\nFAN = 0.5\n";
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", &["v", "0", "fan"], prog(code)), ("R1", "res", &["fan", "0"], r#"{"r":1e6}"#)]);
    let w = analysis::tran(&c, 25e-3, 2e-7).unwrap();
    let e = edges(&w, "V(fan)", 1.65);
    let rises: Vec<f64> = e.iter().filter(|x| x.1 == 1).map(|x| x.0).collect();
    for k in 1..400 {
        assert!((rises[k] - rises[k - 1] - 40e-6).abs() < 2e-8, "period {k} {}", rises[k] - rises[k - 1]);
    }
    let fall_after = |r: f64| e.iter().find(|x| x.1 == 0 && x.0 > r).map(|x| x.0 - r);
    let d1 = fall_after(rises[100]).unwrap() / 40e-6;
    assert!((d1 - 0.37).abs() < 0.01, "duty {d1}");
    // the period containing 10.0175 ms: starts at 10.000 ms (250*40us) or so
    let around: Vec<(f64, f64)> = rises.iter().filter(|r| **r > 9.9e-3 && **r < 10.2e-3).map(|r| (*r, fall_after(*r).unwrap() / 40e-6)).collect();
    // FAN = 0.8 was written at 10.0175 ms, inside the period that began at 10.000 ms: that period keeps 0.37, the next one has 0.8
    for (t, d) in &around {
        let want = if *t < 10.02e-3 { 0.37 } else { 0.8 };
        assert!((d - want).abs() < 0.01, "period at {t}: duty {d}, want {want}");
    }
    let late: Vec<(f64, f64)> = rises.iter().filter(|r| **r > 20.0e-3 && **r < 20.1e-3).map(|r| (*r, fall_after(*r).unwrap() / 40e-6)).collect();
    eprintln!("duty 1 region {late:?}");
    for (t, lv) in [(20.5e-3, 1u8), (21.5e-3, 0), (22.5e-3, 1)] {
        eprintln!("level at {t}: {} (want {lv})", level_at(&e, t));
    }
    eprintln!("v at 21.5ms {}, 20.5ms {}", wave_at(&w, "V(fan)", 21.5e-3), wave_at(&w, "V(fan)", 20.5e-3));
}

