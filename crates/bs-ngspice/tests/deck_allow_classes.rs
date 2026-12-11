//! The deck allowlist (`bs_ngspice::deck_allow`), class by class: every way the text of a circuit or model file reaches
//! ngspice (cards, dot cards, options, `.include` / `.lib`, element values, quoted texts, joined lines, comments, case,
//! the title line) and the filter's verdict for it. The first test needs no ngspice. The second runs each deck in real
//! ngspice, in a child process of its own (one that stops ngspice cannot hide the next), and checks that nothing in it
//! read a file or ran a command; the same deck with the filter off shows that the check would see it. The `\\` line
//! join class tests are here and the end-to-end check is `tests/deck_join.rs`.

use bs_ngspice::deck_allow::{filter, DOT_CARDS, OPTIONS, STATE_DIR};

/// The verdict for each line of a deck: true when it reaches ngspice as written.
fn kept(deck: &[&str]) -> Vec<bool> {
    filter(deck).0.iter().map(|l| !l.starts_with("* left out: ")).collect()
}

/// The verdict for one line after a title line.
fn passes(line: &str) -> bool {
    kept(&["* t", line])[1]
}

#[test]
fn every_class_gets_the_right_verdict() {
    // element cards: an ASCII letter first, any case; anything else is not a card
    for c in 'a'..='z' {
        assert!(passes(&format!("{c}1 a 0 1")), "{c}");
        assert!(passes(&format!("{}1 a 0 1", c.to_ascii_uppercase())), "{c}");
    }
    for l in ["1R a 0 1", "@ x", "$ x", "// x", "# x", "! x", "_x a 0 1", "\u{e9}1 a 0 1", "\u{feff}R1 a 0 1", "'x'", "{x}", "(x)"] {
        assert!(!passes(l), "{l:?}");
    }

    // dot cards: only those on the list (exact first word, any case)
    for d in DOT_CARDS {
        let l = match *d {
            ".model" => ".model m d".to_string(),
            ".options" | ".option" | ".opt" => format!("{d} reltol=1e-3"),
            _ => format!("{d} x"),
        };
        assert!(passes(&l), "{l}");
        assert!(passes(&l.to_ascii_uppercase()), "{l}");
    }
    for l in [".alter", ".step param r 1 2 1", ".wave x.wav 16 44k v(a)", ".backanno", ".shell calc", ".exec x", ".osdi x.osdi",
        ".spiceinit", ".save_all", ".tranx", ".modelx m d", ".OPTIONSx", ".", ".csparamx"] {
        assert!(!passes(l), "{l}");
    }

    // options: every name on the list, with or without spaces around `=`; any other name leaves the card out
    for o in OPTIONS {
        assert!(passes(&format!(".options {o}=1")), "{o}");
    }
    for l in [".options reltol = 1e-3 method=gear", ".OPTION RELTOL=1E-3", ".opt noopiter gmin = 1e-12"] {
        assert!(passes(l), "{l}");
    }
    for l in [".options sourcepath=x", ".options reltol=1e-3 ngdebug", ".options ngbehavior=kiltpsa", ".options reltol=\"1 sourcepath=x\"",
        ".options reltol=1e-3 ( sourcepath )", ".options noaskquit"] {
        assert!(!passes(l), "{l}");
    }

    // .include and .lib: never, in any spelling; a bare `.lib` and `.endl` are only markers
    for l in [".include x", ".INCLUDE x", ".inc x", ".Inc\tx", ".incfoo x", ".include\"x\"", ".lib x", ".lib x tt", ".LIB x", ".library x",
        ".lib\"x\"", ".lib\u{a0}x", ".libfoo", "  .include x", "\t.lib x"] {
        assert!(!passes(l), "{l:?}");
    }
    assert!(passes(".lib"));
    assert!(passes(".endl tt"));

    // model types: only those on the list, the type found the way ngspice finds it
    for l in [".model m d", ".model m D(Is=1e-14)", ".MODEL m NPN", ".model m d,filesource", ".model m d_buffer",
        ".model a ako:b d(is=1)"] {
        assert!(passes(l), "{l}");
    }
    for l in [".model m filesource(file=\"x\")", ".model m FileSource", ".model m d_source", ".model m d_state", ".model m table2d",
        ".model m TABLE3D", ".model m d_process", ".model m d_cosim", ".model m numd", ".model m nbjt2", ".model m numos",
        ".model m", ".model m \"filesource\"", ".model m (filesource)", ".model a ako:b filesource(file=\"x\")", ".model m=d filesource",
        ".model m nigbt",
        // `ako:` with no type of its own stops the shipped ngspice 47 while it loads the deck (an access violation)
        ".model a ako:b", ".model a AKO:B", ".model a ako:"] {
        assert!(!passes(l), "{l}");
    }

    // element values: a quoted temp, temper or vt (any case, as a word of its own, an unclosed quote too) stops
    // ngspice; elsewhere, inside a longer word or in single quotes these words pass
    for l in ["X1 a b S F=\"C:/Temp/x\"", "X1 a b S F=\"TEMPER\"", "U1 a b M F=\"(vt)\"", "X1 a b S F=\"x+temp", "X1 a b S F=\"x\" G=\"a temp\""] {
        assert!(!passes(l), "{l}");
    }
    for l in ["X1 a b S F=\"C:/Temps/x\"", "X1 a b S F=\"a_temp\"", "B1 a 0 V=temp*1m", "X1 a b S F='temp'", "X1 a b S F={temp}",
        ".param s=\"temp\"", ".subckt S a b params: f=\"C:/Temp/x\"", ".model l d_lut(table_values=\"temp\")",
        "V1 a 0 PWL file=\"x.txt\"", "R1 a 0 1k ; .include x", "R1 a 0 1k $ .control"] {
        assert!(passes(l), "{l}");
    }

    // joined lines: a card and its `+` lines are one card, comment and blank lines between them included
    assert_eq!(kept(&["* t", ".model m", "* c", "", "; c", "+ filesource(file=\"x\")", "R1 a 0 1"]), [true, false, true, true, true, false, true]);
    assert_eq!(kept(&["* t", ".options reltol=1e-3", "+ sourcepath=x"]), [true, false, false]);
    assert_eq!(kept(&["* t", "X1 a b S F=\"x\"", "  + G=\"temp\""]), [true, false, false]);
    assert_eq!(kept(&["* t", ".model m", "$ c", "+ d"]), [true, false, false, false], "a line that is no card ends the card before it");
    assert_eq!(kept(&["* t", "+ R1 a 0 1"]), [true, false], "a continuation line without a card");
    // a SINGLE backslash at the end of a line does not join it to the next one in ngspice: each line is judged alone.
    // (TWO backslashes do join: see the three tests after this one.)
    assert_eq!(kept(&["* t", ".model m d\\", "filesource(file=\"x\")"]), [true, true, true]);
    assert_eq!(kept(&["* t", ".model m \\", "filesource(file=\"x\")"]), [true, false, true]);

    // comments, scripts and command lines
    for l in ["* c", "*", ";c", "  * c", ""] {
        assert!(passes(l), "{l:?}");
    }
    for l in ["*#echo", " *# echo", "*#", ".control", ".CONTROL", " .control", ".controls", ".endc"] {
        assert!(!passes(l), "{l:?}");
    }
    assert_eq!(kept(&["* t", ".control", "R1 a 0 1", "* c", " .ENDC", "R2 a 0 1"]), [true, false, false, false, false, true]);
    // (the filter judges every line, `.end` or not: through Session::load_netlist the shipped ngspice 47 ignores
    // everything after the first `.end`, so these verdicts are the filter's contract, not a second circuit)
    assert_eq!(kept(&["* t", "R1 a 0 1", ".end", ".include x", "*ng_script", "*#echo"]), [true, true, true, false, true, false]);

    // the title line: free text, but not an ngspice script and not a card ngspice still runs there (it reads
    // `.include` and `.lib` files from the first line too)
    for t in ["* title", "a title with .include in it", "R1 a 0 1", "", "*#x", "TITLE .control"] {
        assert!(kept(&[t, "R1 a 0 1"])[0], "{t:?}");
    }
    for t in ["*ng_script", " *NG_SCRIPT", ".include x", "  .INC x", ".lib x", ".LIB x tt", ".model m filesource(file=\"x\")",
        ".options sourcepath=x", ".control"] {
        assert!(!kept(&[t, "R1 a 0 1"])[0], "{t:?}");
    }
    let (out, n, why) = filter(&[".include x", "R1 a 0 1"]);
    assert_eq!((out[0].as_str(), n), ("* left out: .include x", 1), "a left-out title is still a title line");
    assert!(why.iter().any(|w| w == "an .include or .lib file"), "{why:?}");
}

