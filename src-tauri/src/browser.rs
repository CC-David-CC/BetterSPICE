//! Browser mode (`betterspice --browser`, View > Open in browser): the installed app in a web browser at
//! `http://127.0.0.1:47810/` (manual: Install details, The installed app in your browser).
//!
//! A separate app process with no visible window. A hidden host webview carries Tauri's command dispatcher; this
//! loopback HTTP server hands the page's calls to it, so every command runs exactly as it does for the window:
//! - `POST /ipc/<cmd>`: a command (`Webview::on_message`, Tauri's entry for custom invoke systems). JSON body = its
//!   arguments; the reply is the command's JSON, or its raw bytes (`simulate_packed`), or its error (status 200 with the
//!   `X-BS-Error` header: a rejection is an answer, and a 400 would be logged by the browser as a failed resource).
//! - `GET /events?t=<token>`: the app's events (file watcher, agent requests, update progress ...) as Server-Sent
//!   Events. An open stream is an open tab: the process quits [`IDLE`] after the last one closes.
//! - `POST /bslive/<token>/<op>`: the native live engine (live_native.rs), as the window reaches it on `bslive:`.
//! - `GET /...`: the UI's files, the same ones the window loads (embedded in the app; `BSPICE_UI_DIST` in a dev build).
//!
//! Security: 127.0.0.1 only; `/ipc`, `/events`, `/bslive` and `/bs-ping` need the token (`X-BS-Token` header, or in the
//! query or path where the page cannot set a header); the `Host` must be 127.0.0.1 or localhost on this port and an
//! `Origin`, when sent, this server's. Cross-site requests with the custom header need a preflight this server never
//! answers. The token is kept in `<config>/browser-token`; the page gets it in the launch URL, which on Linux and macOS
//! goes to the browser through a private file (`<config>/browser-open.html`), never on a command line. A request
//! without the token is answered before its body is read; heads, lines and bodies are capped, a silent connection
//! times out, and the connections at once are capped. A second launch sends the token only to a server that proved
//! it holds it (`/bs-ping?c=<nonce>`).
//!
//! Checks: `BSPICE_BROWSER_PORT` picks the first port, `BSPICE_BROWSER_IDLE_S` the idle time, `BSPICE_BROWSER_NO_OPEN`
//! keeps the default browser closed (the
//! check reads the port from `<config>/browser.json` and the token from `<config>/browser-token`; point `APPDATA` at a
//! scratch folder so neither is the user's).
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::{Listener, Manager, Runtime};

/// The command-line flag that starts this mode.
pub const FLAG: &str = "--browser";
/// First port tried. Fixed, because the page's settings and autosave copy belong to its origin (host and port).
pub const PORT: u16 = 47810;
/// Ports tried after it when it is taken.
const PORTS: u16 = 10;
/// The process quits this long after the last tab closed (or after start, when no tab ever connected).
pub const IDLE: Duration = Duration::from_secs(90);

/// [`IDLE`], or `BSPICE_BROWSER_IDLE_S` seconds (checks).
fn idle() -> Duration {
    std::env::var("BSPICE_BROWSER_IDLE_S").ok().and_then(|v| v.parse::<u64>().ok()).map(Duration::from_secs).unwrap_or(IDLE)
}

/// Native live engine calls answered (the ping reports it, for checks).
static LIVE_CALLS: AtomicU64 = AtomicU64::new(0);
/// The Tauri events the page listens to (`listen` in the UI; `file.changed` in watcher.rs is an agent-hub event, not one
/// of these). `agent://request` goes to the newest tab only: one answer per request.
const EVENTS: &[&str] = &["agent://request", "app://open-files", "app://recent", "app://save-and-close", "file://changed", "file://error", "update://progress"];
const HEAD_MAX: usize = 64 * 1024;
const BODY_MAX: usize = 1 << 30;
/// A chunk-size line (hex digits and extensions) longer than this is no request.
const LINE_MAX: usize = 4096;
/// A connection that sends nothing for this long is closed (an open tab's event stream only writes).
const READ_IDLE: Duration = Duration::from_secs(60);
/// Connections served at once; more are dropped at once.
const CONN_MAX: usize = 128;
static CONNS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

static ACTIVE: AtomicBool = AtomicBool::new(false);

/// True when this process was started with `--browser`.
pub fn requested() -> bool {
    std::env::args().skip(1).any(|a| a == FLAG)
}

/// True in the browser-mode process (set by [`start`]).
pub fn active() -> bool {
    ACTIVE.load(Ordering::Relaxed)
}

fn state_path() -> PathBuf {
    crate::commands::config_dir().join("browser.json")
}

fn token_path() -> PathBuf {
    crate::commands::config_dir().join("browser-token")
}

fn random_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    (0..4u64)
        .map(|i| {
            let mut h = RandomState::new().build_hasher();
            h.write_u64(i);
            h.write_u128(t);
            h.write_u32(std::process::id());
            format!("{:016x}", h.finish())
        })
        .collect()
}

/// The token of this install (created on first use).
fn token() -> &'static str {
    static T: OnceLock<String> = OnceLock::new();
    T.get_or_init(|| token_at(&token_path()))
}

/// The token kept in the file `p`, or a new one kept there. Only the user can read the file (on Linux and macOS
/// `std::fs::write` leaves it readable by every account): whoever has the token runs every app command. A file others
/// could read (an older version wrote it so, or another account put it there) is not trusted: its token may be known,
/// so a new one replaces it.
fn token_at(p: &std::path::Path) -> String {
    if private_to_user(p) {
        if let Some(t) = std::fs::read_to_string(p).ok().map(|t| t.trim().to_string()).filter(|t| t.len() >= 32 && t.chars().all(|c| c.is_ascii_hexdigit())) {
            return t;
        }
    }
    let t = random_token();
    if let Err(e) = keep_token(p, &t) {
        log!("BetterSPICE browser mode: cannot keep the token in {}: {e} (a new one each start)", p.display());
    }
    t
}

