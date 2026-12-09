//! The cards of a circuit or model file deck that may reach ngspice: an allowlist (item 2.1).
//!
//! A deck is built from a circuit file and vendor model files, which come from other people. Only what is on the lists
//! below reaches ngspice; every other line becomes a comment (`* left out: <line>`) and its reason goes into the run's
//! warning. The lists are pinned by the tests at the end of this file and by `tests/deck_allowlist.rs`, which also fails
//! when ngspice offers a device or code model that is on neither the allowed nor the refused list: a new card, option or
//! model type reaches ngspice only after someone reviewed it and added it here.
//!
//! The title line - the first line that is not blank with whitespace C `isspace` knows, since ngspice skips blank
//! lines before it - is free text, but not `*ng_script` (ngspice runs the deck as a script) and not a dot card the
//! lists below leave out (ngspice still reads an `.include` or `.lib` file named on it). A `*ng_script` after a real
//! title is a comment: the title position is what triggers the script.
//!
//! What may pass, after the title line:
//! - blank lines and comments (`*`, `;`), but not `*#` lines (ngspice runs them as commands);
//! - element cards: a first character that is an ASCII letter (R, C, Q, X, A ...), but not one with a word of
//!   [`QUOTED_STOP_WORDS`] in a double-quoted text (ngspice stops on it);
//! - the dot cards in [`DOT_CARDS`] (exact first word, any case); `.ends` with anything after it; a bare `.lib`;
//! - in `.model` cards, only the types in [`MODEL_TYPES`]; [`REFUSED_MODEL_TYPES`] are the reviewed refusals
//!   (XSPICE code models and numerical devices that read or write files, start programs or load libraries), but a
//!   `d_state` model passes when its table is one BetterSPICE's deck builder placed in its own state folder
//!   ([`own_state_file`]) and it has only the d_state parameters;
//! - in `.options` cards, only the names in [`OPTIONS`].
//!
//! A card and its joined lines are judged as one: its `+` continuation lines (comment lines between them included)
//! and, as ngspice 47 does, a line ending in two backslashes (`\\`) joined with the next non-blank physical line (the
//! two are removed and one space inserted; repeated while the joined text still ends in `\\`). Only the whitespace C
//! `isspace` knows counts there (space, tab, newline, vertical tab, form feed, carriage return), as it does for
//! ngspice: a line whose two backslashes are followed by any other Unicode whitespace character is left out, since
//! ngspice keeps that character and the backslashes inside the card and reads the next line as a card of its own. The
//! same set splits the words and parameters of a card ([`c_words`]): another Unicode whitespace character is part of
//! the word for ngspice, so a `state_file<U+00A0>=` is no `state_file` parameter and such a card is left out. The
//! title line, comments and `.include` / `.lib` cards are not joined. Every physical line of a joined card gets the
//! card's verdict, so a refused model type or option carried on a joined line is left out too. A join that would
//! swallow a comment, a `*#` command line, the `.end` card (in any spelling), an `.include` / `.inc` / `.lib` card, a
//! line starting with whitespace ngspice does not treat as space, or the end of the deck is refused rather than
//! guessed. `.control` ... `.endc` blocks, a `*ng_script` title line and `.include` / `.inc` / `.lib <file>` never
//! pass.

/// Dot cards that may reach ngspice (lower case, the whole first word). `.model` and `.options` are checked further.
pub const DOT_CARDS: &[&str] = &[
    // structure
    ".subckt", ".ends", ".end", ".model", ".param", ".params", ".func", ".function", ".global", ".title", ".endl",
    ".if", ".elseif", ".else", ".endif", ".csparam",
    // conditions and options
    ".options", ".option", ".opt", ".temp", ".ic", ".nodeset",
    // analyses
    ".op", ".dc", ".ac", ".tran", ".noise", ".tf", ".sens", ".pz", ".disto", ".sp", ".pss", ".four",
    // results (nothing is written to a file in shared mode)
    ".save", ".print", ".plot", ".probe", ".width", ".meas", ".measure",
];

