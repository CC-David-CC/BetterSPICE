//! `cargo run -p bs-models --example psprun -- <dir> <file.cir> [timeout_s]`: one invisible PSpice batch run of a
//! hand-written file (debugging the PSpice batch mode); stops when the listing stops growing for 8 s. Windows only: the
//! dialog helpers of pspice_proc exist there alone, so elsewhere the example only says so (D60: it broke
//! `cargo test --workspace` on Linux, which builds every example).
#[cfg(not(windows))]
fn main() {
    eprintln!("psprun drives the PSpice dialogs and runs on Windows only");
    std::process::exit(2);
}

#[cfg(windows)]
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let exe = bs_models::pspice::find_pspice().expect("pspice.exe not found");
    let t = a.get(3).and_then(|s| s.parse().ok()).unwrap_or(60u64);
    let dir = std::path::PathBuf::from(&a[1]);
    let out = dir.join(std::path::Path::new(&a[2]).with_extension("out"));
    let t0 = std::time::Instant::now();
    let mut last = (0u64, std::time::Instant::now());
    let pid = std::cell::Cell::new(0u32);
    let press = std::env::var("PSP_PRESS").ok();
    let mut done = || {
        if last.1.elapsed() > std::time::Duration::from_secs(3) {
            for d in bs_models::pspice_proc::dialogs(pid.get()) {
                println!("dialog {:?}: {:?}", d.1, d.2.iter().map(|x| (&x.1, &x.2)).collect::<Vec<_>>());
                if let Some(l) = &press {
                    println!("press {l}: {}", bs_models::pspice_proc::press(&d, &[l.as_str()]));
                }
            }
        }
        let n = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
        if n != last.0 {
            last = (n, std::time::Instant::now());
        }
        n > 0 && last.1.elapsed() > std::time::Duration::from_secs(8)
    };
    let r = bs_models::pspice_proc::run_hidden(&exe, &["-r", &a[2]], &dir, std::time::Duration::from_secs(t), &|| false, &mut done, &mut |p| pid.set(p)).unwrap();
    println!("ended {r:?} in {:?}", t0.elapsed());
}