/// Write the token to a new file that is private from the start (mode 0600 in a 0700 folder it creates), then move it
/// over `p`, so there is no moment the token is readable by others.
fn keep_token(p: &std::path::Path, t: &str) -> std::io::Result<()> {
    if let Some(d) = p.parent() {
        let mut b = std::fs::DirBuilder::new();
        b.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
        b.create(d)?;
    }
    let dir = p.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or_else(|| std::path::Path::new("."));
    // created private (0600 on Unix) and only then renamed over `p`: no moment others can read the token
    let mut tmp = tempfile::Builder::new().prefix(".token-").tempfile_in(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(tmp.path(), std::fs::Permissions::from_mode(0o600))?;
    }
    tmp.as_file_mut().write_all(t.as_bytes())?;
    tmp.persist(p).map_err(|e| e.error).map(|_| ())
}

/// Is a token file private to this user? It is a regular file, and where the system keeps mode and owner bits (Linux,
/// macOS) this account owns it and the group and others have no access. Windows keeps the user's settings folder
/// private, so there the file only has to be there. The facts are passed in, so the rule itself is checked on every
/// system (Windows metadata has no mode or owner); the agent token's file is held to the same rule.
fn token_file_is_private(is_file: bool, unix: Option<(u32, u32)>, me: u32) -> bool {
    is_file && unix.map_or(true, |(mode, owner)| mode & 0o077 == 0 && owner == me)
}

/// Is the token file `p` private to this user ([`token_file_is_private`])? Whoever reads the token runs every app
/// command while browser mode runs.
fn private_to_user(p: &std::path::Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        extern "C" {
            fn geteuid() -> u32;
        }
        // SAFETY: geteuid takes no arguments, cannot fail and touches no memory.
        let me = unsafe { geteuid() };
        std::fs::metadata(p).is_ok_and(|m| token_file_is_private(m.is_file(), Some((m.mode(), m.uid())), me))
    }
    #[cfg(not(unix))]
    {
        p.metadata().is_ok_and(|m| token_file_is_private(m.is_file(), None, 0))
    }
}

fn url_for(port: u16) -> String {
    format!("http://127.0.0.1:{port}/?bs={}", token())
}

/// The address of a browser-mode process that already runs (its state file names the port and it answers there).
pub fn running_url() -> Option<String> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(state_path()).ok()?).ok()?;
    let port = u16::try_from(v.get("port")?.as_u64()?).ok()?;
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(400)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    // no token yet: the server proves it holds it, so another program on the port never gets the token
    let nonce = bs_cli::hub::new_nonce();
    write!(s, "GET /bs-ping?c={nonce} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").ok()?;
    let mut r = String::new();
    let _ = s.read_to_string(&mut r);
    let want = format!("proof={}", bs_cli::hub::server_proof(token(), "browser", port, &nonce));
    let got = r.split_whitespace().find(|w| w.starts_with("proof=")).unwrap_or("");
    (r.contains("betterspice-browser") && bs_cli::hub::token_eq(got, &want)).then(|| url_for(port))
}

/// The page `url` (it holds the token) as a private file that leads to it: Linux and macOS show every program's command
/// line to other accounts, so the opener gets this file's path instead of the address.
#[cfg(unix)]
fn page_file(url: &str) -> std::io::Result<PathBuf> {
    let attr = url.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;");
    let p = crate::commands::config_dir().join("browser-open.html");
    keep_token(&p, &format!("<!doctype html><meta charset=\"utf-8\"><meta name=\"referrer\" content=\"no-referrer\"><meta http-equiv=\"refresh\" content=\"0;url={attr}\"><title>BetterSPICE</title><a href=\"{attr}\">BetterSPICE</a>\n"))?;
    Ok(p)
}

/// Opens `url` in the default browser.
pub fn open_url(url: &str) {
    // checks (tools/qa) drive the page themselves and must never open a tab in the user's browser
    if std::env::var_os("BSPICE_BROWSER_NO_OPEN").is_some() {
        log!("BetterSPICE: BSPICE_BROWSER_NO_OPEN is set, no browser opened for {}", url.split('?').next().unwrap_or(url));
        return;
    }
    #[cfg(unix)]
    let file;
    #[cfg(unix)]
    let url = if url.contains("?bs=") {
        match page_file(url) {
            Ok(p) => {
                file = p.to_string_lossy().into_owned();
                file.as_str()
            }
            Err(e) => {
                log!("BetterSPICE browser mode: cannot write the page file ({e}). Open {} yourself", url.split('?').next().unwrap_or(url));
                return;
            }
        }
    } else {
        url
    };
    #[cfg(target_os = "windows")]
    let r = {
        use std::os::windows::process::CommandExt;
        // rundll32 hands the URL to the registered browser without a console window or cmd's parsing of & and ^
        std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).creation_flags(0x0800_0000).spawn()
    };
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(url).spawn();
    if let Err(e) = r {
        log!("BetterSPICE browser mode: cannot open the browser ({e}). Open {} yourself", url.split('?').next().unwrap_or(url));
    }
}

/// View > Open in browser (the window): a tab of the running browser-mode process, else start one.
#[tauri::command]
pub fn browser_open() -> Result<(), String> {
    if let Some(url) = running_url() {
        open_url(&url);
        return Ok(());
    }
    let exe = std::env::current_exe().map_err(|e| format!("cannot find the app: {e}"))?;
    let mut c = std::process::Command::new(exe);
    c.arg(FLAG).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    c.spawn().map(|_| ()).map_err(|e| format!("cannot start BetterSPICE in browser mode: {e}"))
}

/// The BetterSPICE website (Help > BetterSPICE website).
pub const WEBSITE: &str = "https://bspicesim.com";

/// Help > BetterSPICE website: the website in the default browser. Only that address: the window cannot ask to open
/// anything else through it. `BSPICE_BROWSER_NO_OPEN` keeps the browser closed for checks, as for browser mode.
#[tauri::command]
pub fn open_website() -> Result<String, String> {
    open_url(WEBSITE);
    Ok(WEBSITE.to_string())
}