/// `.model` types that may reach ngspice (lower case): the built-in devices and the XSPICE code models that only
/// compute. ngspice resolves a model type to a built-in device or to a code model its spinit loaded (`devhelp` lists
/// both); a type on neither list is left out.
pub const MODEL_TYPES: &[&str] = &[
    // built-in devices
    "r", "res", "c", "cap", "l", "ind", "sw", "csw", "vswitch", "iswitch", "urc", "ltra", "txl", "cpl",
    "d", "npn", "pnp", "lpnp", "njf", "pjf", "nmf", "pmf", "nhfet", "phfet", "nmos", "pmos", "vdmos",
    // PSpice-style "a kind of" another model (the model it names is a card of its own)
    "ako",
    // PSpice digital timing and I/O models (ngspice turns U devices into the digital code models below)
    "ugate", "utgate", "ueff", "ugff", "udly", "uio",
    // XSPICE code models: spice2poly.cm, analog.cm
    "spice2poly", "climit", "divide", "d_dt", "gain", "hyst", "ilimit", "int", "limit", "mult", "multi_input_pwl",
    "oneshot", "pwl", "sine", "slew", "square", "summer", "xfer", "s_xfer", "triangle", "delay", "pwlts", "astate",
    "ota",
    // digital.cm
    "adc_bridge", "dac_bridge", "bidi_bridge", "d_and", "d_buffer", "d_dff", "d_dlatch", "d_fdiv", "d_genlut",
    "d_inverter", "d_jkff", "d_lut", "d_nand", "d_nor", "d_open_c", "d_open_e", "d_or", "d_osc", "d_pulldown",
    "d_pullup", "d_pwm", "d_ram", "d_srff", "d_srlatch", "d_tff", "d_tristate", "d_xnor", "d_xor",
    // xtradev.cm
    "aswitch", "capacitoric", "cmeter", "core", "inductoric", "lcouple", "lmeter", "potentiometer", "zener",
    "memristor", "sidiode", "pswitch", "seegen",
    // xtraevt.cm
    "d_to_real", "real_delay", "real_gain", "real_to_v",
];

/// Model types ngspice has that never reach it from a circuit or model file, with the reason shown in the warning.
pub const REFUSED_MODEL_TYPES: &[(&str, &str)] = &[
    ("filesource", "reads a file"),
    ("d_source", "reads a file"),
    ("d_state", "reads a file"),
    ("table2d", "reads a file"),
    ("table3d", "reads a file"),
    ("d_process", "starts a program"),
    ("d_cosim", "loads a library"),
    ("numd", "reads and writes files"),
    ("numd2", "reads and writes files"),
    ("nbjt", "reads and writes files"),
    ("nbjt2", "reads and writes files"),
    ("numos", "reads and writes files"),
];

/// `.options` names that may reach ngspice (lower case): the simulator options of ngspice's option table and the
/// front-end ones the manual lists for netlists.
pub const OPTIONS: &[&str] = &[
    // tolerances and iteration
    "abstol", "reltol", "vntol", "chgtol", "trtol", "pivtol", "pivrel", "gmin", "gshunt", "gminsteps", "gminfactor",
    "srcsteps", "itl1", "itl2", "itl3", "itl4", "itl5", "itl6", "noopiter", "oldlimit", "nodedamping", "absdv", "reldv",
    "epsmin", "ltereltol", "lteabstol", "ltetrtol", "newtrunc", "xmu", "maxord", "method", "minbreak", "bypass",
    "ramptime", "convlimit", "convstep", "convabsstep", "autopartial", "maxopalter", "maxevtiter", "noopalter",
    // circuit
    "temp", "tnom", "rshunt", "cshunt", "rseries", "scale", "defm", "defl", "defw", "defad", "defas", "badmos3",
    "trytocompact", "try_tocompact", "copynodesets", "keepopinfo", "noopac", "savecurrents", "indverbosity",
    // solver
    "sparse", "klu", "klu_memgrow_factor",
    // listing and limits
    "acct", "noacct", "list", "nomod", "nopage", "node", "opts", "numdgt", "cptime", "limtim", "limpts", "lvlcod",
    "lvltim", "interp", "noinit", "norefvalue", "warn", "maxwarns", "seed", "seedinfo", "autostop",
];

/// The whitespace ngspice itself treats as space in a deck: C `isspace` (space, tab, newline, vertical tab, form feed,
/// carriage return). Rust's `trim` and `split_whitespace` also take the other Unicode White_Space characters (U+00A0,
/// U+2028, ...), which ngspice keeps inside a card; its `\\` join test, the text it joins and its blank-line skipping
/// use this set only. `lib.rs`'s `has_element` uses it for the same reason.
pub(crate) fn is_c_space(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\u{b}' | '\u{c}' | '\r')
}

fn trim_start_c_space(s: &str) -> &str {
    s.trim_start_matches(is_c_space)
}

fn trim_end_c_space(s: &str) -> &str {
    s.trim_end_matches(is_c_space)
}

fn trim_c_space(s: &str) -> &str {
    trim_end_c_space(trim_start_c_space(s))
}

/// The words of a card as ngspice splits them: at whitespace C `isspace` knows only. Any other Unicode whitespace
/// character (U+00A0, U+2028, ...) is part of a word for ngspice, so it is no separator here either:
/// `state_file<U+00A0>="..."` is an unknown parameter to ngspice, not a `state_file`.
fn c_words(s: &str) -> impl Iterator<Item = &str> {
    s.split(is_c_space).filter(|w| !w.is_empty())
}

