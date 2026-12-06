//! Hunt 3 (2026-11-08): the MCU language against real Arduino and C behaviour.
use crate::common;
use bs_engine::*;
use common::*;

fn prog(code: &str) -> &'static str {
    Box::leak(serde_json::json!({ "code": code }).to_string().into_boxed_str())
}

fn logs(l: &mut Live, part: &str) -> Vec<String> {
    l.take_logs().into_iter().filter(|x| x.1 == part).map(|x| x.2).collect()
}

/// Run a program on a 3.3 V part whose pins are v, 0, then `pins`; returns the console lines.
fn run_prog(code: &str, pins: &[&str], t: f64) -> (Vec<String>, Vec<Diag>) {
    let c = net(&[("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#), ("U1", "mcu", pins, prog(code)), ("R1", "res", &["o", "0"], r#"{"r":100000}"#)]);
    let mut l = match Live::new(&c) {
        Ok(l) => l,
        Err(d) => return (vec![], d),
    };
    l.set_dt(1e-5);
    let mut d = Vec::new();
    for _ in 0..20 {
        d.extend(l.advance(t / 20.0, 1e9).diags);
    }
    (logs(&mut l, "U1"), d)
}

fn first(code: &str) -> String {
    let (lg, d) = run_prog(code, &["v", "0", "o"], 2e-3);
    format!("{} {}", lg.first().cloned().unwrap_or_default(), d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join("|"))
}

#[allow(dead_code)]
fn full(parts: &[(&str, &str, &[&str], &str)], t: f64) -> (Vec<String>, Vec<Diag>, Live) {
    let c = net_var(parts, &[]);
    let mut l = Live::new(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    l.set_dt(1e-6);
    let mut d = Vec::new();
    for _ in 0..50 {
        d.extend(l.advance(t / 50.0, 1e9).diags);
    }
    let lg = logs(&mut l, "U1");
    (lg, d, l)
}

#[allow(dead_code)]
fn edges(code: &str, pts: &str, t: f64) -> Vec<String> {
    let c = net_var(
        &[
            ("V1", "vdc", &["v", "0"], r#"{"v":3.3}"#),
            ("VB", "vpwl", &["b0", "0"], Box::leak(format!("{{\"points\":{pts}}}").into_boxed_str())),
            ("RB", "res", &["b0", "b"], r#"{"r":100}"#),
            ("U1", "mcu", &["v", "0", "b", "o"], prog(code)),
            ("R1", "res", &["o", "0"], r#"{"r":100000}"#),
        ],
        &[],
    );
    let mut l = Live::new(&c).unwrap_or_else(|d| panic!("{d:#?}"));
    l.set_dt(1e-6);
    for _ in 0..50 {
        l.advance(t / 50.0, 1e9);
    }
    logs(&mut l, "U1")
}


/// The console line of `Serial.println(...)` run once in setup.
fn one(expr: &str) -> String {
    first(&format!("pin O out\nsetup {{ Serial.println({expr}) }}\nloop {{ delay(1) }}\n")).trim().to_string()
}

fn err_of(code: &str) -> (usize, usize, String) {
    use bs_engine::devices::ext::mcu_lang::compile;
    match compile(code) {
        Ok(_) => panic!("compiled: {code:?}"),
        Err(e) => (e.line, e.col, e.msg),
    }
}

#[test]
fn remainder_has_the_sign_of_the_dividend_as_in_c() {
    // C99: -7 % 3 == -1, 7 % -3 == 1, 5 % 3 == 2
    assert_eq!(one("-7 % 3, 7 % -3, 5 % 3, 7%3"), "-1 1 2 1");
    // fmod for floats
    assert_eq!(one("5.5 % 2"), "1.5");
}

#[test]
fn bit_operators_bind_looser_than_comparisons_as_in_c() {
    // `6 & 3 == 2` is `6 & (3 == 2)` = 6 & 0 = 0 and `1 | 2 == 3` is `1 | 0` = 1
    assert_eq!(one("6 & 3 == 2, 1 | 2 == 3, (6 & 3) == 2"), "0 1 1");
    // relational binds tighter than equality: `1 == 2 < 3` is `1 == (2 < 3)` = 1; chains read left to right
    assert_eq!(one("1 == 2 < 3, 1 < 2 == 1, 3 > 2 > 1"), "1 1 0");
    // shifts bind tighter than comparisons and looser than +
    assert_eq!(one("1 + 2 << 1 == 6, 1 << 2 < 5"), "1 1");
}

#[test]
fn integer_variables_store_whole_numbers_as_in_c() {
    let code = "pin O out\nint h = 7 / 2;\nfloat f = 7 / 2;\nlong k = -7 / 2;\nint m = 10;\nsetup { m /= 4; m += 0.9; h++; Serial.println(h, f, k, m) }\nloop { delay(1) }\n";
    let (lg, d) = run_prog(code, &["v", "0", "o"], 2e-3);
    assert!(d.is_empty(), "{d:?}");
    // h = 3 then 4, f = 3.5, k = -3, m = 10 / 4 = 2 then 2 + 0.9 = 2
    assert_eq!(lg[0], "4 3.5 -3 2");
    // a variable declared with let stays a float
    assert_eq!(first("pin O out\nlet i = 5\nsetup { i /= 4; Serial.println(i) }\nloop { delay(1) }\n").trim(), "1.25");
}

#[test]
fn a_bad_character_or_text_is_reported_where_it_is() {
    let (l, c, m) = err_of("pin O out\nloop {\n  x = 5 @ 3\n}\n");
    assert_eq!((l, c), (3, 9), "{m}");
    assert!(m.contains('@'), "{m}");
    let (l, c, m) = err_of("pin O out\nloop {\n  let s = \"abc\n}\n");
    assert_eq!((l, c), (3, 11), "{m}");
}

#[test]
fn an_unclosed_bracket_is_reported_at_the_bracket() {
    let (l, c, m) = err_of("pin O out\nloop {\n  digitalWrite(O, HIGH\n  delay(1)\n}\n");
    assert_eq!((l, c), (3, 15), "{m}");
    assert!(m.contains("( has no matching )"), "{m}");
    let (l, c, _) = err_of("pin O out\nloop {\n  if (O > 1 {\n  }\n}\n");
    assert_eq!((l, c), (3, 6));
}

#[test]
fn a_level_is_not_a_pin() {
    let (l, c, m) = err_of("pin O out\nloop {\n  digitalWrite(HIGH, O)\n}\n");
    assert_eq!((l, c), (3, 16), "{m}");
    assert!(m.contains("not a pin"), "{m}");
    // and a pin cannot be called HIGH, LOW, RISING ...: the constant would read as the pin
    for w in ["HIGH", "LOW", "INPUT", "RISING", "CHANGE"] {
        let (l, c, m) = err_of(&format!("pin {w} out\nloop {{ delay(1) }}\n"));
        assert_eq!((l, c), (1, 5), "{w}: {m}");
        assert!(m.contains("constant"), "{m}");
    }
}

#[test]
fn programs_with_functions_and_new_style_blocks_stay_in_the_mcu_language() {
    use bs_engine::devices::ext::mcu_lang::{detect, Lang};
    assert_eq!(detect("fn half(x) { return x / 2 }\nloop {\n  duty(P, half(0.2))\n  delay(1ms)\n}\n", None), Lang::Mcu);
    assert_eq!(detect("fn half(x) { return x / 2 }\non(B, RISING) { n++ }\n", None), Lang::Mcu);
    assert_eq!(detect("fn go(x) { return x }\nloop{ toggle(P); delay(5) }\n", None), Lang::Mcu);
    // a real Rhai program is still Rhai
    assert_eq!(detect("fn init(s) { }\nfn step(s, t, ain) { }\n", None), Lang::Rhai);
    assert_eq!(detect("fn helper(x) { x * 2 }\n// loop {\n", None), Lang::Rhai);
}

#[test]
fn character_constants_are_their_codes_and_the_line_style_reads_a_remainder_too() {
    assert_eq!(one("'A', '\n', 'a' - 'A'"), "65 10 32");
    // the line style: `7%3` is a remainder there as well, `50%` stays a percentage
    let (lg, d) = run_prog("pin O out\nx = 7%3\ny = 50%\nprint x y\n", &["v", "0", "o"], 1e-3);
    assert!(d.is_empty(), "{d:?}");
    assert_eq!(lg[0], "1 0.5");
}

#[test]
fn micros_and_millis_are_whole_numbers_of_the_elapsed_time() {
    // delay(100us) five times: 0, 100, 200, 300, 400 (the float clock must not read 99)
    let (lg, d) = run_prog("pin O out\nloop { Serial.println(micros()); delay(100us) }\n", &["v", "0", "o"], 1e-3);
    assert!(d.is_empty(), "{d:?}");
    assert_eq!(lg[..6].join(" "), "0 100 200 300 400 500");
    let (lg, _) = run_prog("pin O out\nloop { Serial.println(millis()); delay(1) }\n", &["v", "0", "o"], 12e-3);
    assert_eq!(lg[..10].join(" "), "0 1 2 3 4 5 6 7 8 9");
}

#[test]
fn serial_print_keeps_the_line_open_until_println() {
    // Serial.print("a"); Serial.print(1); Serial.println() is one line "a1"... joined with a space between the items of one call only
    let (lg, d) = run_prog("pin O out\nloop {\n  Serial.print(\"T=\"); Serial.print(21.5); Serial.println(\" C\")\n  delay(1)\n}\n", &["v", "0", "o"], 3.5e-3);
    assert!(d.is_empty(), "{d:?}");
    assert_eq!(lg[..3].join("|"), "T=21.5 C|T=21.5 C|T=21.5 C");
    // a line left open over a delay is closed by the next print of a later instant
    let (lg, _) = run_prog("pin O out\nloop {\n  Serial.print(\"x\")\n  delay(1)\n}\n", &["v", "0", "o"], 3.5e-3);
    assert_eq!(lg[..2].join("|"), "x|x");
    // println alone is still a line, and so is the old print statement
    let (lg, _) = run_prog("pin O out\nloop {\n  Serial.println(\"a\", 1)\n  print \"b\" 2\n  delay(1)\n}\n", &["v", "0", "o"], 1.5e-3);
    assert_eq!(lg[..2].join("|"), "a 1|b 2");
}