/// Help > Report a problem: the project's new-issue page. Only that address: the window gives the query (`title=..&body=..`,
/// already percent-encoded) and nothing else, and a query with any other character is refused.
pub const ISSUES: &str = "https://github.com/arwidcool/BetterSPICE/issues/new";

fn issue_url(query: &str) -> Result<String, String> {
    let q = query.trim_start_matches('?');
    if q.len() > 8000 || !q.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~%=&".contains(&b)) {
        return Err("The issue address can carry only a title and a body.".into());
    }
    Ok(if q.is_empty() { ISSUES.to_string() } else { format!("{ISSUES}?{q}") })
}

#[tauri::command]
pub fn open_issue_page(query: Option<String>) -> Result<String, String> {
    let url = issue_url(query.as_deref().unwrap_or(""))?;
    open_url(&url);
    Ok(ISSUES.to_string())
}

#[cfg(test)]
mod issue_tests {
    use super::*;
    #[test]
    fn the_issue_address_takes_only_a_title_and_a_body() {
        assert_eq!(issue_url("").unwrap(), ISSUES);
        assert_eq!(issue_url("?title=a%20b&body=x").unwrap(), format!("{ISSUES}?title=a%20b&body=x"));
        assert!(issue_url("body=x#frag").is_err());
        assert!(issue_url("body=x y").is_err());
        assert!(issue_url(&"a".repeat(8001)).is_err());
    }
}

/* ------------------------------------------------------------------ open tabs (event streams) */

struct Tabs {
    next: u64,
    tabs: Vec<(u64, Sender<String>)>,
    /// When the last tab closed, or the start: the idle clock.
    since: Instant,
}

fn tabs() -> &'static Mutex<Tabs> {
    static T: OnceLock<Mutex<Tabs>> = OnceLock::new();
    T.get_or_init(|| Mutex::new(Tabs { next: 1, tabs: Vec::new(), since: Instant::now() }))
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn broadcast(event: &str, payload: &str) {
    let msg = json!({ "event": event, "payload": serde_json::from_str::<Value>(payload).unwrap_or_else(|_| Value::String(payload.to_string())) }).to_string();
    let mut t = lock(tabs());
    if event == "agent://request" {
        if let Some((_, tx)) = t.tabs.last() {
            let _ = tx.send(msg);
        }
        return;
    }
    t.tabs.retain(|(_, tx)| tx.send(msg.clone()).is_ok());
}

/* ------------------------------------------------------------------ the server */