/// The deck with every line that is not on the lists turned into a comment (`* left out: <line>`, one line for one,
/// so ngspice's line numbers still match), how many lines that was, and the reasons in the order first met (each once).
pub fn filter<S: AsRef<str>>(lines: &[S]) -> (Vec<String>, usize, Vec<String>) {
    let n = lines.len();
    let mut verdict: Vec<Option<String>> = vec![None; n];
    let mut block = false;
    // the card being read: the physical lines it holds and its joined text
    let mut card: Vec<usize> = Vec::new();
    let mut text = String::new();
    let mut include_card = false;
    let flush = |card: &mut Vec<usize>, text: &mut String, verdict: &mut Vec<Option<String>>| {
        if let Some(why) = card_verdict(text) {
            for &i in card.iter() {
                verdict[i] = Some(why.clone());
            }
        }
        card.clear();
        text.clear();
    };
    let mut i = 0;
    let mut title_done = false;
    while i < n {
        let l = lines[i].as_ref();
        let t = trim_start_c_space(l);
        let low = t.to_ascii_lowercase();
        let first = c_words(&low).next().unwrap_or("");
        if block {
            block = !low.starts_with(".endc");
            verdict[i] = Some("a .control block".into());
            i += 1;
            continue;
        }
        if !title_done {
            // ngspice skips the blank lines (whitespace C isspace knows) before the title and takes the first other
            // line as the title. That line is free text, but ngspice still reads `.include` and `.lib` files named on
            // it, so a title that starts like a dot card is judged as one, and `*ng_script` there makes ngspice run the
            // deck as a script. A `*ng_script` after a real title is only a comment. ngspice joins neither `\\` nor
            // `+` on the title line.
            if t.is_empty() {
                i += 1;
                continue;
            }
            if low.starts_with("*ng_script") {
                verdict[i] = Some("an ngspice script".into());
            } else if t.starts_with('.') {
                verdict[i] = card_verdict(trim_end_c_space(t));
            }
            title_done = true;
            i += 1;
            continue;
        }
        if t.is_empty() || (t.starts_with('*') && !t.starts_with("*#")) || t.starts_with(';') {
            i += 1;
            continue; // a comment: also between a card and its continuation lines
        }
        if t.starts_with("*#") {
            verdict[i] = Some("a *# command line".into());
            i += 1;
            continue;
        }
        if let Some(rest) = t.strip_prefix('+') {
            if card.is_empty() {
                verdict[i] = Some("a continuation line without a card".into());
                i += 1;
                continue;
            }
            card.push(i);
            text.push(' ');
            text.push_str(trim_c_space(rest));
        } else {
            flush(&mut card, &mut text, &mut verdict);
            if low.starts_with(".control") {
                block = true;
                verdict[i] = Some("a .control block".into());
                i += 1;
                continue;
            }
            include_card = is_include_card(first);
            card.push(i);
            text.push_str(trim_end_c_space(t));
        }
        i += 1;
        if !include_card {
            i = join_backslashes(lines, i, &mut card, &mut text, &mut verdict);
        }
    }
    flush(&mut card, &mut text, &mut verdict);
    let mut out = Vec::with_capacity(n);
    let mut why: Vec<String> = Vec::new();
    let mut count = 0;
    for (l, v) in lines.iter().zip(verdict) {
        let l = l.as_ref();
        match v {
            Some(w) => {
                count += 1;
                out.push(format!("* left out: {l}"));
                if !why.contains(&w) {
                    why.push(w);
                }
            }
            None => out.push(l.to_string()),
        }
    }
    (out, count, why)
}

/// `.include` / `.inc` / `.lib` (the first word of a card, lower case). ngspice's include handler reads the file named
/// on the raw physical line, so a `\\` at the end of such a card does not join the line after it; [`filter`] keeps the
/// flag for that. The other direction is [`join_next`]'s: an include card cannot be the line a `\\` line joins either,
/// since ngspice still reads its file as soon as it reads that line.
fn is_include_card(first: &str) -> bool {
    first.starts_with(".inc") || first.starts_with(".lib")
}

/// The deck's end card: `.end` as the first word, also when a comment is attached to that word (`.end;x`, `.end$x`),
/// which ngspice joins into the card the way it does a plain `.end`. `.ends` closes a subcircuit, not the deck, so it
/// is not one.
fn is_end_card(first: &str) -> bool {
    first.strip_prefix(".end").is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_alphanumeric()))
}

