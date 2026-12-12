//! Control-API trust: a client never sends the agent token to a server that has not shown it holds the token, and the
//! relay takes a window without the token only from an origin the user named.
//!
//! Every spawned `bspice` gets a scratch profile and token file, and a port this test owns: no test reaches the user's
//! own window or token.
use bs_cli::hub::Hub;
use std::io::Read;
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tungstenite::Message;

const TOKEN: &str = "c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00";

fn scratch(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("bs-control-trust-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("home")).unwrap();
    d
}

/// A listener that is not BetterSPICE (another program on the port) receives no token from `bspice app`.
#[test]
fn the_token_is_not_sent_to_a_server_that_has_not_proved_it_holds_it() {
    let d = scratch("port");
    let token_file = d.join("home").join("agent-token");
    std::fs::write(&token_file, TOKEN).unwrap();
    let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = l.local_addr().unwrap().port();
    let seen = std::thread::spawn(move || {
        let mut got = Vec::new();
        l.set_nonblocking(true).unwrap();
        let t0 = Instant::now();
        // every connection the client makes, for a few seconds: what it sent before any answer
        while t0.elapsed() < Duration::from_secs(8) {
            match l.accept() {
                Ok((mut s, _)) => {
                    s.set_nonblocking(false).unwrap();
                    s.set_read_timeout(Some(Duration::from_millis(1500))).unwrap();
                    let mut buf = [0u8; 8192];
                    while let Ok(n) = s.read(&mut buf) {
                        if n == 0 {
                            break;
                        }
                        got.extend_from_slice(&buf[..n]);
                        if got.windows(4).any(|w| w == b"\r\n\r\n") {
                            break;
                        }
                    }
                    drop::<TcpStream>(s);
                }
                Err(_) => std::thread::sleep(Duration::from_millis(20)),
            }
        }
        got
    });
    let home = d.join("home");
    let mut child = Command::new(env!("CARGO_BIN_EXE_bspice"))
        .args(["app", "status"])
        .env("BSPICE_PORT", port.to_string())
        .env("BSPICE_AGENT_TOKEN", &token_file)
        .env("APPDATA", &home)
        .env("USERPROFILE", &home)
        .env("XDG_CONFIG_HOME", &home)
        .env("HOME", &home)
        .env_remove("BSPICE_HEADLESS")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let t0 = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if t0.elapsed() > Duration::from_secs(60) {
            let _ = child.kill(); // only the process this test started
            panic!("bspice app status did not finish within 60 s");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let got = seen.join().unwrap();
    assert!(!got.is_empty(), "bspice app never connected to the port");
    let text = String::from_utf8_lossy(&got);
    assert!(!text.contains(TOKEN), "the token went to a server that did not prove it holds it: {text}");
    let _ = std::fs::remove_dir_all(&d);
}

/// Without the token and with no origin named by the user, a page of the development server's origin (or a program
/// that sends that Origin) does not become the relay's window.
#[test]
fn the_relay_takes_no_window_without_the_token_by_default() {
    let hub = Hub::new(TOKEN.into(), None, true, "t");
    let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = l.local_addr().unwrap().port();
    drop(l);
    hub.listen(port).unwrap();
    let s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    let req = tungstenite::http::Request::builder()
        .uri(format!("ws://127.0.0.1:{port}/ui"))
        .header("Host", format!("127.0.0.1:{port}"))
        .header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
        .header("Sec-WebSocket-Version", "13")
        .header("Connection", "Upgrade")
        .header("Upgrade", "websocket")
        .header("Origin", "http://localhost:5173")
        .body(())
        .unwrap();
    let mut ws = tungstenite::client(req, s).map(|(ws, _)| ws).ok();
    let mut connected = false;
    for _ in 0..40 {
        if hub.ui_connected() {
            connected = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    if let Some(ws) = ws.as_mut() {
        let _ = ws.send(Message::Close(None));
    }
    assert!(!connected, "a socket with no token became the relay's window");
}
