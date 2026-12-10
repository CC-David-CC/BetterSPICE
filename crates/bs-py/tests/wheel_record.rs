//! The Rust-side gate for the wheel: `cargo test -p bs-py` runs `tools/py/wheel.py check` on the built wheel, so the
//! RECORD hashes, the metadata, the tags and the module are verified in the Rust test run too, not only by hand.
//!
//! The wheel is a build artifact: without `BSPICE_PY_WHEEL` / `BSPICE_PYTHON` (or the same two keys in the git-ignored
//! `local-tests.txt` at the repository root) the test prints SKIPPED and passes, and `BS_REQUIRE_ALL=1` turns that skip
//! into a failure, as the repository's other external-tool tests do.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// How long `wheel.py` may run: it is pure zip and hash work on a few megabytes, so this is a hang guard, not a budget.
const CHECK_TIMEOUT: Duration = Duration::from_secs(120);

fn repo_root() -> PathBuf {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    match manifest.parent().and_then(|p| p.parent()) {
        Some(root) => root.to_path_buf(),
        None => manifest.to_path_buf(),
    }
}

/// One `key = value` of `local-tests.txt` (the file git does not hold; the repository rule for machine paths).
fn local_value(key: &str) -> Option<String> {
    let text = std::fs::read_to_string(repo_root().join("local-tests.txt")).ok()?;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            if k.trim().eq_ignore_ascii_case(key) {
                let v = v.trim();
                if !v.is_empty() {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

/// The environment variable, else the `local-tests.txt` key; a loud skip (or a failure under `BS_REQUIRE_ALL=1`).
fn require(env_key: &str, local_key: &str) -> Option<String> {
    if let Ok(v) = std::env::var(env_key) {
        let v = v.trim();
        if !v.is_empty() {
            return Some(v.to_string());
        }
    }
    if let Some(v) = local_value(local_key) {
        return Some(v);
    }
    if std::env::var("BS_REQUIRE_ALL").as_deref() == Ok("1") {
        panic!("{env_key} is not set and local-tests.txt has no `{local_key}`: the wheel check cannot run");
    }
    eprintln!("SKIPPED: {env_key} is not set (and local-tests.txt has no `{local_key}`); build the wheel first (crates/bs-py/README.md).");
    None
}

/// Run `wheel.py <subcommand> <wheel>` with a time limit; returns (exit code, stdout, stderr).
fn run_wheel(python: &str, script: &Path, subcommand: &str, wheel: &Path) -> Result<(i32, String, String), String> {
    let mut child: Child = Command::new(python)
        .arg(script)
        .arg(subcommand)
        .arg(wheel)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start {python}: {e}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > CHECK_TIMEOUT {
                    if child.kill().is_err() {
                        // the process ended between the timeout check and the kill
                    }
                    return Err(format!("{python} tools/py/wheel.py {subcommand} did not finish in {} s", CHECK_TIMEOUT.as_secs()));
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(format!("waiting for {python} failed: {e}")),
        }
    }
    let output = child.wait_with_output().map_err(|e| format!("reading the output of {python} failed: {e}"))?;
    Ok((
        output.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&output.stdout).into_owned(),
        String::from_utf8_lossy(&output.stderr).into_owned(),
    ))
}

#[test]
fn the_wheel_record_hashes_match() {
    let Some(python) = require("BSPICE_PYTHON", "bspice_py_python") else { return };
    let Some(wheel) = require("BSPICE_PY_WHEEL", "bspice_py_wheel") else { return };
    let script = repo_root().join("tools").join("py").join("wheel.py");
    assert!(script.is_file(), "tools/py/wheel.py is missing at {}", script.display());
    let wheel = PathBuf::from(wheel);
    assert!(wheel.is_file(), "the wheel BSPICE_PY_WHEEL names does not exist: {}", wheel.display());
    let file_name = wheel.file_name().and_then(|n| n.to_str()).unwrap_or("");
    assert!(file_name.starts_with("betterspice-"), "not a betterspice wheel: {file_name}");
    assert!(file_name.contains("-cp39-abi3-"), "the wheel is not cp39-abi3: {file_name}");

    // the RECORD hashes, sizes, metadata and tags (wheel.py check does all of it)
    let (code, stdout, stderr) = match run_wheel(&python, &script, "check", &wheel) {
        Ok(r) => r,
        Err(e) => panic!("{e}"),
    };
    assert_eq!(code, 0, "tools/py/wheel.py check failed:\nstdout: {stdout}\nstderr: {stderr}");
    assert!(stdout.starts_with("OK "), "unexpected check output: {stdout}");
    // the layout: the module, the stub, METADATA, WHEEL, top_level.txt and RECORD
    assert!(stdout.starts_with("OK 6 files "), "unexpected wheel layout: {stdout}");

    // the info answer names the same file and its tag (the design's "the stdout names cp39-abi3-win_amd64")
    let (code, stdout, stderr) = match run_wheel(&python, &script, "info", &wheel) {
        Ok(r) => r,
        Err(e) => panic!("{e}"),
    };
    assert_eq!(code, 0, "tools/py/wheel.py info failed:\nstdout: {stdout}\nstderr: {stderr}");
    assert!(stdout.contains("name: betterspice"), "info does not name the package: {stdout}");
    assert!(stdout.contains("tag: cp39-abi3-"), "info does not name the tag: {stdout}");
    assert!(stdout.contains("version: "), "info does not give the version: {stdout}");
    assert!(stdout.contains("sha256: "), "info does not give the wheel's sha256: {stdout}");
    assert!(stdout.contains("bytes: "), "info gives no size: {stdout}");
}
