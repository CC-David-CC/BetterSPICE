//! Browser mode trust: limits a request without the token cannot pass, the token goes only to a server that proved it
//! holds it, and it never sits in a program's command line.
use super::*;

fn setup_config() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        // the same scratch folder as tests.rs and browser.rs: token() and the state file never go to the user's folder
        let cfg = std::env::temp_dir().join(format!("bs-tauri-cfg-{}", std::process::id()));
        std::fs::create_dir_all(&cfg).unwrap();
        std::env::set_var("APPDATA", &cfg);
        std::env::set_var("USERPROFILE", &cfg);
        std::env::set_var("XDG_CONFIG_HOME", &cfg);
    });
}

/// A chunk size near the top of the number range is refused, not a panic of the connection's thread.
#[test]
fn a_chunk_size_that_overflows_is_refused() {
    let raw = b"POST /ipc/x HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n10\r\n0123456789abcdef\r\nfffffffffffffff0\r\nx\r\n0\r\n\r\n";
    let r = std::panic::catch_unwind(|| read_req(&mut std::io::Cursor::new(&raw[..])).map(|r| r.body.len()));
    assert!(matches!(r, Ok(None)), "an overflowing chunk size: {r:?}");
}

/// A request without the token is answered before its body is read: a stated length of 1 GiB with no body behind it
/// gets the refusal at once, and no memory is set aside for it.
#[test]
fn a_request_without_the_token_is_refused_before_its_body_is_read() {
    setup_config();
    let app = tauri::test::mock_builder().build(tauri::test::mock_context(tauri::test::noop_assets())).expect("mock app");
    let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = l.local_addr().unwrap().port();
    let h = app.handle().clone();
    let t = std::thread::spawn(move || {
        let (s, _) = l.accept().unwrap();
        serve_conn(h, s, port);
    });
    let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    write!(c, "POST /ipc/app_info HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 1073741824\r\n\r\n").unwrap();
    let mut out = Vec::new();
    let mut buf = [0u8; 1024];
    while let Ok(n) = c.read(&mut buf) {
        if n == 0 {
            break;
        }
        out.extend_from_slice(&buf[..n]);
        if out.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }
    drop(c);
    let text = String::from_utf8_lossy(&out).to_string();
    assert!(text.starts_with("HTTP/1.1 403"), "no refusal before the body: {text:?}");
    t.join().unwrap();
}

/// Another program on the port named by the state file gets no token: the server must prove it holds the token first.
#[test]
fn the_token_is_not_sent_to_a_server_that_has_not_proved_it_holds_it() {
    setup_config();
    let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = l.local_addr().unwrap().port();
    std::fs::create_dir_all(crate::commands::config_dir()).unwrap();
    std::fs::write(state_path(), json!({ "port": port, "pid": 1 }).to_string()).unwrap();
    let seen = std::thread::spawn(move || {
        let (mut s, _) = l.accept().unwrap();
        s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut got = Vec::new();
        let mut buf = [0u8; 4096];
        while let Ok(n) = s.read(&mut buf) {
            if n == 0 {
                break;
            }
            got.extend_from_slice(&buf[..n]);
            if got.windows(4).any(|w| w == b"\r\n\r\n") {
                break;
            }
        }
        // an answer that looks like browser mode, without any proof
        let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 19\r\n\r\nbetterspice-browser");
        got
    });
    let url = running_url();
    let got = seen.join().unwrap();
    let _ = std::fs::remove_file(state_path());
    let text = String::from_utf8_lossy(&got).to_string();
    assert!(!text.contains(token()), "the token went to a server that did not prove it holds it: {text}");
    assert!(url.is_none(), "a server with no proof was taken for browser mode");
}

/// A private token file of another account is not used: its owner knows the token. Needs root to give the file away,
/// so it runs as root only (the Linux check runs it so).
#[cfg(unix)]
#[test]
fn a_token_file_of_another_account_is_not_used() {
    use std::os::unix::fs::PermissionsExt;
    extern "C" {
        fn geteuid() -> u32;
    }
    // SAFETY: geteuid has no arguments and cannot fail
    if unsafe { geteuid() } != 0 {
        eprintln!("skipped: only root can give a file to another account");
        return;
    }
    let d = std::env::temp_dir().join(format!("bs-browser-owner-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let p = d.join("browser-token");
    let theirs = "ab".repeat(32);
    std::fs::write(&p, &theirs).unwrap();
    std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600)).unwrap();
    std::os::unix::fs::chown(&p, Some(65534), Some(65534)).unwrap();
    let t = token_at(&p);
    let _ = std::fs::remove_dir_all(&d);
    assert_ne!(t, theirs, "a token file of another account was used");
}

/// The page address with the token is never a program argument (other accounts can read command lines on Linux): the
/// opener gets a private file that leads to it.
#[cfg(all(unix, not(target_os = "macos")))]
#[test]
fn the_token_is_not_in_the_browser_opener_command_line() {
    use std::os::unix::fs::PermissionsExt;
    setup_config();
    let d = std::env::temp_dir().join(format!("bs-opener-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let log = d.join("argv.txt");
    let shim = d.join("xdg-open");
    std::fs::write(&shim, format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\n", log.display())).unwrap();
    std::fs::set_permissions(&shim, std::fs::Permissions::from_mode(0o755)).unwrap();
    let path = std::env::var("PATH").unwrap_or_default();
    std::env::set_var("PATH", format!("{}:{path}", d.display()));
    let no_open = std::env::var_os("BSPICE_BROWSER_NO_OPEN");
    std::env::remove_var("BSPICE_BROWSER_NO_OPEN");
    open_url(&url_for(47810));
    let t0 = Instant::now();
    while !log.exists() && t0.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(20));
    }
    std::env::set_var("PATH", path);
    if let Some(v) = no_open {
        std::env::set_var("BSPICE_BROWSER_NO_OPEN", v);
    }
    std::thread::sleep(Duration::from_millis(100));
    let argv = std::fs::read_to_string(&log).expect("the opener was not run");
    let _ = std::fs::remove_dir_all(&d);
    assert!(!argv.contains(token()), "the token is in the opener's command line: {argv}");
    let target = argv.trim();
    let file = target.strip_prefix("file://").unwrap_or(target);
    let meta = std::fs::metadata(file).expect("the opener got no file");
    assert_eq!(meta.permissions().mode() & 0o077, 0, "the file that leads to the page is readable by others");
    assert!(std::fs::read_to_string(file).unwrap().contains(&url_for(47810)), "the file does not lead to the page");
}