/// The non-blank physical line a card ending in `\\` would join next: ngspice skips blank lines between them, a blank
/// line being one of whitespace C `isspace` knows only. A comment, a `*#` command line, the deck's `.end` card (in any
/// spelling) and an `.include` / `.inc` / `.lib` card are not joined - the first three land inside the card as text,
/// and ngspice reads the include file as soon as it reads that line - and neither is nothing at the end of the deck or
/// a line that starts with whitespace ngspice does not treat as space: that line is no card to join, so the filter
/// judges it on its own. `Err` says why, for the warning.
fn join_next<S: AsRef<str>>(lines: &[S], from: usize) -> Result<usize, &'static str> {
    for (j, l) in lines.iter().enumerate().skip(from) {
        let t = trim_start_c_space(l.as_ref());
        if t.is_empty() {
            continue;
        }
        if t.starts_with('*') {
            return Err(if t.starts_with("*#") {
                "a line ending in two backslashes before a *# command line (ngspice joins it into the card)"
            } else {
                "a line ending in two backslashes before a comment (ngspice joins the comment into the card)"
            });
        }
        if t.starts_with(';') {
            return Err("a line ending in two backslashes before a comment (ngspice joins the comment into the card)");
        }
        let low = t.to_ascii_lowercase();
        let first = c_words(&low).next().unwrap_or("");
        if is_end_card(first) {
            return Err("a line ending in two backslashes before .end (ngspice joins the end card into the card)");
        }
        if is_include_card(first) {
            return Err("a line ending in two backslashes before an .include or .lib file (ngspice reads the file, off the card)");
        }
        if t.starts_with(|c: char| c.is_whitespace()) {
            return Err("a line ending in two backslashes before whitespace ngspice does not treat as space (that line is no card to join)");
        }
        return Ok(j);
    }
    Err("a line ending in two backslashes at the end of the deck")
}

/// Two backslashes and then only whitespace C `isspace` does not know (U+00A0, U+2028, ...): ngspice strips only its
/// own whitespace before its `\\` test, so it does not join there and the two backslashes stay inside the card. The
/// card's text is then not the one its author wrote, so the filter leaves the card out rather than judge it.
fn backslashes_then_unicode_space(text: &str) -> bool {
    let end = trim_end_c_space(text);
    let trimmed = end.trim_end();
    trimmed.len() < end.len() && trimmed.ends_with("\\\\")
}

/// ngspice 47 joins a line that ends in two backslashes with the next non-blank physical line: the two are removed and
/// one space inserted, and the join repeats while the appended line ends in `\\` too. Add every physical line it would
/// take to the card and return the next index to read. Where the join would swallow a comment, a `*#` command line,
/// the `.end` card, an `.include` / `.lib` card, a line that is no card or the end of the deck, or where the text would
/// end in two backslashes and whitespace ngspice does not treat as space, leave the whole card out rather than guess
/// what the user meant, and return the index of the first line after the card (the ambiguous line is judged on its
/// own).
fn join_backslashes<S: AsRef<str>>(
    lines: &[S],
    mut at: usize,
    card: &mut Vec<usize>,
    text: &mut String,
    verdict: &mut [Option<String>],
) -> usize {
    loop {
        let why = if backslashes_then_unicode_space(text) {
            Some("a line with two backslashes and whitespace ngspice does not treat as space (ngspice keeps the backslashes in the card)")
        } else if text.ends_with("\\\\") {
            None
        } else {
            return at;
        };
        if let Some(why) = why {
            for &k in card.iter() {
                verdict[k] = Some(why.to_string());
            }
            card.clear();
            text.clear();
            return at;
        }
        text.truncate(text.len() - 2);
        match join_next(lines, at) {
            Ok(j) => {
                text.push(' ');
                text.push_str(trim_c_space(lines[j].as_ref()));
                card.push(j);
                at = j + 1;
            }
            Err(why) => {
                for &k in card.iter() {
                    verdict[k] = Some(why.to_string());
                }
                card.clear();
                text.clear();
                return at;
            }
        }
    }
}

/// Why a card (its continuation lines joined) may not reach ngspice, or `None` when it may.
fn card_verdict(text: &str) -> Option<String> {
    let Some(c) = text.chars().next() else { return None };
    if c.is_ascii_alphabetic() {
        // an element card
        if let Some(w) = quoted_stop_word(text) {
            return Some(format!("an element card with {w} in quotes (it stops ngspice)"));
        }
        return None;
    }
    if c != '.' {
        return Some("a line that is not a card".into());
    }
    let low = text.to_ascii_lowercase();
    let mut words = c_words(&low);
    let first = words.next().unwrap_or("");
    let more = words.next().is_some();
    if first.starts_with(".inc") || (first.starts_with(".lib") && (more || first.len() > 4)) {
        return Some("an .include or .lib file".into());
    }
    if first.starts_with(".ends") || (first == ".lib" && !more) {
        return None;
    }
    if !DOT_CARDS.contains(&first) {
        return Some(format!("the card {first}"));
    }
    match first {
        ".model" => model_verdict(&low, text),
        ".options" | ".option" | ".opt" => options_verdict(&low[first.len()..]),
        _ => None,
    }
}

