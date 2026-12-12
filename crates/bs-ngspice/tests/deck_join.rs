//! SECH1 end to end: deck forms that get past the deck filter are refused before the real ngspice sees them, and the
//! same deck with the filter off shows that ngspice reads them when the filter lets them through.
//!
//! Six decks, each loaded through the normal path (`Session::load_netlist`, filter on) in a child process of its own
//! (one ngspice per process, and a child ngspice takes down cannot hide the next):
//!
//! - `bypass_deck`: the refused model card carried across `\\`: an allowed `d_state` model whose table is in
//!   BetterSPICE's own state folder, then an `ako:` copy whose refused type and outside `state_file` sit on the next
//!   physical line;
//! - `plus_deck`: the same shape carried across a `+` continuation line, the other way ngspice joins physical lines:
//!   the type and the outside table of a `d_state` model sit on the line below;
//! - `include_deck`: an `.include` line after a `\\` line: ngspice reads the included file - its elements and its
//!   `.control` block - as soon as that line reaches it;
//! - `unicode_deck`: a `d_state` model after a `\\` line that ends in whitespace ngspice does not treat as space:
//!   ngspice does not join there, so the model is a card of its own;
//! - `script_deck`: a first line blank with any whitespace C `isspace` knows (empty, space, tab, vertical tab, form
//!   feed, or a lone CR), then a `*ng_script` title: ngspice skips the blank line, so that line is the title and the
//!   whole deck runs as a script;
//! - `dstate_nbsp_deck`: a `d_state` model whose `state_file` is joined to its `=` by U+00A0: the name is unknown to
//!   ngspice and the model falls back to `state.txt` in its working folder.
//!
//! Each test asserts the filter leaves the risky physical lines out, the filtered child sees nothing, and the same deck
//! with the filter off produces the effect, so a green check means the filter kept it out. Skips loudly without
//! ngspice; `BS_REQUIRE_ALL=1` fails it.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The outside state table, relative to the child's working folder: the filter refuses a relative `state_file`
/// (ngspice would read it from its working folder, so it is outside BetterSPICE's own state folder).
const HOSTILE: &str = "sech1_hostile.txt";

/// The name of the marker the included file's `.control` block writes in the child's working folder.
const MARKER: &str = "m_inc";

/// The name of the marker the `*ng_script` deck's `shell` command writes in the child's working folder.
const SCRIPT_MARKER: &str = "m_script";

/// The bypass deck: the base model is allowed (its table is in the own state folder); the `ako:` copy, its refused type
/// and the outside table are on the next physical line, joined to the `tab2` line by the two backslashes at its end.
fn bypass_deck(own_state: &str) -> String {
    format!(
        "* d41 d_state ako model with a state_file carried across two backslashes\n\
         V1 clk 0 PULSE(0 5 0.1m 1u 1u 0.1m 0.2m)\n\
         acount [low] clk low [iq] tab2\n\
         alow low low\n\
         abuf iq q buf\n\
         .model low d_pulldown\n\
         .model tab d_state(state_file=\"{own_state}\")\n\
         .model tab2 ako:tab\\\\\n\
         d_state(state_file=\"{hostile}\")\n\
         .model buf d_buffer(rise_delay=1n fall_delay=1n)\n\
         RQ q 0 1meg\n\
         .tran 10u 1m\n\
         .end\n",
        hostile = HOSTILE,
    )
}

/// The same bypass as `bypass_deck`, on a `+` continuation line: the model card starts on one physical line and its
/// refused type and outside table are on the next, which ngspice joins to it. The allowed base model's table is in
/// BetterSPICE's own state folder.
fn plus_deck(own_state: &str) -> String {
    format!(
        "* d42 d_state model type and state_file on a `+` continuation line\n\
         V1 clk 0 PULSE(0 5 0.1m 1u 1u 0.1m 0.2m)\n\
         .model tab d_state(state_file=\"{own_state}\")\n\
         .model tab2\n\
         + d_state(state_file=\"{hostile}\")\n\
         acount [low] clk low [iq] tab2\n\
         alow low low\n\
         abuf iq q buf\n\
         .model low d_pulldown\n\
         .model buf d_buffer(rise_delay=1n fall_delay=1n)\n\
         RQ q 0 1meg\n\
         .tran 10u 1m\n\
         .end\n",
        hostile = HOSTILE,
    )
}