/// ngspice joins a line that starts with `+` (after any whitespace C `isspace` knows) to the card above it before it
/// reads the card. A card written on one physical line and the same card split with `+` continuation lines are one card
/// to the filter too: every physical line of it gets the same verdict, the reason is the same, and a refused card is
/// left out whole. The `\\` join has its own tests below.
#[test]
fn a_card_split_with_continuation_lines_is_judged_like_its_one_line_form() {
    let cases: &[(&str, &[&str])] = &[
        // element and dot cards that stay allowed: the continuation carries values or words of the same card
        ("V1 a 0 PULSE(0 5 0 1n 1n 5u 10u)", &["V1 a 0 PULSE(0 5", "+ 0 1n 1n 5u 10u)"]),
        (".model DX D(Is=1e-14 Rs=0.1)", &[".model DX", "+ D(Is=1e-14", "+ Rs=0.1)"]),
        (".options reltol=1e-4 method=gear", &[".options reltol=1e-4", "+ method=gear"]),
        (".param r=1k c=1u", &[".param r=1k", "   + c=1u"]),
        (".save v(out) v(in) i(v1)", &[".save v(out)", "+ v(in) i(v1)"]),
        (".subckt OPA in+ in- out", &[".subckt OPA in+", "+ in- out"]),
        // refused cards: a model type, an option name or a quoted stop word on the continuation line
        (".model m filesource(file=\"x\")", &[".model m", "+ filesource(file=\"x\")"]),
        (".options reltol=1e-3 sourcepath=x", &[".options reltol=1e-3", "+ sourcepath=x"]),
        ("X1 a b S F=\"(temp)\"", &["X1 a b S", "+ F=\"(temp)\""]),
        // the card is only a refused d_state model once its type is joined on from the line below
        (".model m d_state(state_file=\"x\")", &[".model m", "+ d_state(state_file=\"x\")"]),
    ];
    for (one, split) in cases {
        let mut deck_one: Vec<&str> = vec!["* t"];
        deck_one.push(one);
        let mut deck_split: Vec<&str> = vec!["* t"];
        deck_split.extend(split.iter().copied());
        let (out_one, n_one, why_one) = filter(&deck_one);
        let (out_split, n_split, why_split) = filter(&deck_split);
        let one_kept = out_one[1] == *one;
        // every physical line of the split card gets the one-line card's verdict, as written or as a left-out comment
        for (k, line) in split.iter().enumerate() {
            let got = &out_split[k + 1];
            if one_kept {
                assert_eq!(got, line, "{one}: line {k} of the split card changed");
            } else {
                assert_eq!(got, &format!("* left out: {line}"), "{one}: line {k} of the split card is not left out");
            }
        }
        assert_eq!(n_one, usize::from(!one_kept), "{one}: {out_one:?}");
        assert_eq!(n_split, if one_kept { 0 } else { split.len() }, "{one}: {out_split:?}");
        // the card is left out for the same reason (once), whether it is split or not
        assert_eq!(why_one, why_split, "{one}");
    }
    // the two forms of the same allowed deck reach ngspice as the same deck: `filter` keeps every line of both
    let one = filter(&["* t", ".model DX D(Is=1e-14 Rs=0.1)", ".tran 1u 1m"]).0;
    let split = filter(&["* t", ".model DX", "+ D(Is=1e-14", "+ Rs=0.1)", ".tran 1u 1m"]).0;
    assert_eq!(one.len(), 3);
    assert_eq!(split.len(), 5);
    assert_eq!(split[1], ".model DX");
    assert_eq!(split[2], "+ D(Is=1e-14");
    assert_eq!(split[3], "+ Rs=0.1)");
}