/// Words that ngspice 47's LTspice / PSpice compatibility rewrites inside a double-quoted text on an element card, and
/// then stops on: the session "cannot recover and awaits to be reset", or the process ends (U, URC and X cards; a
/// stimulus file in a temp folder, `FILE="C:/Temp/x.stm"`, is enough). Case does not matter.
pub const QUOTED_STOP_WORDS: &[&str] = &["temp", "temper", "vt"];

/// The first word of [`QUOTED_STOP_WORDS`] that stands as a word of its own (letters, digits and `_` around it end
/// it) inside a double-quoted text of the card, an unclosed quote running to the end.
fn quoted_stop_word(text: &str) -> Option<&'static str> {
    text.split('"').skip(1).step_by(2).find_map(|q| {
        q.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .find_map(|w| QUOTED_STOP_WORDS.iter().copied().find(|s| w.eq_ignore_ascii_case(s)))
    })
}

/// `.model <name> <type>[(...)]`: the type must be on [`MODEL_TYPES`]. A `state_file` anywhere on the card (an `ako:`
/// copy of a d_state model too) must name a table in BetterSPICE's own state folder ([`state_verdict`]).
fn model_verdict(low: &str, text: &str) -> Option<String> {
    let verdict = model_type_verdict(low);
    let d_state = verdict.as_deref() == Some(D_STATE_REFUSED);
    if d_state || low.contains("state_file") {
        return state_verdict(low, text, d_state).or(if d_state { None } else { verdict });
    }
    verdict
}

/// The reason a d_state model is left out ([`REFUSED_MODEL_TYPES`]).
const D_STATE_REFUSED: &str = "the model type d_state (reads a file)";

/// The parameters of ngspice's d_state code model; only `state_file` names a file.
const D_STATE_PARAMS: &[&str] = &["clk_delay", "reset_delay", "state_file", "reset_state", "input_load", "clk_load", "reset_load"];

/// The folder name under which BetterSPICE's deck builder writes d_state tables (`bs_models::deck`).
pub const STATE_DIR: &str = "bspice-xspice-state";

/// The folders BetterSPICE's deck builder writes d_state tables to, in the order it tries them: the temp folder's
/// [`STATE_DIR`], and elsewhere than Windows also `~/.bspice`, /tmp and /var/tmp (for a temp folder ngspice cannot take
/// in a quoted path). The deck builder and this filter both use this list.
pub fn state_file_dirs() -> Vec<std::path::PathBuf> {
    let mut dirs = vec![std::env::temp_dir().join(STATE_DIR)];
    if !cfg!(windows) {
        if let Some(h) = std::env::var_os("HOME") {
            dirs.push(std::path::PathBuf::from(h).join(".bspice").join(STATE_DIR));
        }
        dirs.push(std::path::Path::new("/tmp").join(STATE_DIR));
        dirs.push(std::path::Path::new("/var/tmp").join(STATE_DIR));
    }
    dirs
}

/// True when `path` (a d_state `state_file` value) is a plain file name directly inside one of [`state_file_dirs`]:
/// never `..`, another folder or a relative name (ngspice reads those from its working folder). On Windows the folder
/// is compared without case, since the deck builder writes some of its words in capitals for ngspice.
pub fn own_state_file(path: &str) -> bool {
    let p = path.replace('\\', "/");
    let Some((dir, name)) = p.rsplit_once('/') else { return false };
    if name.is_empty() || name == "." || name == ".." || name.contains(':') || p.split('/').any(|s| s == "..") {
        return false;
    }
    state_file_dirs().iter().any(|d| {
        let d = d.to_string_lossy().replace('\\', "/");
        let d = d.trim_end_matches('/');
        if cfg!(windows) { d.eq_ignore_ascii_case(dir) } else { d == dir }
    })
}