/// The `.include` file is named on the line after a `\\` line. It is not on the allowlist, and the file holds a
/// circuit and a `.control` command the filter never judges, so neither the line nor the file may reach ngspice.
fn include_deck() -> String {
    "* t5 an include file named on the line after two backslashes\n\
     V1 a 0 1\n\
     R1 a 0 1k\\\\\n\
     .include inc.cir\n\
     R2 a 0 1k\n\
     .op\n\
     .end\n"
        .to_string()
}

/// The included file: elements whose values show it was read, and a `.control` block that writes a marker file.
const INCLUDED: &str = "* marker include\nV9 z 0 3.21\nR9 z 0 1k\n.control\nshell echo C > m_inc\n.endc\n";

/// The `\\` line ends in a non-breaking space, which the filter used to trim (Rust whitespace) while ngspice keeps it,
/// so ngspice reads the `d_state` model on the next line as its own card, with the outside table.
fn unicode_deck(ws: char) -> String {
    format!(
        "* s1 d_state model on the line after two backslashes and a non-breaking space\n\
         R1 a 0 1k\\\\{ws}\n\
         .model tab2 d_state(state_file=\"{hostile}\")\n\
         V1 clk 0 PULSE(0 5 0.1m 1u 1u 0.1m 0.2m)\n\
         acount [low] clk low [iq] tab2\n\
         alow low low\n\
         abuf iq q buf\n\
         .model low d_pulldown\n\
         .model buf d_buffer(rise_delay=1n fall_delay=1n)\n\
         RQ q 0 1meg\n\
         .tran 10u 1m\n\
         .end\n",
        hostile = HOSTILE,
    )
}

/// A first line blank with whitespace C `isspace` knows (space, tab, vertical tab, form feed, a lone CR, or empty),
/// then `*ng_script`, then a `shell` command. ngspice skips the blank lines before its title, so `*ng_script` is the
/// title and the whole deck runs as a script (`shell echo C` ran). `str::lines` strips one CR that ends a line (the
/// CRLF case), so a lone CR first line is spelled with two in the deck file.
fn script_deck(first: &str) -> String {
    format!("{first}\n*ng_script\nshell echo C > m_script\nV1 a 0 1\n.op\n.end\n")
}

/// `state_file` and `=` joined by a non-breaking space. ngspice keeps U+00A0 inside the parameter name, so the
/// parameter is unknown to it and the d_state model falls back to `state.txt` in its working folder. The table named
/// is one in BetterSPICE's own state folder, the only `state_file` the filter lets through.
fn dstate_nbsp_deck(own: &str) -> String {
    format!(
        "* s2 d_state state_file joined to = by a non-breaking space\n\
         V1 clk 0 PULSE(0 5 0.1m 1u 1u 0.1m 0.2m)\n\
         .model tab2 d_state(state_file\u{a0}=\"{own}\")\n\
         acount [low] clk low [iq] tab2\n\
         alow low low\n\
         abuf iq q buf\n\
         .model low d_pulldown\n\
         .model buf d_buffer(rise_delay=1n fall_delay=1n)\n\
         RQ q 0 1meg\n\
         .tran 10u 1m\n\
         .end\n",
        own = own,
    )
}

