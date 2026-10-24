//! Run a netlist file in ngspice: `ngprobe <file.cir> [native|ltpsa] [vec ...]` (dev tool).
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let deck = std::fs::read_to_string(&a[0]).unwrap();
    let ng = bs_ngspice::NgSpice::get(None).unwrap();
    let mut s = ng.session();
    if a.get(1).map(|m| m == "native").unwrap_or(false) { s.command("unset ngbehavior").unwrap(); }
    let lines: Vec<&str> = deck.lines().collect();
    let r = s.load_netlist(&lines);
    let out = s.take_output();
    for l in &out { println!("| {l}"); }
    if let Err(e) = r { println!("LOAD ERR {e}"); return; }
    if let Ok(cmds) = std::env::var("NGPROBE_CMDS") { for c in cmds.split(';') { for l in s.command_output(c) { println!("> {l}"); } } }
    let _ = s.command("run");
    for l in s.take_output() { println!("| {l}"); }
    for v in a.iter().skip(2) { println!("{v} = {:?}", s.vector(v).map(|x| if x.len() > 6 { vec![x[0], x[x.len()/2], x[x.len()-1]] } else { x })); }
}