/// A card with `state_file` on it: every `state_file` must be followed (`=` optional) by a double-quoted
/// [`own_state_file`], and a d_state card (`d_state`) may have no word outside quotes that is not one of its
/// [`D_STATE_PARAMS`] or a value. `None` when it may pass.
fn state_verdict(low: &str, text: &str, d_state: bool) -> Option<String> {
    let refused = || Some(D_STATE_REFUSED.to_string());
    let mut found = false;
    for (k, _) in low.match_indices("state_file") {
        // the words are split at C `isspace` only: U+00A0 between the name and `=` is part of the
        // word for ngspice, which then ignores the parameter and falls back to `state.txt` in its working folder.
        let rest = trim_start_c_space(&text[k + "state_file".len()..]);
        let rest = trim_start_c_space(rest.strip_prefix('=').unwrap_or(rest));
        let Some(q) = rest.strip_prefix('"') else { return refused() };
        let Some(end) = q.find('"') else { return refused() };
        if !own_state_file(&q[..end]) {
            return refused();
        }
        found = true;
    }
    if !d_state {
        return None;
    }
    if !found {
        return refused(); // ngspice's default table is state.txt in its working folder
    }
    // the words outside quotes after the type (`.model <name> [ako:<base>] d_state`): parameter names and values only
    let outside: String = low.split('"').step_by(2).collect::<Vec<_>>().join(" ");
    let words: Vec<&str> = outside.split(|c: char| is_c_space(c) || "=(),".contains(c)).filter(|w| !w.is_empty()).collect();
    let Some(ty) = words.iter().skip(2).position(|w| *w == "d_state") else { return refused() };
    for w in &words[ty + 3..] {
        let value = w.starts_with(|c: char| c.is_ascii_digit() || ".+-".contains(c));
        if !value && !D_STATE_PARAMS.contains(&w) {
            return refused();
        }
    }
    None
}

/// The type verdict of a `.model` card alone. The words are split at C `isspace` only, as ngspice splits them: any
/// other whitespace character is part of the word, so the card is not judged as the one its author wrote and is left
/// out.
fn model_type_verdict(low: &str) -> Option<String> {
    let rest = trim_start_c_space(&low[".model".len()..]);
    let after_name = rest.split_once(is_c_space).map(|(_, r)| trim_start_c_space(r)).unwrap_or("");
    let ty = word(after_name);
    if ty == "ako" {
        // `ako:<base> [type] (...)`: a type named after the base model is checked as well. Without a type of its own the
        // card stops the shipped ngspice 47 (an access violation while it loads), so it is refused: a vendor model
        // copied that way is expanded by bs-models into a model with a type.
        let rest = trim_start_c_space(&after_name[3..]);
        let rest = rest
            .strip_prefix(':')
            .map(|r| trim_start_c_space(r).trim_start_matches(|c: char| !is_c_space(c) && c != '('))
            .unwrap_or(rest);
        let also = word(trim_start_c_space(rest));
        if !also.is_empty() {
            return type_verdict(also);
        }
        return Some("an ako: model with no type (ngspice stops on it)".into());
    }
    type_verdict(ty)
}

fn type_verdict(ty: &str) -> Option<String> {
    if MODEL_TYPES.contains(&ty) {
        return None;
    }
    if let Some((_, why)) = REFUSED_MODEL_TYPES.iter().find(|(t, _)| *t == ty) {
        return Some(format!("the model type {ty} ({why})"));
    }
    if ty.is_empty() {
        return Some("a .model card without a type".into());
    }
    Some(format!("the model type {ty}"))
}

/// The leading run of letters, digits and `_`.
fn word(s: &str) -> &str {
    let end = s.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(s.len());
    &s[..end]
}