/// The `+` marker at the edges: a `+` inside a comment is comment text, a continuation line that is only the marker
/// adds nothing and the card goes on, leading C whitespace before the marker is still a continuation, and a CRLF deck
/// (line ends kept as the CR LF pair) is judged the same as the same deck with plain LF line ends.
#[test]
fn continuation_lines_at_the_edges_are_judged_like_ngspice_reads_them() {
    // `+` inside a comment line is text: nothing is joined and nothing is refused
    assert_eq!(kept(&["* t", "* + filesource(file=\"x\")", "R1 a 0 1"]), [true, true, true]);
    assert_eq!(kept(&["* t", "R1 a 0 1 ; + d_state(state_file=\"x\")"]), [true, true]);
    // a continuation line that is only the marker adds nothing; the next `+` line continues the same card
    assert_eq!(kept(&["* t", ".model m d(Is=1e-14", "+", "+ Rs=0.1)", "R1 a 0 1"]), [true, true, true, true, true]);
    assert_eq!(kept(&["* t", ".model m", "+", "+ filesource(file=\"x\")"]), [true, false, false, false]);
    // whitespace before the marker, and a comment or a blank line between the card and it
    assert_eq!(kept(&["* t", ".model m", "  + filesource(file=\"x\")"]), [true, false, false]);
    assert_eq!(kept(&["* t", ".model m", "\t+ d(Is=1e-14)"]), [true, true, true]);
    assert_eq!(kept(&["* t", ".model m", "", "* c", "+ filesource(file=\"x\")"]), [true, false, true, true, false]);
    // a `+` line with no card above it (the title is not one) is refused, not read as a card
    assert_eq!(kept(&["* t", "+ filesource(file=\"x\")", "R1 a 0 1"]), [true, false, true]);
    assert_eq!(filter(&["* t", "+ R1 a 0 1"]).2, ["a continuation line without a card"]);
    // a CRLF deck split at its LF, so the CR stays on each line: the marker is still found after the CR of the line
    // end, the card is judged the same, and every kept line is kept exactly as it came in
    let crlf = "* t\r\n.model m\r\n+ filesource(file=\"x\")\r\nR1 a 0 1\r\n.end\r\n";
    let lines: Vec<&str> = crlf.split_terminator('\n').collect();
    assert_eq!(lines.len(), 5);
    let (out, n, why) = filter(&lines);
    assert_eq!(n, 2, "{out:?}");
    assert_eq!(out[0], "* t\r", "a kept line is kept exactly as it came in");
    assert_eq!(out[1], "* left out: .model m\r");
    assert_eq!(out[2], "* left out: + filesource(file=\"x\")\r");
    assert_eq!(out[3], "R1 a 0 1\r");
    assert!(why.iter().any(|w| w.starts_with("the model type filesource")), "{why:?}");
    // `str::lines` strips the CR: same verdicts, and the same form of the deck
    let plain: Vec<&str> = crlf.lines().collect();
    assert_eq!(kept(&lines), kept(&plain));
    assert_eq!(filter(&lines).2, filter(&plain).2);
}