/// Starts browser mode: the server, the event forwarding, the idle exit. Returns the page's address (with the token).
pub fn start<R: Runtime>(app: tauri::AppHandle<R>) -> Result<String, String> {
    let mut last = String::new();
    // checks run their own copy on another port (BSPICE_BROWSER_PORT), beside a browser-mode app the user may have open
    let first = std::env::var("BSPICE_BROWSER_PORT").ok().and_then(|v| v.parse::<u16>().ok()).filter(|p| *p > 0).unwrap_or(PORT);
    let listener = (first..first.saturating_add(PORTS))
        .find_map(|p| match TcpListener::bind(("127.0.0.1", p)) {
            Ok(l) => Some(l),
            Err(e) => {
                last = format!("port {p}: {e}");
                None
            }
        })
        .ok_or_else(|| format!("no free port from {first} to {} ({last})", first.saturating_add(PORTS - 1)))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    ACTIVE.store(true, Ordering::Relaxed);
    let _ = std::fs::create_dir_all(crate::commands::config_dir());
    let _ = std::fs::write(state_path(), json!({ "port": port, "pid": std::process::id() }).to_string());
    for &ev in EVENTS {
        app.listen_any(ev, move |e| broadcast(ev, e.payload()));
    }
    let a = app.clone();
    std::thread::Builder::new()
        .name("bs-browser-accept".into())
        .spawn(move || {
            for s in listener.incoming().flatten() {
                if CONNS.fetch_add(1, Ordering::SeqCst) >= CONN_MAX {
                    CONNS.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let a = a.clone();
                let spawned = std::thread::Builder::new().name("bs-browser-conn".into()).spawn(move || {
                    serve_conn(a, s, port);
                    CONNS.fetch_sub(1, Ordering::SeqCst);
                });
                if spawned.is_err() {
                    CONNS.fetch_sub(1, Ordering::SeqCst);
                }
            }
        })
        .map_err(|e| e.to_string())?;
    let a = app.clone();
    let wait = idle();
    let _ = std::thread::Builder::new().name("bs-browser-idle".into()).spawn(move || loop {
        std::thread::sleep(Duration::from_secs(if wait.as_secs() < 20 { 1 } else { 5 }));
        let idle = {
            let t = lock(tabs());
            t.tabs.is_empty() && t.since.elapsed() >= wait
        };
        if idle {
            log!("BetterSPICE browser mode: no tab open for {} s, quitting", wait.as_secs());
            let _ = std::fs::remove_file(state_path());
            a.exit(0);
            return;
        }
    });
    log!("BetterSPICE browser mode on http://127.0.0.1:{port}/");
    Ok(url_for(port))
}

struct Req {
    method: String,
    path: String,
    query: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

/// One line of at most `max` bytes (with its line end), or None: the end of the stream, an error, or a longer line.
fn read_line_max<B: BufRead>(r: &mut B, max: usize) -> Option<String> {
    let mut line = String::new();
    let n = r.by_ref().take(max as u64).read_line(&mut line).ok()?;
    (n > 0 && (line.ends_with('\n') || n < max)).then_some(line)
}

/// The request line and headers, the body not read yet; at most [`HEAD_MAX`] bytes in all.
fn read_head<B: BufRead>(r: &mut B) -> Option<Req> {
    let line = read_line_max(r, HEAD_MAX)?;
    let mut head = line.len();
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();
    let mut headers = HashMap::new();
    loop {
        let h = read_line_max(r, HEAD_MAX.checked_sub(head)?.max(1))?;
        head += h.len();
        if head > HEAD_MAX {
            return None;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (target, String::new()),
    };
    Some(Req { method, path, query, headers, body: Vec::new() })
}

/// Does the request say a body follows?
fn has_body(req: &Req) -> bool {
    req.headers.contains_key("transfer-encoding") || req.headers.get("content-length").is_some_and(|v| v.trim() != "0")
}

/// The body the head announced, read into `req`; None for a body over [`BODY_MAX`] or one cut off. Memory grows with
/// what arrives, never with what a header claims.
fn read_body<B: BufRead>(r: &mut B, req: &mut Req) -> Option<()> {
    // browsers send a Content-Length; other clients may send the body in chunks
    let chunked = req.headers.get("transfer-encoding").is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    req.body = if chunked {
        read_chunked(r)?
    } else {
        let len = match req.headers.get("content-length") {
            Some(v) => v.trim().parse::<usize>().ok()?,
            None => 0,
        };
        if len > BODY_MAX {
            return None;
        }
        let mut body = Vec::with_capacity(len.min(1 << 20));
        r.by_ref().take(len as u64).read_to_end(&mut body).ok()?;
        (body.len() == len).then_some(body)?
    };
    Some(())
}

/// A whole request, head and body (the tests read requests this way).
#[cfg(test)]
fn read_req<B: BufRead>(r: &mut B) -> Option<Req> {
    let mut req = read_head(r)?;
    read_body(r, &mut req)?;
    Some(req)
}

/// A chunked request body (RFC 9112 7.1), trailers skipped.
fn read_chunked<B: BufRead>(r: &mut B) -> Option<Vec<u8>> {
    let mut body = Vec::new();
    loop {
        let line = read_line_max(r, LINE_MAX)?;
        let size = usize::from_str_radix(line.trim().split(';').next()?.trim(), 16).ok()?;
        if size == 0 {
            loop {
                let t = read_line_max(r, LINE_MAX)?;
                if t.trim().is_empty() {
                    return Some(body);
                }
            }
        }
        if body.len().checked_add(size)? > BODY_MAX {
            return None;
        }
        let at = body.len();
        r.by_ref().take(size as u64).read_to_end(&mut body).ok()?;
        if body.len() - at != size {
            return None;
        }
        let mut crlf = [0u8; 2];
        r.read_exact(&mut crlf).ok()?;
    }
}

/// Ends a connection after a refusal without a reset: stop sending, then read what the client still sends.
fn close(out: &mut TcpStream) {
    let _ = out.shutdown(std::net::Shutdown::Write);
    let _ = out.set_read_timeout(Some(Duration::from_millis(500)));
    let mut sink = [0u8; 4096];
    while matches!(out.read(&mut sink), Ok(n) if n > 0) {}
}

fn query_get<'a>(q: &'a str, key: &str) -> Option<&'a str> {
    q.split('&').find_map(|kv| kv.strip_prefix(key).and_then(|v| v.strip_prefix('=')))
}

/// Constant-time token comparison, the same one the agent hub uses.
fn token_ok(t: Option<&str>) -> bool {
    t.is_some_and(|t| bs_cli::hub::token_eq(t, token()))
}

const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

fn respond(s: &mut TcpStream, status: u16, ctype: &str, body: &[u8], extra: &[(&str, String)]) -> bool {
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        410 => "Gone",
        _ => "Error",
    };
    let mut h = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\n",
        body.len()
    );
    for (k, v) in extra {
        h.push_str(&format!("{k}: {v}\r\n"));
    }
    h.push_str("\r\n");
    s.write_all(h.as_bytes()).is_ok() && s.write_all(body).is_ok() && s.flush().is_ok()
}

fn serve_conn<R: Runtime>(app: tauri::AppHandle<R>, stream: TcpStream, port: u16) {
    let Ok(mut out) = stream.try_clone() else { return };
    let _ = stream.set_read_timeout(Some(READ_IDLE));
    let mut r = BufReader::new(stream);
    let own = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    while let Some(mut req) = read_head(&mut r) {
        // DNS rebinding: a page of another site that resolves its name to 127.0.0.1 sends its own Host
        if !req.headers.get("host").is_some_and(|h| own.iter().any(|o| o.eq_ignore_ascii_case(h))) {
            respond(&mut out, 403, "text/plain", b"wrong host", &[]);
            close(&mut out);
            return;
        }
        if req.headers.get("origin").is_some_and(|o| !own.iter().any(|h| o.eq_ignore_ascii_case(&format!("http://{h}")))) {
            respond(&mut out, 403, "text/plain", b"wrong origin", &[]);
            close(&mut out);
            return;
        }
        let header_token = req.headers.get("x-bs-token").cloned();
        let header_token = header_token.as_deref();
        // the token is checked before the body is read: a request without it never gets memory for a body
        let authed = if req.path.starts_with("/ipc/") || req.path == "/bs-ping" {
            token_ok(header_token)
        } else if req.path == "/events" {
            token_ok(query_get(&req.query, "t"))
        } else if let Some(rest) = req.path.strip_prefix("/bslive/") {
            token_ok(Some(rest.split_once('/').map_or(rest, |(t, _)| t)))
        } else {
            false
        };
        if has_body(&req) {
            if !authed {
                respond(&mut out, 403, "text/plain", b"no token", &[]);
                close(&mut out);
                return;
            }
            if read_body(&mut r, &mut req).is_none() {
                return;
            }
        }
        let ok = if let Some(cmd) = req.path.strip_prefix("/ipc/") {
            if req.method != "POST" || !token_ok(header_token) {
                respond(&mut out, 403, "text/plain", b"no token", &[])
            } else {
                let (status, ctype, body, rejected) = ipc(&app, cmd, &req);
                // a rejected command is an answer, not a failed request: the browser would log a 400 as a resource error
                let extra: &[(&str, String)] = if rejected { &[("X-BS-Error", String::new())] } else { &[] };
                respond(&mut out, status, ctype, &body, extra)
            }
        } else if req.path == "/events" {
            if token_ok(query_get(&req.query, "t")) {
                // an open stream only writes: the page's silence is no reason to close it
                let _ = out.set_read_timeout(None);
                events(out);
            } else {
                respond(&mut out, 403, "text/plain", b"no token", &[]);
            }
            return;
        } else if let Some(rest) = req.path.strip_prefix("/bslive/") {
            let (tok, op) = rest.split_once('/').unwrap_or((rest, ""));
            if !token_ok(Some(tok)) {
                respond(&mut out, 403, "text/plain", b"no token", &[])
            } else {
                live(&mut out, op, &req)
            }
        } else if req.path == "/bs-ping" {
            if token_ok(header_token) {
                {
                    let tabs = lock(tabs()).tabs.len();
                    let live = LIVE_CALLS.load(Ordering::Relaxed);
                    respond(&mut out, 200, "text/plain", format!("betterspice-browser {} tabs={tabs} live={live}", env!("CARGO_PKG_VERSION")).as_bytes(), &[])
                }
            } else if let Some(c) = query_get(&req.query, "c").filter(|c| bs_cli::hub::nonce_ok(c)) {
                // a second launch checks this server before it sends the token: a proof, never the token
                let proof = bs_cli::hub::server_proof(token(), "browser", port, c);
                respond(&mut out, 200, "text/plain", format!("betterspice-browser proof={proof}").as_bytes(), &[])
            } else {
                respond(&mut out, 403, "text/plain", b"no token", &[])
            }
        } else if req.method == "GET" || req.method == "HEAD" {
            asset(&app, &mut out, &req.path)
        } else {
            respond(&mut out, 404, "text/plain", b"not found", &[])
        };
        if !ok || req.headers.get("connection").is_some_and(|c| c.eq_ignore_ascii_case("close")) {
            close(&mut out);
            return;
        }
    }
}