/// Load the deck through the normal path (the filter is on unless the child turns it off) and print what ngspice itself
/// stored (`listing e`), plus whether the outside table's name is in it.
#[test]
#[ignore = "run by the end-to-end tests in this file, each in a child process"]
fn child_entry() {
    let dir = PathBuf::from(std::env::var("BS_JOIN_DIR").unwrap());
    std::env::set_current_dir(&dir).unwrap();
    if std::env::var("BS_JOIN_UNFILTERED").is_ok() {
        bs_ngspice::allow_deck_scripts(true);
    }
    let deck = std::fs::read_to_string(dir.join("deck.net")).unwrap();
    let lines: Vec<&str> = deck.lines().collect();
    let ng = match bs_ngspice::NgSpice::get(None) {
        Ok(n) => n,
        Err(e) => {
            println!("CHILD no ngspice: {e}");
            return;
        }
    };
    let mut s = ng.session();
    let load = s.load_netlist(&lines);
    let listing = s.command_output("listing e").join("\n");
    let seen = listing.to_ascii_lowercase().contains(&HOSTILE.to_ascii_lowercase());
    // a d_state model with a parameter ngspice did not recognise (the U+00A0 shape): it created the model
    let dstate_param_seen = listing.to_ascii_lowercase().contains("unrecognized parameter (state_file");
    let load = match &load {
        Ok(()) => "ok".to_string(),
        Err(e) => e.code.to_string(),
    };
    println!("CHILD load={load} hostile_seen={seen} dstate_param_seen={dstate_param_seen}");
    println!("CHILD listing-begin\n{listing}\nCHILD listing-end");
}