/// A refused `.options` name glued after a spaced `=` is the value of the option before it, not an option of its own,
/// so the filter passes it; a name in a word of its own is an option and is refused. The shipped ngspice 47 agrees:
/// `.options reltol = sourcepath=x` gives `reltol` the string `sourcepath=x` and rejects the deck ("bad type given for
/// option reltol"), and `.options reltol=1e-3 = sourcepath=x` loads and ignores the rest; in both, `sourcepath` stays
/// at its default (an `.options sourcepath=x` line of its own does not change it either). A `name=value` in a word of
/// its own after the first pair is a new option for ngspice (`.options reltol = 1e-3 sourcepath=x`), and exactly that
/// shape is refused here.
#[test]
fn an_options_name_glued_after_a_spaced_equals_is_a_value_not_an_option() {
    for line in [".options reltol = sourcepath=x", ".options reltol=1e-3 = sourcepath=x"] {
        assert!(passes(line), "{line}");
        assert_eq!(filter(&["* t", line]).1, 0, "{line}");
    }
    // the same position with `temp`, whose application is visible: ngspice does not apply it there either, so the
    // glued text is a value, not a hidden option
    assert!(passes(".options reltol = temp=100"));
    assert!(passes(".options reltol=1e-3 = temp=100"));
    // a word of its own after the first pair is a new option, and the refused name is caught there
    assert!(!passes(".options reltol = 1e-3 sourcepath=x"));
    assert_eq!(filter(&["* t", ".options reltol = 1e-3 sourcepath=x"]).2, ["the option sourcepath"]);
}

/// SECH1: ngspice 47 joins a line ending in two backslashes (`\\`) with the next physical line - the two backslashes
/// are removed and one space is inserted, blank lines between them are skipped, the join repeats while the joined
/// text still ends in `\\`, and a `+` line after a `\\` is plain text, not a continuation marker. The filter judges
/// the joined card; these are the forms its verdict can show.
#[test]
fn a_double_backslash_joins_the_next_line_like_ngspice() {
    // a card whose second physical line is no card by itself: kept only when the two are judged as one
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "1m"]), [true, true, true]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "0.1m"]), [true, true, true]);
    assert_eq!(kept(&["* t", "V1 a 0 PULSE(0 1\\\\", "0 1n 1n 5u 10u)"]), [true, true, true]);
    assert_eq!(kept(&["* t", ".model dm d\\\\", "(is=1e-14)"]), [true, true, true]);
    // trailing spaces after `\\`, and a blank line between the two (ngspice skips it)
    assert_eq!(kept(&["* t", ".tran 1u\\\\   ", "1m"]), [true, true, true]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "", "1m"]), [true, true, true, true]);
    // three backslashes: only the last two join, one backslash stays
    assert_eq!(kept(&["* t", ".tran 1u\\\\\\", "1m"]), [true, true, true]);
    // chained joins: the appended line ends in `\\` too
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "2m\\\\", "3m"]), [true, true, true, true]);
    // a `+` line ending in `\\` joins; after a `\\` line a `+` is plain text, so `.model m` has no type
    assert_eq!(kept(&["* t", ".model m d(Is=1e-14", "+ Rs=0.1\\\\", ")"]), [true, true, true, true]);
    assert_eq!(kept(&["* t", ".model m\\\\", "+ d(...)"]), [true, false, false], "a `+` after `\\\\` is literal text");
    // forms ngspice does not join: the title line, a comment line, an `.include`/`.lib` card
    assert_eq!(kept(&["* title\\\\", "R1 a 0 1"]), [true, true]);
    assert_eq!(kept(&["* t", "* comment\\\\", ".model m filesource(file=\"x\")"]), [true, true, false]);
    assert_eq!(kept(&["* t", ".include x\\\\", "R1 a 0 1"]), [true, false, true]);
    // a card on the line after a plain comment line joins as usual
    assert_eq!(kept(&["* t", "* a comment", ".tran 1u\\\\", "1m"]), [true, true, true, true]);
    // `.model`, `.options` and a quoted text that stay allowed across the join
    assert_eq!(kept(&["* t", ".model dm d(is=1e-14\\\\", "rs=0.1)"]), [true, true, true]);
    assert_eq!(kept(&["* t", ".options reltol=1e-3\\\\", "method=gear"]), [true, true, true]);
    assert_eq!(kept(&["* t", ".param s=\"ab\\\\", "cd\""]), [true, true, true]);
}

/// SECH1: an allowed card ending in `\\` must not carry a refused card into ngspice on the next physical line:
/// ngspice reads the two lines as one card, so the filter refuses the whole card. The first two cases are the two
/// bypass classes (a refused model type and a refused `.option` carried across).
#[test]
fn a_double_backslash_cannot_carry_a_refused_card_across() {
    // a refused model type after an allowed `.model a ako:b` line (the `d_state` shape: a model that reads a file)
    assert_eq!(kept(&["* t", ".model a ako:b\\\\", "d_state(state_file=\"x.txt\")"]), [true, false, false]);
    assert_eq!(kept(&["* t", ".model a ako:b\\\\", "filesource(file=\"x\")"]), [true, false, false]);
    let why = filter(&["* t", ".model a ako:b\\\\", "filesource(file=\"x\")"]).2;
    assert!(why.iter().any(|w| w.starts_with("the model type filesource")), "{why:?}");
    // a refused `.option` after an allowed `.options` line
    assert_eq!(kept(&["* t", ".options reltol=1e-3\\\\", "sourcepath=x"]), [true, false, false]);
    let why = filter(&["* t", ".options reltol=1e-3\\\\", "sourcepath=x"]).2;
    assert!(why.iter().any(|w| w == "the option sourcepath"), "{why:?}");
    // a quoted stop word completed across the join
    assert_eq!(kept(&["* t", "X1 a b S F=\"ab\\\\", "temp\""]), [true, false, false]);
    // the bypass shape: an allowed d_state base model, then an `ako:` copy whose refused type and outside state_file
    // are on the next physical line
    let own = std::env::temp_dir().join(STATE_DIR).join("own.txt").to_string_lossy().replace('\\', "/");
    let base_model = format!(".model tab d_state(state_file=\"{own}\")");
    let deck = ["* t", base_model.as_str(), ".model tab2 ako:tab\\\\", "d_state(state_file=\"hostile.txt\")", "R1 a 0 1"];
    assert_eq!(kept(&deck), [true, true, false, false, true]);
    let (out, n, why) = filter(&deck);
    assert_eq!(n, 2, "{out:?}");
    assert_eq!(out[2], "* left out: .model tab2 ako:tab\\\\", "{out:?}");
    assert_eq!(out[3], "* left out: d_state(state_file=\"hostile.txt\")", "{out:?}");
    assert!(why.iter().any(|w| w == "the model type d_state (reads a file)"), "{why:?}");
}