/// A command through Tauri's own dispatcher, as the hidden host webview's page would send it.
/// (status, content type, body, rejected): a rejection (the command's error, or arguments it cannot take) comes back
/// with status 200 and the `X-BS-Error` header; the page's invoke rejects with the body.
fn ipc<R: Runtime>(app: &tauri::AppHandle<R>, cmd: &str, req: &Req) -> (u16, &'static str, Vec<u8>, bool) {
    let fail = |m: String| (200, "application/json", Value::String(m).to_string().into_bytes(), true);
    let Some(webview) = app.get_webview_window("main") else { return fail("the browser-mode host is gone".into()) };
    let url = match webview.url() {
        Ok(u) => u,
        Err(e) => return fail(format!("the browser-mode host has no address: {e}")),
    };
    let raw = req.headers.get("content-type").is_some_and(|c| c.starts_with("application/octet-stream"));
    let body = if raw {
        InvokeBody::Raw(req.body.clone())
    } else if req.body.is_empty() {
        InvokeBody::Json(json!({}))
    } else {
        match serde_json::from_slice(&req.body) {
            Ok(v) => InvokeBody::Json(v),
            Err(e) => return fail(format!("the arguments are not JSON: {e}")),
        }
    };
    let (tx, rx) = channel::<InvokeResponse>();
    let request = tauri::webview::InvokeRequest {
        cmd: cmd.to_string(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url,
        body,
        headers: tauri::http::HeaderMap::new(),
        invoke_key: app.invoke_key().to_string(),
    };
    webview.on_message(request, Box::new(move |_w, _cmd, response, _ok, _err| {
        let _ = tx.send(response);
    }));
    match rx.recv() {
        Ok(InvokeResponse::Ok(InvokeResponseBody::Json(s))) => (200, "application/json", s.into_bytes(), false),
        Ok(InvokeResponse::Ok(InvokeResponseBody::Raw(b))) => (200, "application/octet-stream", b, false),
        Ok(InvokeResponse::Err(e)) => (200, "application/json", e.0.to_string().into_bytes(), true),
        Err(_) => fail(format!("\"{cmd}\" gave no answer")),
    }
}

/// The event stream of one tab, until it closes.
fn events(mut out: TcpStream) {
    let (tx, rx) = channel::<String>();
    let id = {
        let mut t = lock(tabs());
        let id = t.next;
        t.next += 1;
        t.tabs.push((id, tx.clone()));
        id
    };
    // the browser hangs up when the tab closes or reloads: notice it at once (a write only fails a ping or two later),
    // so the tab count and the idle clock are right
    if let Ok(mut rd) = out.try_clone() {
        let _ = std::thread::Builder::new().name("bs-browser-tab".into()).spawn(move || {
            let mut sink = [0u8; 256];
            while matches!(rd.read(&mut sink), Ok(n) if n > 0) {}
            let _ = tx.send(String::new());
        });
    }
    let head ="HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: keep-alive\r\n\r\n: open\n\n";
    let mut alive = out.write_all(head.as_bytes()).is_ok() && out.flush().is_ok();
    while alive {
        let chunk = match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(m) if m.is_empty() => break,
            Ok(m) => format!("data: {m}\n\n"),
            Err(RecvTimeoutError::Timeout) => ": ping\n\n".to_string(),
            Err(RecvTimeoutError::Disconnected) => break,
        };
        alive = out.write_all(chunk.as_bytes()).is_ok() && out.flush().is_ok();
    }
    let mut t = lock(tabs());
    t.tabs.retain(|(i, _)| *i != id);
    if t.tabs.is_empty() {
        t.since = Instant::now();
    }
}

