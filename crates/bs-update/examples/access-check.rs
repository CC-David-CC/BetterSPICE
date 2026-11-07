//! Does an installed copy's update access work? Runs the app's own update code, with no window, against the real server.
//! The token is never printed. BS_UPDATE_TOKEN must be unset, or this tests the environment rather than the copy.
//!
//!   access-check <dir> [<dir> ...] --platform P --as-version V [--download <dir>] [--apply <install>]
//!
//! <dir>: where update.json may be, in the app's order (beside the app, then the settings folder).
//! --as-version: ask as this version; an older one than the newest release makes the server's answer an update to fetch.
//! --download: fetch that update through the access found, and check its signature, size and hashes.
//! --apply: then patch that install with it.
use bs_update::{net, patch, sign};
use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let opt = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let mut dirs: Vec<PathBuf> = vec![];
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a.starts_with("--") {
            it.next();
        } else {
            dirs.push(PathBuf::from(a));
        }
    }
    let (Some(platform), Some(current)) = (opt("--platform"), opt("--as-version")) else {
        eprintln!("access-check <dir> ... --platform P --as-version V [--download <dir>] [--apply <install>]");
        return ExitCode::FAILURE;
    };
    if std::env::var_os("BS_UPDATE_TOKEN").is_some() {
        eprintln!("BS_UPDATE_TOKEN is set: this would test the environment, not the copy");
        return ExitCode::FAILURE;
    }
    let acc = net::access(&dirs);
    println!("access: repo {}, token {}, from {}", acc.repo, if acc.token.is_empty() { "none" } else { "present" }, if acc.source.is_empty() { "nowhere" } else { &acc.source });
    let r = net::check(&acc, &current, &platform, sign::PUBLIC_KEY);
    println!("check as {current}: ok={} latest={} error={:?} warning={:?}", r.ok, r.latest, r.error, r.warning);
    let Some(update) = r.update else {
        println!("no update offered");
        return if r.ok { ExitCode::SUCCESS } else { ExitCode::FAILURE };
    };
    let Some(pkg) = update.package else {
        println!("update {} offered, with no package for {platform}", update.version);
        return ExitCode::FAILURE;
    };
    println!("offered: {} {} ({}, {} bytes)", update.version, pkg.asset, pkg.kind, pkg.size);
    let Some(dir) = opt("--download") else { return ExitCode::SUCCESS };
    let file = match net::download(&acc, &pkg, &PathBuf::from(dir), |_, _| {}, || false) {
        Ok(f) => f,
        Err(e) => {
            println!("download failed: {e}");
            return ExitCode::FAILURE;
        }
    };
    let bad = net::verified(&file, &pkg);
    println!("downloaded {} bytes; problems: {bad:?}", std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0));
    if !bad.is_empty() {
        return ExitCode::FAILURE;
    }
    if let Some(install) = opt("--apply") {
        match patch::apply(&file, &PathBuf::from(install), &current, sign::PUBLIC_KEY, |_, _| {}) {
            Ok(a) => println!("applied: {} changed, {} removed, {} already right, version {}", a.changed, a.removed, a.unchanged, a.version),
            Err(e) => {
                println!("apply failed: {e}");
                return ExitCode::FAILURE;
            }
        }
    }
    ExitCode::SUCCESS
}