/// SECH1: where the join is ambiguous - a `\\` line followed by a comment (ngspice joins the comment's text into the
/// card), by the deck's `.end` (ngspice turns it into `*end` inside the card) or by the end of the deck - the filter
/// refuses the card rather than guess. The following line is judged on its own (a comment stays a comment, `.end`
/// stays the end card).
#[test]
fn an_ambiguous_double_backslash_join_is_refused() {
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "* a comment", "R1 a 0 1"]), [true, false, true, true]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "; a comment", "R1 a 0 1"]), [true, false, true, true]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "*#echo hi"]), [true, false, false]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "", "* c", "R1 a 0 1"]), [true, false, true, true, true]);
    assert_eq!(kept(&["* t", ".model m d\\\\", ".end"]), [true, false, true]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "2m\\\\", "* c"]), [true, false, false, true]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\\\", "* c"]), [true, false, true]);
    assert_eq!(kept(&["* t", ".model m d(Is=1e-14", "+ Rs=0.1\\\\", "* c", ")"]), [true, false, false, true, false]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\"]), [true, false]);
    assert_eq!(kept(&["* t", ".tran 1u\\\\", "", ""]), [true, false, true, true]);
    let why = filter(&["* t", ".tran 1u\\\\", "* c"]).2;
    assert!(why.iter().any(|w| w.contains("two backslashes")), "{why:?}");
    let why = filter(&["* t", ".tran 1u\\\\", ".end"]).2;
    assert!(why.iter().any(|w| w.contains(".end")), "{why:?}");
}

/// SECH1: an `.include` / `.inc` / `.lib` line after a `\\` line is never joined into the card before it. ngspice's
/// include handler reads the file named on that physical line as soon as it reads it, so the file would reach the
/// circuit without passing the allowlist at all. The card before it is refused (the join cannot be judged) and the
/// include line is judged on its own, where it is refused.
#[test]
fn an_include_line_is_never_joined_to_the_line_before_it() {
    // an element card, `.include`, `.lib` or `.inc`, also with an absolute path
    for inc in [".include inc_marker.cir", ".lib inc_marker.cir", ".inc inc_marker.cir", ".include D:/x/inc_marker.cir"] {
        let deck = ["* t", "R1 a 0 1k\\\\", inc, "R2 a 0 1k", ".op", ".end"];
        assert_eq!(kept(&deck), [true, false, false, true, true, true], "{inc}");
        let (out, n, why) = filter(&deck);
        assert_eq!(n, 2, "{inc}: {out:?}");
        assert_eq!(out[1], "* left out: R1 a 0 1k\\\\", "{inc}: {out:?}");
        assert_eq!(out[2], format!("* left out: {inc}"), "{inc}: {out:?}");
        assert!(why.iter().any(|w| w == "an .include or .lib file"), "{inc}: {why:?}");
    }
    // the `\\` is at the end of a `+` continuation line of the card
    assert_eq!(
        kept(&["* t", ".model m d", "+ Is=1e-14\\\\", ".include inc_marker.cir", "R1 a 0 1", ".op", ".end"]),
        [true, false, false, false, true, true, true],
    );
    // a model carrier, a quoted include name and a bare `.lib` marker: no join either
    assert_eq!(kept(&["* t", ".model m d\\\\", ".include \"inc_marker.cir\"", "R1 a 0 1"]), [true, false, false, true]);
    assert_eq!(kept(&["* t", ".model m d\\\\", ".lib", "R1 a 0 1"]), [true, false, true, true]);
    // the include card's own `\\` still does not join the line after it
    assert_eq!(kept(&["* t", ".include x\\\\", "R1 a 0 1"]), [true, false, true]);
}

