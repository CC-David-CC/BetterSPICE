// `faustprobe`: renders a Faust program offline with the OFFICIAL Faust compiler (grame-cncm/faust).
//
//   faustprobe [--double] --sr SR -n N [--in file:IN.wav] --out OUT.npy [--set LABEL=VALUE ...] PROGRAM.dsp
//   faustprobe --version
//
// The tests of the Faust export (`crates/bs-engine/tests/export_faust_dk.rs`) render each program this way: `faust -lang rust
// -double` writes the code, rustc builds it together with `faustprobe_arch.rs`, the program runs on the input and writes the
// outputs as a float64 `.npy` file (N rows, one column per output). The built program is kept in a cache folder named by
// the hash of the Faust text, so a second run of the same program (other control values) does not build again.
//
// Build it once:  rustc -O --edition 2021 tools/faust/faustprobe.rs -o D:/Tools/faust/probe/faustprobe.exe
// Tools: the compiler is found from BSPICE_FAUST (a faust.exe, or the folder that holds it), else faust on the PATH; rustc from
// the PATH. The cache is BSPICE_FAUSTPROBE_CACHE, else a folder next to this program.
use std::path::{Path, PathBuf};
use std::process::Command;

const ARCH: &str = include_str!("faustprobe_arch.rs");

fn die(msg: &str) -> ! {
    eprintln!("faustprobe: {msg}");
    std::process::exit(1);
}

fn faust_exe() -> PathBuf {
    if let Ok(v) = std::env::var("BSPICE_FAUST") {
        let p = PathBuf::from(&v);
        if p.is_dir() {
            for n in ["faust.exe", "faust"] {
                if p.join(n).is_file() {
                    return p.join(n);
                }
            }
            die(&format!("BSPICE_FAUST names the folder {v}, which holds no faust.exe"));
        }
        return p;
    }
    PathBuf::from("faust")
}

/// FNV-1a over the bytes: names the cache entry.
fn hash(b: &[u8]) -> u64 {
    b.iter().fold(0xcbf29ce484222325u64, |h, &c| (h ^ c as u64).wrapping_mul(0x100000001b3))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--version") {
        let out = Command::new(faust_exe()).arg("--version").output().unwrap_or_else(|e| die(&format!("the Faust compiler cannot run: {e}")));
        if !out.status.success() {
            die("the Faust compiler failed on --version");
        }
        let v = String::from_utf8_lossy(&out.stdout);
        println!("faustprobe (official Faust compiler, rustc backend): {}", v.lines().next().unwrap_or(""));
        return;
    }
    let (mut sr, mut n, mut input, mut out, mut dsp) = (String::new(), String::new(), String::from("-"), String::new(), String::new());
    let mut sets: Vec<String> = Vec::new();
    let mut i = 0;
    while i < args.len() {
        let opt = args[i].clone();
        let mut next = |what: &str| -> String {
            i += 1;
            args.get(i).cloned().unwrap_or_else(|| die(&format!("{what} needs a value")))
        };
        match opt.as_str() {
            "--double" => {}
            "--sr" => sr = next("--sr"),
            "-n" => n = next("-n"),
            "--in" => {
                let v = next("--in");
                input = v.strip_prefix("file:").map(str::to_string).unwrap_or_else(|| die("--in takes file:PATH.wav"));
            }
            "--out" => out = next("--out"),
            "--set" => sets.push(next("--set")),
            a if a.starts_with('-') => die(&format!("the option {a} is not supported (this probe renders to an .npy file: --sr, -n, --in, --out, --set)")),
            a => dsp = a.to_string(),
        }
        i += 1;
    }
    if sr.is_empty() || n.is_empty() || out.is_empty() || dsp.is_empty() {
        die("usage: faustprobe [--double] --sr SR -n N [--in file:IN.wav] --out OUT.npy [--set LABEL=VALUE ...] PROGRAM.dsp");
    }
    let text = std::fs::read(&dsp).unwrap_or_else(|e| die(&format!("cannot read {dsp}: {e}")));
    let me = std::env::current_exe().unwrap();
    let cache = std::env::var("BSPICE_FAUSTPROBE_CACHE").map(PathBuf::from).unwrap_or_else(|_| me.parent().unwrap().join("cache"));
    let key = format!("{:016x}-{:016x}", hash(&text), hash(ARCH.as_bytes()));
    let dir = cache.join(&key);
    let exe = dir.join(if cfg!(windows) { "prog.exe" } else { "prog" });
    if !exe.is_file() {
        let work = cache.join(format!("{key}.tmp{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap_or_else(|e| die(&format!("cannot make {}: {e}", work.display())));
        let src = work.join("prog.dsp");
        std::fs::write(&src, &text).unwrap();
        std::fs::write(work.join("arch.rs"), ARCH).unwrap();
        let rs = work.join("prog.rs");
        let c = Command::new(faust_exe())
            .args(["-lang", "rust", "-double", "-cn", "mydsp", "-a"])
            .arg(work.join("arch.rs"))
            .arg(&src)
            .arg("-o")
            .arg(&rs)
            .output()
            .unwrap_or_else(|e| die(&format!("the Faust compiler cannot run: {e}")));
        if !c.status.success() || !rs.is_file() {
            die(&format!("the Faust compiler rejected {dsp}:\n{}{}", String::from_utf8_lossy(&c.stdout), String::from_utf8_lossy(&c.stderr)));
        }
        let r = Command::new("rustc")
            .args(["--edition", "2021", "-C", "opt-level=2", "-C", "debuginfo=0", "-A", "warnings"])
            .arg(&rs)
            .arg("-o")
            .arg(work.join(exe.file_name().unwrap()))
            .output()
            .unwrap_or_else(|e| die(&format!("rustc cannot run: {e}")));
        if !r.status.success() {
            die(&format!("rustc rejected the code the Faust compiler wrote for {dsp}:\n{}", String::from_utf8_lossy(&r.stderr)));
        }
        // a second run may have built the same entry: the first one to rename wins
        if std::fs::rename(&work, &dir).is_err() {
            let _ = std::fs::remove_dir_all(&work);
        }
    }
    let mut cmd = Command::new(&exe);
    cmd.arg(&sr).arg(&n).arg(&input).arg(&out).args(&sets);
    let r = cmd.output().unwrap_or_else(|e| die(&format!("cannot run {}: {e}", exe.display())));
    if !r.status.success() {
        die(&format!("the program failed: {}", String::from_utf8_lossy(&r.stderr)));
    }
    let _ = Path::new(&out);
}