/// A native live engine call (live_native.rs), answered on this connection.
fn live(out: &mut TcpStream, op: &str, req: &Req) -> bool {
    LIVE_CALLS.fetch_add(1, Ordering::Relaxed);
    let uri = format!("http://bslive.localhost/{op}{}{}", if req.query.is_empty() { "" } else { "?" }, req.query);
    let method = if req.method == "OPTIONS" { tauri::http::Method::OPTIONS } else { tauri::http::Method::POST };
    let Ok(request) = tauri::http::Request::builder().method(method).uri(uri).body(req.body.clone()) else {
        return respond(out, 400, "text/plain", b"bad live call", &[]);
    };
    let (tx, rx) = channel();
    crate::live_native::handle_with(request, Box::new(move |r| {
        let _ = tx.send(r);
    }));
    match rx.recv() {
        Ok(r) => {
            let status = r.status().as_u16();
            let session = r.headers().get("x-bslive-session").and_then(|v| v.to_str().ok()).map(str::to_string);
            let extra: Vec<(&str, String)> = session.map(|s| vec![("x-bslive-session", s)]).unwrap_or_default();
            respond(out, status, "application/octet-stream", r.body(), &extra)
        }
        Err(_) => respond(out, 410, "text/plain", b"session ended", &[]),
    }
}