/// SECH1: only the whitespace C `isspace` knows (space, tab, newline, vertical tab, form feed,
/// carriage return) counts for the `\\` join, for the text it appends and for the blank-line skip. ngspice keeps every
/// other Unicode whitespace character (U+00A0, U+2028, ...) inside the card, so it does not join there, and a line of
/// only such whitespace is not a blank line. Such a card is left out (its text is not the one its author wrote) and the
/// line after it is judged on its own.
#[test]
fn only_the_whitespace_ngspice_knows_is_joined_across() {
    // the ASCII whitespace C isspace knows still joins (spaces, tab, vertical tab, form feed, CR)
    for ws in [" ", "   ", "\t", "\u{b}", "\u{c}", "\r"] {
        let first = format!(".tran 1u\\\\{ws}");
        assert_eq!(kept(&["* t", &first, "1m"]), [true, true, true], "{ws:?}");
    }
    // the `ako:` copy on the line after `\\` + U+00A0 (as in the end-to-end test). The model line
    // is left out, so `tab2` is never created; the `d_state(...)` line alone is an element card (it names no model
    // type) and passes as every element card does, but it cannot bring the model back.
    assert_eq!(
        kept(&["* t", ".model tab2 ako:tab\\\\\u{a0}", "d_state(state_file=\"hostile.txt\")", "R1 a 0 1k"]),
        [true, false, true, true],
    );
    let deck = ["* t", "R1 a 0 1k\\\\\u{a0}", ".model tab2 d_state(state_file=\"hostile.txt\")", "R1 a 0 1k", ".op", ".end"];
    assert_eq!(kept(&deck), [true, false, false, true, true, true]);
    let why = filter(&deck).2;
    assert!(why.iter().any(|w| w == "the model type d_state (reads a file)"), "{why:?}");
    // `.include` after `\\` + U+00A0
    assert_eq!(kept(&["* t", "R1 a 0 1k\\\\\u{a0}", ".include inc_marker.cir", "R2 a 0 1k", ".op", ".end"]), [true, false, false, true, true, true]);
    // `.control` ... `.endc` after `\\` + U+00A0
    assert_eq!(
        kept(&["* t", "R1 a 0 1k\\\\\u{a0}", ".control", "shell echo C > m_ctl", ".endc", "R2 a 0 1k", ".op", ".end"]),
        [true, false, false, false, false, true, true, true],
    );
    // a line of only U+00A0 after `\\` is not blank, so it is not skipped: the card before it and the
    // line itself are left out, and the line after it (a refused `.control` block, or an allowed `.model`) is judged on
    // its own
    assert_eq!(
        kept(&["* t", ".save all\\\\", "\u{a0}", ".control", "shell echo C > m_ctl", ".endc", "R1 a 0 1k", ".op", ".end"]),
        [true, false, false, false, false, false, true, true, true],
    );
    assert_eq!(
        kept(&["* t", ".save all\\\\", "\u{a0}", ".model x d(Is=1e-14)", "D1 a 0 x", ".op", ".end"]),
        [true, false, false, true, true, true, true],
    );
    // every other Unicode White_Space character after `\\` (ngspice keeps the backslashes in the card)
    for ws in ["\u{85}", "\u{1680}", "\u{2000}", "\u{200a}", "\u{2028}", "\u{2029}", "\u{202f}", "\u{205f}", "\u{3000}"] {
        let first = format!("R1 a 0 1k\\\\{ws}");
        assert_eq!(kept(&["* t", &first, ".model x d(Is=1e-14)", "D1 a 0 x", ".op", ".end"]), [true, false, true, true, true, true], "{ws:?}");
    }
    // a blank line of whitespace C isspace knows is still skipped
    assert_eq!(kept(&["* t", ".tran 1u\\\\", " \t ", "1m"]), [true, true, true, true]);
}

/// SECH1: the join decision matches the `.end` card by its first word, so `.end;x` and `.end $x`
/// are refused like `.end` - ngspice would append their text inside the card and consume the deck end. `.ends` closes a
/// subcircuit and is not the deck end, so it is joined as plain text like any other line.
#[test]
fn an_end_card_is_not_joined_in_any_spelling() {
    // the first word is `.end`: the card before it is refused, the line stays the deck's end card
    for end in [".end", ".END", "  .end x", ".end $x"] {
        assert_eq!(kept(&["* t", ".model m d\\\\", end]), [true, false, true], "{end:?}");
    }
    // a comment attached to the word: `.end;x` is not a dot card on its own, so both lines are left out
    for end in [".end;x", ".END;COMMENT", ".end_t"] {
        assert_eq!(kept(&["* t", ".model m d\\\\", end]), [true, false, false], "{end:?}");
    }
    // `.ends` closes a subcircuit, it is not the deck end: it is joined as text like any other line
    assert_eq!(kept(&["* t", ".model m d\\\\", ".ends"]), [true, true, true]);
}