/// `.options a=1 b c = 2`: every name must be on [`OPTIONS`]. The words are split at C `isspace` only, as ngspice
/// splits them: a name glued to its `=` by another whitespace character is not the option the filter reads.
///
/// Joining the parts at `=` drops the space around it, which gives the names ngspice reads: text after a `=` is that
/// option's value (`.options reltol = sourcepath=x` is reltol with the value `sourcepath=x`; ngspice rejects that
/// string for reltol), not a name of its own, and text after a lone `=` later on the card is ignored
/// (`.options reltol=1e-3 = sourcepath=x` loads and leaves the rest alone). A refused name reaches ngspice as an
/// option only in a word of its own after the first pair (`.options reltol = 1e-3 sourcepath=x`), and that shape is
/// refused. `tests/deck_allow_classes.rs` pins the verdicts.
fn options_verdict(rest: &str) -> Option<String> {
    let mut joined = String::with_capacity(rest.len());
    for part in rest.split('=') {
        if !joined.is_empty() {
            joined.truncate(trim_end_c_space(&joined).len());
            joined.push('=');
            joined.push_str(trim_start_c_space(part));
        } else {
            joined.push_str(part);
        }
    }
    for w in c_words(&joined) {
        let name = w.split('=').next().unwrap_or("");
        if !OPTIONS.contains(&name) {
            return Some(format!("the option {name}"));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kept(deck: &[&str]) -> Vec<bool> {
        filter(deck).0.iter().map(|l| !l.starts_with("* left out: ")).collect()
    }

    /// FNV-1a of the sorted names joined by commas.
    fn pin(names: &[&str]) -> (usize, u64) {
        let mut s = names.to_vec();
        s.sort_unstable();
        let h = s.join(",").bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3));
        (s.len(), h)
    }

    /// The lists are pinned: a card, option or model type added, taken away or swapped fails here until the change
    /// is reviewed (it widens what a circuit or model file can make ngspice do) and the pin is updated with it.
    #[test]
    fn the_lists_are_pinned() {
        assert_eq!(pin(DOT_CARDS), (41, 0x6dc5_ae6a_a501_af82), "DOT_CARDS changed: review it, then update the pin");
        assert_eq!(pin(MODEL_TYPES), (103, 0x21eb_8266_afc3_f94d), "MODEL_TYPES changed: review it, then update the pin");
        let refused: Vec<&str> = REFUSED_MODEL_TYPES.iter().map(|(t, _)| *t).collect();
        assert_eq!(pin(&refused), (12, 0xe30c_e76f_2b93_cdf1), "REFUSED_MODEL_TYPES changed: review it, then update the pin");
        assert_eq!(pin(OPTIONS), (84, 0x1fc4_64df_13b4_fd82), "OPTIONS changed: review it, then update the pin");
        for (t, _) in REFUSED_MODEL_TYPES {
            assert!(!MODEL_TYPES.contains(t), "{t} is both allowed and refused");
        }
        for list in [DOT_CARDS, MODEL_TYPES, OPTIONS] {
            let mut s = list.to_vec();
            s.sort_unstable();
            s.dedup();
            assert_eq!(s.len(), list.len(), "a list holds a name twice");
            assert!(list.iter().all(|w| *w == w.to_ascii_lowercase()));
        }
    }

    #[test]
    fn a_plain_circuit_passes_whole() {
        let deck = [
            "* title .control is just text here",
            "V1 in 0 PULSE(0 5 0 1n 1n 5u 10u)",
            "R1 in out 1k ; comment",
            "* comment",
            "",
            ".subckt OPA in+ in- out",
            "E1 out 0 in+ in- 1e5",
            ".ends OPA",
            "X1 in out out OPA",
            ".model DX D(Is=1e-14",
            "* a comment between continuation lines",
            "+ Rs=0.1)",
            ".MODEL QN NPN (BF=100)",
            ".model buf d_buffer(rise_delay=1n fall_delay=1n)",
            ".model k2 ako:DX D(Is=2e-14)",
            ".param r=1k",
            ".options reltol=1e-4 method = gear noopiter",
            ".ic V(out)=0",
            ".tran 1u 1m",
            ".meas tran vmax MAX V(out)",
            ".end",
        ];
        let (out, n, why) = filter(&deck);
        assert_eq!((n, why.len()), (0, 0), "{why:?}");
        assert_eq!(out, deck);
    }

    /// Code models that read files (filesource, d_source, d_state, table2D, table3D) are left out like those that start
    /// programs, with the type on a continuation line and in a subcircuit too, and the reason names the type.
    #[test]
    fn code_models_that_read_files_are_left_out() {
        let deck = [
            "* t",
            ".model src filesource(file=\"C:/x.txt\" amploffset=[0])",
            ".subckt S a",
            ".model st",
            "* between",
            "+ D_STATE (state_file=\"//host/share/x\")",
            ".ends",
            ".model t2 table2D(file=\"x\")",
            ".model t3 TABLE3D (file=\"x\")",
            ".model ds d_source(input_file=\"x\")",
            ".model n1 numd level=1",
            "R1 a 0 1k",
        ];
        assert_eq!(kept(&deck), [true, false, true, false, true, false, true, false, false, false, false, true]);
        let why = filter(&deck).2;
        assert!(why.iter().any(|w| w == "the model type filesource (reads a file)"), "{why:?}");
        assert!(why.iter().any(|w| w == "the model type d_state (reads a file)"), "{why:?}");
        assert!(why.iter().any(|w| w.starts_with("the model type numd")), "{why:?}");
    }

    /// Item 2.10: a d_state table the deck builder placed in BetterSPICE's own state folder passes (vendor counters
    /// work); one anywhere else (an absolute path, `..`, a relative name, another folder) is still left out, and so
    /// is an unknown word on a d_state card or a `state_file` on an `ako:` copy that points outside.
    #[test]
    fn a_d_state_table_passes_only_from_the_own_state_folder() {
        let own = std::env::temp_dir().join(STATE_DIR).join("count4.txt").to_string_lossy().replace('\\', "/");
        let up = std::env::temp_dir().join(STATE_DIR).join("..").join("x.txt").to_string_lossy().replace('\\', "/");
        let beside = std::env::temp_dir().join("x.txt").to_string_lossy().replace('\\', "/");
        let ok = |card: &str| kept(&["* t", card]) == [true, true];
        assert!(ok(&format!(".model cnt4 d_state(state_file=\"{own}\" reset_delay=26n)")));
        assert!(ok(&format!(".model cnt4 D_STATE (STATE_FILE = \"{own}\" clk_delay=1n reset_state=0)")));
        assert!(ok(&format!(".model my_d_state ako:base d_state(state_file=\"{own}\")")));
        for bad in [
            format!(".model c d_state(state_file=\"{up}\")"),
            format!(".model c d_state(state_file=\"{beside}\")"),
            ".model c d_state(state_file=\"C:/Windows/win.ini\")".to_string(),
            ".model c d_state(state_file=\"/etc/passwd\")".to_string(),
            ".model c d_state(state_file=\"../../x.txt\")".to_string(),
            ".model c d_state(state_file=count4.txt)".to_string(),
            ".model c d_state(reset_delay=1n)".to_string(),
            format!(".model c d_state(state_file=\"{own}\" state_file=\"/etc/passwd\")"),
            format!(".model c d_state(state_file=\"{own}\" input_file=\"x\")"),
            format!(".model c d_state(state_file=\"{own}:x\")"),
            ".model c ako:b (state_file=\"/etc/passwd\")".to_string(),
        ] {
            assert!(!ok(&bad), "{bad}");
            assert_eq!(filter(&["* t", &bad]).2, ["the model type d_state (reads a file)"], "{bad}");
        }
        assert!(own_state_file(&own) && !own_state_file(&up) && !own_state_file(&beside) && !own_state_file("count4.txt"));
    }

    #[test]
    fn cards_options_and_types_not_on_the_lists_are_left_out() {
        let deck = [
            "* t",
            ".options reltol=1e-3 sourcepath=x",
            ".alter",
            ".modelx a d",
            ".model m nigbt",
            ".model m",
            ".model a ako:b filesource(file=\"x\")",
            "1R a 0 1",
            "+ R2 a 0 1",
            "# x",
            "R1 a 0 1",
        ];
        let (out, n, why) = filter(&deck);
        assert_eq!(n, 9, "{out:?}");
        assert_eq!(out[10], "R1 a 0 1");
        assert_eq!(out[0], "* t");
        for w in ["the option sourcepath", "the card .alter", "the card .modelx", "the model type nigbt", "a .model card without a type", "the model type filesource (reads a file)", "a line that is not a card"] {
            assert!(why.iter().any(|x| x == w), "{w}: {why:?}");
        }
    }

    /// `ako:` needs a type of its own: without one the shipped ngspice 47 stops while it loads the deck (an access
    /// violation), so the card is refused; with a type the type is checked as before.
    #[test]
    fn an_ako_model_without_a_type_is_left_out() {
        assert_eq!(kept(&["* t", ".model a ako:b"]), [true, false]);
        assert_eq!(kept(&["* t", ".model a AKO:B"]), [true, false]);
        assert_eq!(kept(&["* t", ".model a ako:"]), [true, false]);
        assert_eq!(kept(&["* t", ".model a ako:b d(is=1)"]), [true, true]);
        assert_eq!(filter(&["* t", ".model a ako:b"]).2, ["an ako: model with no type (ngspice stops on it)"]);
    }

    /// A quoted `temp`, `temper` or `vt` on an element card stops ngspice (tests/deck_quoted_temp.rs): the card is left
    /// out, a continuation line and an unclosed quote included. The words elsewhere, or inside a longer word, pass.
    #[test]
    fn element_cards_with_a_quoted_stop_word_are_left_out() {
        let deck = [
            "* t",
            "U1 FSTIM(1) $G_DPWR $G_DGND out IO_STD FILE=\"C:/Temp/stim.stm\"",
            "X1 a b SUB F=\"x\"",
            "+ G=\"(VT)\"",
            "X2 a b SUB F=\"x+temper",
            "X3 a b SUB F=\"a_temp_b\" G=\"1temp2\" H=temp",
            "B1 a 0 V=temp*1m",
            ".param s=\"x+temp+a\"",
            ".model lut d_lut(table_values=\"(temp)\")",
            "U2 in out 0 URCM L=10u",
        ];
        assert_eq!(kept(&deck), [true, false, false, false, false, true, true, true, true, true]);
        let why = filter(&deck).2;
        assert!(why.iter().any(|w| w == "an element card with temp in quotes (it stops ngspice)"), "{why:?}");
        assert!(why.iter().any(|w| w == "an element card with vt in quotes (it stops ngspice)"), "{why:?}");
    }

    #[test]
    fn scripts_and_included_files_are_left_out() {
        let deck = ["*#t", "R1 a 0 1k", ".CONTROL", "shell calc", " .endc", " *#shell calc", ".include x", ".INC x", ".lib x tt", ".lib\"x\"", ".lib", ".libfoo", ".endl", ".ENDSfoo"];
        assert_eq!(kept(&deck), [true, true, false, false, false, false, false, false, false, false, true, false, true, true]);
        assert_eq!(filter(&["*ng_script", "R1 a 0 1"]).1, 1);
    }
}