fn mime_of(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "ico" => "image/x-icon",
        "txt" | "csv" => "text/plain; charset=utf-8",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

/// A file of the UI: embedded in the app, or from `BSPICE_UI_DIST` (dev builds load the UI from a dev server).
fn asset<R: Runtime>(app: &tauri::AppHandle<R>, out: &mut TcpStream, path: &str) -> bool {
    let path = if path == "/" { "/index.html" } else { path };
    let Some(decoded) = asset_path(path) else {
        return respond(out, 404, "text/plain", b"not found", &[]);
    };
    let (bytes, mime) = match app.asset_resolver().get(decoded.clone()) {
        Some(a) => (a.bytes, a.mime_type),
        None => match std::env::var_os("BSPICE_UI_DIST").map(PathBuf::from).and_then(|d| std::fs::read(d.join(decoded.trim_start_matches('/'))).ok()) {
            Some(b) => (b, mime_of(&decoded).to_string()),
            None => return respond(out, 404, "text/plain", b"not found", &[]),
        },
    };
    let mut extra = vec![];
    if mime.starts_with("text/html") {
        // the app's rules, written here: Tauri's computed policy lists a hash for every file (55 kB of header). The UI has
        // no inline script; 'self' covers /ipc, /events and /bslive. Never inside a frame.
        extra.push(("Content-Security-Policy", CSP.to_string()));
    }
    respond(out, 200, &mime, &bytes, &extra)
}

/// The UI file a request path names, or None when the path could point outside the UI folder. The path is decoded first
/// (so `%2e%2e/` and `..%2f` are seen as the climb `../`), then `..` is refused, and after the one leading `/` nothing may
/// be a path of its own: an absolute path (`\\server\share`) or a drive prefix (`C:`, also `/C:/...`, on every system).
fn asset_path(path: &str) -> Option<String> {
    let decoded = percent_decode(path);
    let rel = decoded.trim_start_matches('/');
    let b = rel.as_bytes();
    let drive = b.first().is_some_and(u8::is_ascii_alphabetic) && b.get(1) == Some(&b':');
    if rel.is_empty() || decoded.contains("..") || drive || Path::new(rel).is_absolute() {
        return None;
    }
    Some(decoded)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() && b[i + 1].is_ascii_hexdigit() && b[i + 2].is_ascii_hexdigit() {
            out.push(u8::from_str_radix(&s[i + 1..i + 3], 16).unwrap_or(b'%'));
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_paths_and_reads_queries() {
        assert_eq!(percent_decode("/assets/a%20b.js"), "/assets/a b.js");
        assert_eq!(percent_decode("/x%2"), "/x%2");
        assert_eq!(query_get("a=1&t=abc&s=2", "t"), Some("abc"));
        assert_eq!(query_get("tt=1", "t"), None);
    }

    /// The asset path is decoded before it is judged: `%2e%2e/` and `..%2f` are the same climb as `../`, and a request
    /// path that names a drive (`/C:/Windows/win.ini`) must not reach the disk. The dev folder (`BSPICE_UI_DIST`) joins
    /// the path as a relative one, so a path of its own would leave the folder.
    #[test]
    fn a_ui_request_path_cannot_climb_out_of_the_ui_folder() {
        for bad in ["/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt", "/C:/Windows/win.ini", "/c:/Windows/win.ini", "/C:\\Windows\\win.ini"] {
            assert_eq!(asset_path(bad), None, "{bad}");
        }
        assert_eq!(asset_path("/index.html").as_deref(), Some("/index.html"));
        assert_eq!(asset_path("/assets/a%20b.js").as_deref(), Some("/assets/a b.js"));
        assert_eq!(asset_path("/assets/%E2%82%AC.svg").as_deref(), Some("/assets/€.svg"));
    }

    /// A broken escape is kept as typed, also when a byte after `%` starts a character of several bytes (it used to
    /// panic on that slice).
    #[test]
    fn percent_decoding_keeps_a_broken_escape() {
        assert_eq!(percent_decode("/x%2"), "/x%2");
        assert_eq!(percent_decode("/%€"), "/%€");
        assert_eq!(percent_decode("/a%zz"), "/a%zz");
    }

    #[test]
    fn tokens_are_long_hex_and_differ() {
        // (token() itself is not called: it keeps its file in the user's settings folder)
        let t = random_token();
        assert_eq!(t.len(), 64);
        assert!(t.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(t, random_token());
    }

    /// Only the user can read the token: whoever has it runs every app command while browser mode runs. A file an
    /// older version left readable by others (or another account put there) is replaced by a new token.
    #[cfg(unix)]
    #[test]
    fn the_token_file_is_private_to_the_user() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("bs-browser-token-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = d.join("config").join("browser-token");
        let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        let t = token_at(&p);
        assert_eq!(t.len(), 64);
        assert_eq!(mode(&p), 0o600, "token file");
        assert_eq!(mode(p.parent().unwrap()), 0o700, "token folder");
        assert_eq!(token_at(&p), t, "the token is kept");
        // a file others could read (an older version wrote it so, or another account put it there): its token may be
        // known, so a new one replaces it
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o644)).unwrap();
        let t2 = token_at(&p);
        assert_ne!(t2, t, "a token others could read is kept");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), t2, "the new token is kept");
        assert_eq!(mode(&p), 0o600, "an older readable file");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The token file's rule itself, given the facts a system reports. Windows metadata carries no mode or owner, so
    /// the Unix half is called here with the facts Linux and macOS report; the syscall half (metadata and the account
    /// running the process) is checked on Linux CI by the unix test `the_token_file_is_private_to_the_user`.
    #[test]
    fn a_token_file_others_could_read_is_not_private() {
        assert!(token_file_is_private(true, Some((0o600, 7)), 7), "a private file was refused");
        for mode in [0o644, 0o640, 0o604, 0o660, 0o601] {
            assert!(!token_file_is_private(true, Some((mode, 7)), 7), "a file at mode {mode:o} was taken for private");
        }
        assert!(!token_file_is_private(true, Some((0o600, 8)), 7), "a file of another account was taken for private");
        assert!(!token_file_is_private(true, Some((0o600, 0)), 7), "a root-owned file was taken for private");
        assert!(!token_file_is_private(false, Some((0o600, 7)), 7), "a path that is no file was taken for a token file");
        // Windows: the user's settings folder is private, so the file being a regular file is the rule
        assert!(token_file_is_private(true, None, 0));
        assert!(!token_file_is_private(false, None, 0));
    }

    /// The Windows file check under the rule: a token is read from a regular file only, so a folder named
    /// `browser-token` is not a token file. On Unix the mode and owner are the rest of the rule (the unix test above).
    #[cfg(not(unix))]
    #[test]
    fn a_token_that_is_not_a_regular_file_is_not_private() {
        let d = std::env::temp_dir().join(format!("bs-browser-tokenfile-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let file = d.join("browser-token");
        std::fs::write(&file, "ab".repeat(32)).unwrap();
        assert!(private_to_user(&file), "a token file was not taken for one");
        let dir = d.join("a-folder");
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!private_to_user(&dir), "a folder was taken for a token file");
        assert!(!private_to_user(&d.join("missing")), "a missing path was taken for a token file");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn reads_requests_with_a_length_or_in_chunks() {
        let raw = b"POST /ipc/app_info?x=1 HTTP/1.1\r\nHost: 127.0.0.1:47810\r\nContent-Length: 2\r\n\r\n{}GET / HTTP/1.1\r\nHost: a\r\n\r\n";
        let mut r = std::io::Cursor::new(&raw[..]);
        let a = read_req(&mut r).expect("first");
        assert_eq!((a.method.as_str(), a.path.as_str(), a.query.as_str(), a.body.as_slice()), ("POST", "/ipc/app_info", "x=1", &b"{}"[..]));
        assert_eq!(a.headers.get("host").map(String::as_str), Some("127.0.0.1:47810"));
        let b = read_req(&mut r).expect("second, same connection");
        assert_eq!((b.method.as_str(), b.path.as_str(), b.body.len()), ("GET", "/", 0));
        assert!(read_req(&mut r).is_none());
        let raw = b"POST /ipc/x HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"a\"\r\n3;ext=1\r\n:1}\r\n0\r\nX-Trailer: y\r\n\r\nGET /z HTTP/1.1\r\n\r\n";
        let mut r = std::io::Cursor::new(&raw[..]);
        assert_eq!(read_req(&mut r).expect("chunked").body, b"{\"a\":1}");
        assert_eq!(read_req(&mut r).expect("after the chunks").path, "/z");
        // a cut-off request is no request
        assert!(read_req(&mut std::io::Cursor::new(&b"POST / HTTP/1.1\r\nContent-Length: 9\r\n\r\n{}"[..])).is_none());
    }

    #[test]
    fn mime_types() {
        assert_eq!(mime_of("/a/b.wasm"), "application/wasm");
        assert!(mime_of("/index.html").starts_with("text/html"));
    }

    fn setup_config() {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            // the same scratch folder as tests.rs: token() and the state file never go to the user's settings folder
            let cfg = std::env::temp_dir().join(format!("bs-tauri-cfg-{}", std::process::id()));
            std::fs::create_dir_all(&cfg).unwrap();
            std::env::set_var("APPDATA", &cfg);
            std::env::set_var("USERPROFILE", &cfg);
            std::env::set_var("XDG_CONFIG_HOME", &cfg);
        });
    }

    fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
        setup_config();
        tauri::test::mock_builder().build(tauri::test::mock_context(tauri::test::noop_assets())).expect("mock app")
    }

    /// One raw HTTP request through the server's own connection handler, on a throw-away loopback port; the whole
    /// answer.
    fn raw_request(app: &tauri::App<tauri::test::MockRuntime>, make: impl FnOnce(u16) -> String) -> String {
        let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        let h = app.handle().clone();
        let t = std::thread::spawn(move || {
            let (s, _) = l.accept().unwrap();
            serve_conn(h, s, port);
        });
        let req = make(port);
        let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        c.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
        c.write_all(req.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = c.read_to_string(&mut out);
        // an event stream only ends when the page hangs up: close it before waiting for the handler
        drop(c);
        t.join().unwrap();
        out
    }

    /// A page of another site (its own Host, or an Origin) is refused before any command is reached, and the
    /// privileged endpoints need the token.
    #[test]
    fn requests_for_another_host_origin_or_without_the_token_are_refused() {
        let a = mock_app();
        let wrong_host = raw_request(&a, |p| format!("GET / HTTP/1.1\r\nHost: evil.example:{p}\r\nConnection: close\r\n\r\n"));
        assert!(wrong_host.starts_with("HTTP/1.1 403") && wrong_host.contains("wrong host"), "{wrong_host}");
        let wrong_origin = raw_request(&a, |p| format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n"));
        assert!(wrong_origin.starts_with("HTTP/1.1 403") && wrong_origin.contains("wrong origin"), "{wrong_origin}");
        for (method, target) in [("POST", "/ipc/app_info"), ("GET", "/events?x=1"), ("GET", "/bslive/live/op"), ("GET", "/bs-ping")] {
            let r = raw_request(&a, |p| format!("{method} {target} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
            assert!(r.starts_with("HTTP/1.1 403") && r.contains("no token"), "{target}: {r}");
        }
    }

    /// The UI files get the page policy: no inline script (wasm only), nothing embedded, no framing.
    #[test]
    fn a_ui_page_gets_the_content_policy() {
        let a = mock_app();
        let d = std::env::temp_dir().join(format!("bs-browser-csp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("index.html"), "<html><body>ui</body></html>").unwrap();
        std::env::set_var("BSPICE_UI_DIST", &d);
        let r = raw_request(&a, |p| format!("GET /index.html HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nConnection: close\r\n\r\n"));
        std::env::remove_var("BSPICE_UI_DIST");
        let _ = std::fs::remove_dir_all(&d);
        assert!(r.starts_with("HTTP/1.1 200"), "{r}");
        assert!(r.contains("Content-Security-Policy") && r.contains("object-src 'none'") && r.contains("frame-ancestors 'none'"), "no page policy: {r}");
    }

    /// A request head over the cap is no request (the connection is dropped before it is held in memory).
    #[test]
    fn a_request_head_over_the_cap_is_no_request() {
        let mut head = String::from("GET / HTTP/1.1\r\n");
        for i in 0..2000 {
            head.push_str(&format!("X-{i}: {}\r\n", "a".repeat(40)));
        }
        assert!(head.len() > HEAD_MAX, "{}", head.len());
        head.push_str("\r\n");
        assert!(read_req(&mut std::io::Cursor::new(head.as_bytes())).is_none(), "a request head over the cap was read");
        // a length over the body cap is refused before the body is held in memory
        assert!(read_req(&mut std::io::Cursor::new(&b"POST /ipc/x HTTP/1.1\r\nHost: a\r\nContent-Length: 1073741825\r\n\r\n"[..])).is_none());
    }

    /// A body source that counts every attempt to read it and offers nothing: the test proves a declared body over the
    /// cap is refused before a byte of it is asked for, and needs no 1 GiB buffer to do so.
    #[derive(Default)]
    struct NoBody {
        reads: usize,
    }

    impl Read for NoBody {
        fn read(&mut self, _buf: &mut [u8]) -> std::io::Result<usize> {
            self.reads += 1;
            Ok(0)
        }
    }

    impl BufRead for NoBody {
        fn fill_buf(&mut self) -> std::io::Result<&[u8]> {
            self.reads += 1;
            Ok(&[])
        }
        fn consume(&mut self, _n: usize) {}
    }

    /// A `Content-Length` over [`BODY_MAX`] is refused before the body is read: no byte of the body is taken from the
    /// connection, and no memory is set aside for the length the head claims.
    #[test]
    fn a_declared_body_over_the_cap_is_refused_before_it_is_read() {
        let mut req = Req { method: "POST".to_string(), path: "/ipc/x".to_string(), query: String::new(), headers: HashMap::new(), body: Vec::new() };
        req.headers.insert("content-length".to_string(), (BODY_MAX + 1).to_string());
        let mut body = NoBody::default();
        assert!(read_body(&mut body, &mut req).is_none(), "a body of {} declared bytes was read", BODY_MAX + 1);
        assert_eq!(body.reads, 0, "the body over the cap was read before the refusal");
        assert!(req.body.is_empty(), "memory was set aside for a body over the cap: {}", req.body.len());
    }

    /// Serves one chunk-size line, then counts every attempt to read the chunk's body.
    struct ChunkProbe {
        line: std::io::Cursor<Vec<u8>>,
        body_reads: usize,
    }

    impl ChunkProbe {
        fn new(line: String) -> Self {
            ChunkProbe { line: std::io::Cursor::new(line.into_bytes()), body_reads: 0 }
        }

        fn line_left(&self) -> bool {
            self.line.position() < self.line.get_ref().len() as u64
        }
    }

    impl Read for ChunkProbe {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.line_left() {
                self.line.read(buf)
            } else {
                self.body_reads += 1;
                Ok(0)
            }
        }
    }

    impl BufRead for ChunkProbe {
        fn fill_buf(&mut self) -> std::io::Result<&[u8]> {
            if self.line_left() {
                self.line.fill_buf()
            } else {
                self.body_reads += 1;
                Ok(&[])
            }
        }
        fn consume(&mut self, n: usize) {
            self.line.consume(n);
        }
    }

    /// A chunk-size line that alone would put the body over [`BODY_MAX`] is refused before any of its body is read: a
    /// chunk of 1 GiB is never held, and the connection is not fed into a buffer.
    #[test]
    fn a_chunked_body_over_the_cap_is_refused_before_it_is_read() {
        let mut input = ChunkProbe::new(format!("{:x}\r\n", BODY_MAX + 1));
        assert!(read_chunked(&mut input).is_none(), "a chunk of {} declared bytes was read", BODY_MAX + 1);
        assert_eq!(input.body_reads, 0, "the chunk body over the cap was read before the refusal");
    }

    /// A token file that is not 64 hex characters is not used as it is: a new token replaces it.
    #[test]
    fn a_token_file_of_the_wrong_shape_is_replaced() {
        let d = std::env::temp_dir().join(format!("bs-browser-badtoken-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("browser-token");
        for old in ["deadbeef".to_string(), "z".repeat(64)] {
            std::fs::write(&p, &old).unwrap();
            let t = token_at(&p);
            assert_ne!(t, old, "a token file of the wrong shape was used");
            assert_eq!(t.len(), 64);
            assert!(t.chars().all(|c| c.is_ascii_hexdigit()));
            assert_eq!(std::fs::read_to_string(&p).unwrap(), t);
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[cfg(test)]
#[path = "browser_trust_tests.rs"]
mod trust_tests;