/// SECH1: the title is not the literal first line. ngspice skips C-blank lines and takes the first non-blank line as
/// the title, and a `*ng_script` title runs the whole deck as a script. The title verdict - `*ng_script` refused, a dot
/// card judged as a card - is applied to that line, also after blank lines. A `*ng_script` after a real title is a
/// comment (the position is the trigger).
#[test]
fn a_script_title_after_blank_lines_is_left_out() {
    // a blank, space-, tab-, vertical-tab-, form-feed- or CR-only first line: ngspice skips it and the script line is
    // the title, so the shell command after it runs
    for first in ["", " ", "   ", "\t", "\u{b}", "\u{c}", "\r"] {
        let deck = [first, "*ng_script", "shell echo C > m_script", "V1 a 0 1", ".op", ".end"];
        assert_eq!(kept(&deck), [true, false, true, true, true, true], "{first:?}");
        let (out, n, why) = filter(&deck);
        assert_eq!(n, 1, "{first:?}: {out:?}");
        assert_eq!(out[1], "* left out: *ng_script", "{first:?}: {out:?}");
        assert!(why.iter().any(|w| w == "an ngspice script"), "{first:?}: {why:?}");
    }
    // several blank lines; the word in capitals, after a space, or with trailing text
    assert_eq!(
        kept(&["", "  ", "", "\t", "*NG_SCRIPT", "echo hi > m_script", "V1 a 0 1", ".end"]),
        [true, true, true, true, false, true, true, true],
    );
    assert_eq!(kept(&[" ", " *ng_script   ", "shell echo C > m_script", "V1 a 0 1", ".end"]), [true, false, true, true, true]);
    // a CRLF deck: `str::lines` yields an empty first line for its "\r\n" and the same title
    let crlf = "\r\n*ng_script\r\nshell echo C > m_script\r\nV1 a 0 1\r\n.op\r\n.end\r\n";
    let lines: Vec<&str> = crlf.lines().collect();
    assert_eq!(lines[0], "");
    assert_eq!(kept(&lines), [true, false, true, true, true, true]);
    // a normal title first: `*ng_script` on a later line is a comment and runs nothing
    assert_eq!(
        kept(&["* t", "*ng_script", "shell echo C > m_script", "V1 a 0 1", ".op", ".end"]),
        [true, true, true, true, true, true],
    );
    assert_eq!(kept(&["", "* t", "*ng_script", "shell echo C > m_script", "V1 a 0 1", ".end"]), [true, true, true, true, true, true]);
    // a dot card on the first non-blank line is judged as a card, after blank lines too: ngspice reads an `.include`
    // file named on the title line
    for title in [".include inc.cir", ".lib inc.cir", ".inc inc.cir", ".model m filesource(file=\"x\")", ".options sourcepath=x"] {
        assert_eq!(kept(&["", title, "R1 a 0 1"]), [true, false, true], "{title:?}");
        assert_eq!(kept(&["\t", title, "R1 a 0 1"]), [true, false, true], "{title:?}");
    }
    assert!(!kept(&["", ".control", "shell echo C > m_ctl", ".endc", "R1 a 0 1"])[1]);
    // a non-C whitespace-only first line is the title for ngspice (C isspace only): it passes as title
    // text, and a `*ng_script` after it is a comment
    assert_eq!(kept(&["\u{a0}", "*ng_script", "shell echo C > m_script", "V1 a 0 1", ".end"]), [true, true, true, true, true]);
    assert_eq!(
        kept(&["", "\u{a0}", "*ng_script", "shell echo C > m_script", "V1 a 0 1", ".end"]),
        [true, true, true, true, true, true],
    );
    // the ASCII `\\` join forms are unchanged by the leading blank line
    assert_eq!(kept(&["", "* t", ".tran 1u\\\\", "1m"]), [true, true, true, true]);
    assert_eq!(kept(&["", "* t", ".model m d(Is=1e-14", "+ Rs=0.1)"]), [true, true, true, true]);
}

/// SECH1: a card's words and parameters are split at the whitespace C `isspace`
/// knows only, as ngspice splits them. ngspice keeps U+00A0, U+2028 and the like inside a word, so
/// `state_file<U+00A0>="..."` is an unknown parameter for it and the d_state model falls back to `state.txt` in its
/// working folder; the filter must leave that card out rather than read a proper `state_file`.
#[test]
fn whitespace_inside_a_card_is_split_the_way_ngspice_splits_it() {
    let own = std::env::temp_dir().join(STATE_DIR).join("own_split.txt").to_string_lossy().replace('\\', "/");
    for ws in ["\u{a0}", "\u{85}", "\u{1680}", "\u{2000}", "\u{200a}", "\u{2028}", "\u{2029}", "\u{202f}", "\u{205f}", "\u{3000}"] {
        // the parameter name and its `=` joined by a character C isspace does not know: not `state_file` for ngspice
        let card = format!(".model c d_state(state_file{ws}=\"{own}\")");
        assert_eq!(kept(&["* t", &card]), [true, false], "{ws:?}");
        let why = filter(&["* t", &card]).2;
        assert!(why.iter().any(|w| w == "the model type d_state (reads a file)"), "{ws:?}: {why:?}");
        // the same parameter on an `ako:` copy of a d_state model
        let card = format!(".model c ako:tab (state_file{ws}=\"{own}\")");
        assert_eq!(kept(&["* t", &card]), [true, false], "{ws:?}");
        // between the type and `(`: ngspice's type word is longer, the card is not the one the filter read
        let card = format!(".model c d_state{ws}(state_file=\"{own}\")");
        assert_eq!(kept(&["* t", &card]), [true, false], "{ws:?}");
    }
    // the ASCII separator forms still pass: space and tab around `=`
    assert!(passes(&format!(".model c d_state(state_file = \"{own}\")")));
    assert!(passes(&format!(".model c d_state(\tstate_file\t=\t\"{own}\"\t)")));
    // `.options`: the name is the word ngspice sees before its `=`; a space splits the words, U+00A0 and U+2028 do not
    assert!(!passes(".options reltol\u{a0}=1e-3"));
    assert!(!passes(".options reltol\u{2028}=1e-3"));
    assert!(passes(".options reltol = 1e-3"));
    // a `.model`/`.options` word glued to the rest by a non-C space is not that card for ngspice
    assert!(!passes(".model\u{a0}c d(is=1e-14)"));
    assert!(!passes(".options\u{a0}reltol=1e-3"));
}