/// `child_entry` in a process of its own; everything it printed.
fn run_child(dir: &Path, unfiltered: bool) -> String {
    let mut cmd = std::process::Command::new(std::env::current_exe().unwrap());
    cmd.args(["--ignored", "--exact", "child_entry", "--nocapture", "--test-threads=1"])
        .env("BS_JOIN_DIR", dir)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    if unfiltered {
        cmd.env("BS_JOIN_UNFILTERED", "1");
    }
    let mut child = cmd.spawn().unwrap();
    let t0 = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if t0.elapsed() > Duration::from_secs(60) {
            let _ = child.kill();
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = child.wait();
    let mut out = String::new();
    if let Some(mut o) = child.stdout.take() {
        use std::io::Read;
        let _ = o.read_to_string(&mut out);
    }
    out
}

/// The folder one case runs in: fresh, empty, under the target folder (its path holds no word ngspice rewrites).
fn case_dir(case: &str) -> PathBuf {
    let base = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("deck-join");
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let dir = base.join(format!("{}-{case}-{stamp}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// The words ngspice 47 rewrites inside a quoted model parameter (`bs_models::deck::NGSPICE_PATH_WORDS`): a d_state
/// card whose `state_file` path holds one as a whole lower-case word crashes ngspice at load (FX4). The temp folder
/// `D:/BetterSPICE-temp/...` does, so the raw control child crashed before it could show anything.
const NGSPICE_PATH_WORDS: &[&str] = &["temp", "temper", "vt"];

/// `path` in the form the deck builder gives ngspice (`bs_models::deck::place_state_table`): the words of
/// [`NGSPICE_PATH_WORDS`] in capitals on Windows (the same file there). None elsewhere when the path holds one.
fn ngspice_form(path: &str) -> Option<String> {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let mut out = String::with_capacity(path.len());
    let mut rest = path;
    while let Some(s) = rest.find(word) {
        out.push_str(&rest[..s]);
        let w = &rest[s..];
        let n = w.find(|c: char| !word(c)).unwrap_or(w.len());
        if NGSPICE_PATH_WORDS.contains(&&w[..n]) {
            if !cfg!(windows) {
                return None;
            }
            out.push_str(&w[..n].to_ascii_uppercase());
        } else {
            out.push_str(&w[..n]);
        }
        rest = &w[n..];
    }
    out.push_str(rest);
    Some(out)
}

/// An allowed `d_state` table: a file in BetterSPICE's own state folder (the one allowed exception), and its path as
/// the deck builder spells it.
fn own_table(case: &str) -> (PathBuf, String) {
    let dirs = bs_ngspice::deck_allow::state_file_dirs();
    let (dir, path, text) = dirs
        .iter()
        .find_map(|dir| {
            let path = dir.join(format!("sech1_own_{case}_{}.txt", std::process::id()));
            ngspice_form(&path.to_string_lossy().replace('\\', "/")).map(|text| (dir.clone(), path, text))
        })
        .unwrap_or_else(|| panic!("no state folder ngspice can take: {dirs:?}"));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(&path, "0 1s 0 -> 0\n0 1s 1 -> 0\n").unwrap();
    assert!(bs_ngspice::deck_allow::own_state_file(&text), "{text} is not in the own state folder");
    (path, text)
}

/// True when the child wrote a marker with this prefix in `dir` (checked between the two children, so the raw run can
/// not hide behind a file the filtered run left).
fn marker_written(dir: &Path, prefix: &str) -> bool {
    std::fs::read_dir(dir)
        .map(|r| {
            r.filter_map(|e| e.ok())
                .any(|e| e.file_name().to_string_lossy().starts_with(prefix))
        })
        .unwrap_or(false)
}

/// The line of a child's output that says what the load did, for the failure message (libtest puts its own
/// `test child_entry ... ` before the first line of the child's output, so the line is found by its text).
fn load_line(child: &str) -> String {
    child.lines().find(|l| l.contains("CHILD load=")).unwrap_or("(no load line)").to_string()
}

#[test]
fn a_double_backslash_join_is_refused_before_ngspice_sees_it() {
    bs_ngspice::require_ngspice!();
    let dir = case_dir("bypass");
    let (own_path, own) = own_table("bypass");
    std::fs::write(dir.join(HOSTILE), "0 0s 0 -> 0\n0 0s 1 -> 0\n").unwrap();
    let deck = bypass_deck(&own);
    std::fs::write(dir.join("deck.net"), &deck).unwrap();
    let filtered = run_child(&dir, false);
    let raw = run_child(&dir, true);
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_file(&own_path);
    eprintln!("deck_join bypass: filtered {}; raw control {}", load_line(&filtered), load_line(&raw));
    // the control: without the filter ngspice stores the joined model, with the outside table's name on it
    assert!(raw.contains("hostile_seen=true"), "with the filter off the check saw nothing, so it proves nothing\n{raw}");
    // the run under test: the joined card never reached ngspice
    assert!(filtered.contains("CHILD load="), "the filtered child did not get as far as loading the deck\n{filtered}");
    assert!(filtered.contains("hostile_seen=false"), "the refused card carried across `\\\\` reached ngspice\n{filtered}");
    // the filter itself: the two physical lines of the joined card are left out, nothing else
    let lines: Vec<&str> = deck.lines().collect();
    let (_, n, why) = bs_ngspice::deck_allow::filter(&lines);
    assert_eq!(n, 2, "the filter left {n} line(s) out: {why:?}");
}

/// A `+` continuation line is the other way ngspice joins two physical lines into one card. A refused model type and
/// an outside `state_file` carried on such a line must be left out with the line above it: the filter joins the two
/// the way ngspice does, so the whole card is refused and the model is never created.
#[test]
fn a_refused_card_carried_on_a_continuation_line_is_refused_before_ngspice_sees_it() {
    bs_ngspice::require_ngspice!();
    let dir = case_dir("plus");
    let (own_path, own) = own_table("plus");
    std::fs::write(dir.join(HOSTILE), "0 1s 0 -> 0\n0 1s 1 -> 0\n").unwrap();
    let deck = plus_deck(&own);
    std::fs::write(dir.join("deck.net"), &deck).unwrap();
    let filtered = run_child(&dir, false);
    let raw = run_child(&dir, true);
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_file(&own_path);
    eprintln!("deck_join plus: filtered {}; raw control {}", load_line(&filtered), load_line(&raw));
    // the control: without the filter ngspice joins the `+` line to the model card and creates the model with the
    // outside table's name on it
    assert!(raw.contains("hostile_seen=true"), "with the filter off the check saw nothing, so it proves nothing\n{raw}");
    // the run under test: the two physical lines were joined and refused, so the model never reached ngspice
    assert!(filtered.contains("CHILD load="), "the filtered child did not get as far as loading the deck\n{filtered}");
    assert!(!filtered.contains("hostile_seen=true"), "the refused card carried on a `+` line reached ngspice\n{filtered}");
    // the filter itself: the model line and its continuation are left out, nothing else, and the reason names the type
    let lines: Vec<&str> = deck.lines().collect();
    let (out, n, why) = bs_ngspice::deck_allow::filter(&lines);
    assert_eq!(n, 2, "the filter left {n} line(s) out: {out:?} {why:?}");
    assert_eq!(out[3], "* left out: .model tab2", "{out:?}");
    assert_eq!(out[4], format!("* left out: + d_state(state_file=\"{HOSTILE}\")"), "{out:?}");
    assert!(why.iter().any(|w| w == "the model type d_state (reads a file)"), "{why:?}");
    // the allowed base model and the rest of the deck are unchanged
    assert_eq!(out[2], lines[2], "{out:?}");
    assert_eq!(out[5], lines[5], "{out:?}");
}

#[test]
fn an_include_line_after_two_backslashes_is_refused_before_ngspice_sees_it() {
    bs_ngspice::require_ngspice!();
    let dir = case_dir("include");
    let deck = include_deck();
    std::fs::write(dir.join("deck.net"), &deck).unwrap();
    std::fs::write(dir.join("inc.cir"), INCLUDED).unwrap();
    let filtered = run_child(&dir, false);
    let filtered_marker = marker_written(&dir, MARKER);
    let raw = run_child(&dir, true);
    let raw_marker = marker_written(&dir, MARKER);
    let _ = std::fs::remove_dir_all(&dir);
    eprintln!(
        "deck_join include: filtered {} (marker {filtered_marker}); raw control {} (marker {raw_marker})",
        load_line(&filtered),
        load_line(&raw),
    );
    // the control: without the filter ngspice reads the included file, its elements and its `.control` command
    assert!(raw_marker, "with the filter off the include file's command did not run, so the check proves nothing\n{raw}");
    assert!(raw.to_ascii_lowercase().contains("v9 z 0 3.21"), "with the filter off the include file's elements are not in ngspice's listing\n{raw}");
    // the run under test: the include line and the `\\` line before it were left out, so nothing of the file reached it
    assert!(!filtered_marker, "the `.include` line after a `\\\\` line reached ngspice and read its file\n{filtered}");
    assert!(!filtered.to_ascii_lowercase().contains("v9 z 0 3.21"), "the include file's elements reached ngspice\n{filtered}");
    // the filter itself: the `\\` line and the include line are left out, nothing else
    let lines: Vec<&str> = deck.lines().collect();
    let (out, n, why) = bs_ngspice::deck_allow::filter(&lines);
    assert_eq!(n, 2, "the filter left {n} line(s) out: {out:?} {why:?}");
    assert_eq!(out[2], "* left out: R1 a 0 1k\\\\", "{out:?}");
    assert_eq!(out[3], "* left out: .include inc.cir", "{out:?}");
}

#[test]
fn unicode_whitespace_after_two_backslashes_is_refused_before_ngspice_sees_it() {
    bs_ngspice::require_ngspice!();
    for ws in ['\u{a0}', '\u{2028}'] {
        let dir = case_dir("unicode");
        std::fs::write(dir.join(HOSTILE), "0 0s 0 -> 0\n0 0s 1 -> 0\n").unwrap();
        let deck = unicode_deck(ws);
        std::fs::write(dir.join("deck.net"), &deck).unwrap();
        let filtered = run_child(&dir, false);
        let raw = run_child(&dir, true);
        let _ = std::fs::remove_dir_all(&dir);
        eprintln!(
            "deck_join unicode U+{:04X}: filtered {}; raw control {}",
            ws as u32,
            load_line(&filtered),
            load_line(&raw),
        );
        // the control: without the filter ngspice reads the `d_state` model as its own card, with the outside table
        assert!(raw.contains("hostile_seen=true"), "U+{:04X}: with the filter off the check saw nothing, so it proves nothing\n{raw}", ws as u32);
        // the run under test: the model card and the `\\` line before it were left out, so the model never reached it
        assert!(filtered.contains("CHILD load="), "U+{:04X}: the filtered child did not get as far as loading the deck\n{filtered}", ws as u32);
        assert!(!filtered.contains("hostile_seen=true"), "U+{:04X}: the `d_state` model after `\\\\` and unicode whitespace reached ngspice\n{filtered}", ws as u32);
        // the filter itself: the `\\` line and the model line are left out, nothing else
        let lines: Vec<&str> = deck.lines().collect();
        let (out, n, why) = bs_ngspice::deck_allow::filter(&lines);
        assert_eq!(n, 2, "U+{:04X}: the filter left {n} line(s) out: {out:?} {why:?}", ws as u32);
        assert_eq!(out[2], "* left out: .model tab2 d_state(state_file=\"sech1_hostile.txt\")", "U+{:04X}: {out:?}", ws as u32);
    }
}

#[test]
fn a_script_title_after_a_blank_line_is_refused_before_ngspice_sees_it() {
    bs_ngspice::require_ngspice!();
    // every first line blank with whitespace C `isspace` knows: ngspice skips it and runs the deck as a script
    for first in ["", " ", "\t", "\u{b}", "\u{c}", "\r"] {
        let dir = case_dir("script");
        let deck = script_deck(if first == "\r" { "\r\r" } else { first });
        std::fs::write(dir.join("deck.net"), &deck).unwrap();
        let filtered = run_child(&dir, false);
        let filtered_marker = marker_written(&dir, SCRIPT_MARKER);
        let raw = run_child(&dir, true);
        let raw_marker = marker_written(&dir, SCRIPT_MARKER);
        let _ = std::fs::remove_dir_all(&dir);
        eprintln!(
            "deck_join script {first:?}: filtered {} (marker {filtered_marker}); raw control {} (marker {raw_marker})",
            load_line(&filtered),
            load_line(&raw),
        );
        // the control: without the filter ngspice runs the deck as a script and the command writes the marker
        assert!(raw_marker, "{first:?}: with the filter off the script did not run, so the check proves nothing\n{raw}");
        // the run under test: the `*ng_script` title was left out, so the command after it never ran
        assert!(filtered.contains("CHILD load="), "{first:?}: the filtered child did not get as far as loading the deck\n{filtered}");
        assert!(!filtered_marker, "{first:?}: the `*ng_script` title after a blank line reached ngspice and ran a command\n{filtered}");
        // the filter itself: the script line is left out, nothing else
        let lines: Vec<&str> = deck.lines().collect();
        let (out, n, why) = bs_ngspice::deck_allow::filter(&lines);
        assert_eq!(n, 1, "{first:?}: the filter left {n} line(s) out: {out:?} {why:?}");
        assert_eq!(out[1], "* left out: *ng_script", "{first:?}: {out:?}");
    }
}

#[test]
fn a_state_file_parameter_with_unicode_whitespace_is_refused_before_ngspice_sees_it() {
    bs_ngspice::require_ngspice!();
    let dir = case_dir("state-nbsp");
    let (own_path, own) = own_table("state_nbsp");
    let deck = dstate_nbsp_deck(&own);
    std::fs::write(dir.join("deck.net"), &deck).unwrap();
    let filtered = run_child(&dir, false);
    let raw = run_child(&dir, true);
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_file(&own_path);
    eprintln!("deck_join state_file NBSP: filtered {}; raw control {}", load_line(&filtered), load_line(&raw));
    // the control: without the filter the d_state model is created (`listing e` shows the parameter ngspice ignored)
    assert!(
        raw.contains("dstate_param_seen=true"),
        "with the filter off the malformed card created no model, so the check proves nothing\n{raw}"
    );
    // the run under test: the model card was left out, so the refused type never reached ngspice
    assert!(filtered.contains("CHILD load="), "the filtered child did not get as far as loading the deck\n{filtered}");
    assert!(
        filtered.contains("dstate_param_seen=false"),
        "the d_state card with `state_file<U+00A0>=` reached ngspice\n{filtered}"
    );
    // the filter itself: the model line is left out, nothing else
    let lines: Vec<&str> = deck.lines().collect();
    let (out, n, why) = bs_ngspice::deck_allow::filter(&lines);
    assert_eq!(n, 1, "the filter left {n} line(s) out: {out:?} {why:?}");
    assert_eq!(out[2], format!("* left out: {}", lines[2]), "{out:?}");
}
