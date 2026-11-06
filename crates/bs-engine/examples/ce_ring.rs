//! Dev helper (agent CE): which circuits get the W_TRAP_RINGING warning in their own transient settings.
//! usage: ce_ring <file.bsc>...   (stop and max step from sim.simulate; files without them are skipped)
use std::time::Instant;

fn main() {
    let files: Vec<String> = std::env::args().skip(1).collect();
    let (mut n, mut flagged) = (0, 0);
    for f in &files {
        let Ok(text) = std::fs::read_to_string(f) else { continue };
        let Ok(c) = bs_engine::load(&text) else { continue };
        let Some(s) = c.file.sim.simulate.clone() else { continue };
        let (Some(stop), ms) = (s.stop, s.max_step.unwrap_or(0.0)) else { continue };
        if !(stop > 0.0) {
            continue;
        }
        n += 1;
        let t0 = Instant::now();
        // the thread keeps a long run from stopping the sweep
        let c2 = c.clone();
        let h = std::thread::Builder::new().stack_size(64 << 20).spawn(move || bs_engine::analysis::tran(&c2, stop, ms).map(|w| w.diags.iter().filter(|d| d.code == "W_TRAP_RINGING").map(|d| d.message.clone()).collect::<Vec<_>>())).unwrap();
        let t_end = Instant::now() + std::time::Duration::from_secs(90);
        while !h.is_finished() && Instant::now() < t_end {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        if !h.is_finished() {
            println!("{f}: TIMEOUT");
            std::process::exit(2);
        }
        match h.join().unwrap() {
            Ok(m) if !m.is_empty() => {
                flagged += 1;
                println!("{f}: RING {} ({:.1}s)", m[0].chars().take(90).collect::<String>(), t0.elapsed().as_secs_f64());
            }
            Ok(_) => {}
            Err(d) => println!("{f}: error {}", d[0].code),
        }
    }
    println!("{n} run, {flagged} flagged");
}