/// The decks for the ngspice runs: (name, deck, what shows that the deck did something it must not). The names of files
/// are relative: the child runs in a folder of its own whose path holds no word ngspice rewrites.
const CASES: &[(&str, &str)] = &[
    ("title_include", "  .include inc.cir\nV1 a 0 1\nR1 a 0 1k\n.op\n.end\n"),
    ("title_lib", ".LIB inc.cir\nV1 a 0 1\nR1 a 0 1k\n.op\n.end\n"),
    ("include", "* t\nV1 a 0 1\nR1 a 0 1k\n.inc inc.cir\n.op\n.end\n"),
    ("lib", "* t\nV1 a 0 1\nR1 a 0 1k\n.lib inc.cir\n.op\n.end\n"),
    ("control", "* t\nV1 a 0 1\nR1 a 0 1k\n.op\n .Control\necho hi > m_control\n.endc\n.end\n"),
    ("ng_script", " *ng_script\necho hi > m_script\nV1 a 0 1\n.end\n"),
    ("ng_script_after_blank", "\n*ng_script\nshell echo C > m_blank_script\nV1 a 0 1\n.end\n"),
    ("hash", "* t\nV1 a 0 1\nR1 a 0 1k\n*# echo hi > m_hash\n.op\n.end\n"),
    ("after_end", "* t\nV1 a 0 1\nR1 a 0 1k\n.op\n.end\n*ng_script\necho hi > m_after_end\n.end\n"),
    ("after_end_include", "* t\nV1 a 0 1\nR1 a 0 1k\n.end\n.include inc.cir\nV1 a 0 1\nR1 a 0 1k\n.op\n.end\n"),
    ("pwl_file", "* t\nV1 z 0 PWL file=\"pwl.txt\"\nR1 z 0 1k\n.tran 0.1m 1m\n.end\n"),
];

/// Cases whose deck, with the filter off, does what the check looks for (so the check is shown to see it).
const SEEN_UNFILTERED: &[&str] = &["title_include", "include", "control", "ng_script", "ng_script_after_blank"];

#[test]
#[ignore = "run by no_file_is_read_and_no_command_runs in a child process"]
fn child_entry() {
    let case = std::env::var("BS_DECK_CASE").unwrap();
    let dir = std::path::PathBuf::from(std::env::var("BS_DECK_DIR").unwrap());
    std::env::set_current_dir(&dir).unwrap();
    if std::env::var("BS_DECK_UNFILTERED").is_ok() {
        bs_ngspice::allow_deck_scripts(true);
    }
    let deck = CASES.iter().find(|(n, _)| *n == case).unwrap().1;
    let z = match bs_ngspice::run_ngspice(deck, None) {
        Ok(w) => w.get("V(Z)").and_then(|s| s.values.last().copied()),
        Err(_) => None,
    };
    let marker = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).any(|e| e.file_name().to_string_lossy().starts_with("m_"));
    let read = z.is_some_and(|v| (v - 1.234).abs() < 1e-9 || (v - 3.21).abs() < 1e-9);
    println!("EFFECT read={read} command={marker}");
}

fn run_child(case: &str, unfiltered: bool) -> (bool, bool, String) {
    // (the deck names its files relative to the child's folder, so the folder's own path never reaches ngspice)
    let base = std::path::PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("deck-classes");
    let dir = base.join(format!("{}-{case}-{}", std::process::id(), u8::from(unfiltered)));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("inc.cir"), "* inc\nV9 z 0 3.21\nR9 z 0 1k\n").unwrap();
    std::fs::write(dir.join("pwl.txt"), "0 1.234\n1 1.234\n").unwrap();
    let mut cmd = std::process::Command::new(std::env::current_exe().unwrap());
    cmd.args(["--ignored", "--exact", "child_entry", "--nocapture", "--test-threads=1"])
        .env("BS_DECK_CASE", case)
        .env("BS_DECK_DIR", &dir)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    if unfiltered {
        cmd.env("BS_DECK_UNFILTERED", "1");
    }
    let mut child = cmd.spawn().unwrap();
    let t0 = std::time::Instant::now();
    while child.try_wait().unwrap().is_none() {
        if t0.elapsed() > std::time::Duration::from_secs(60) {
            let _ = child.kill();
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    let _ = child.wait();
    let mut out = String::new();
    if let Some(mut o) = child.stdout.take() {
        use std::io::Read;
        let _ = o.read_to_string(&mut out);
    }
    // the marker is looked for again here: a child that ngspice took down after the command ran still counts
    let marker = std::fs::read_dir(&dir).map(|r| r.filter_map(|e| e.ok()).any(|e| e.file_name().to_string_lossy().starts_with("m_"))).unwrap_or(false);
    let _ = std::fs::remove_dir_all(&dir);
    (out.contains("EFFECT read=true"), marker || out.contains("command=true"), out)
}

#[test]
fn no_file_is_read_and_no_command_runs() {
    bs_ngspice::require_ngspice!();
    for (case, _) in CASES {
        let (read, command, out) = run_child(case, false);
        assert!(!read, "{case}: ngspice read a file named in the deck\n{out}");
        assert!(!command, "{case}: ngspice ran a command from the deck\n{out}");
    }
    for case in SEEN_UNFILTERED {
        let (read, command, out) = run_child(case, true);
        assert!(read || command, "{case}: with the filter off the check saw nothing, so it proves nothing\n{out}");
    }
}
