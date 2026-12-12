//! Agent hub: the control API core shared by the desktop app (`src-tauri/src/agent_api.rs`) and the
//! browser relay (`bspice serve`). See docs/AGENT_API.md.
//!
//! - Agents connect to `ws://127.0.0.1:47800/?token=<token>` (or send `auth` first) and speak JSON-RPC 2.0.
//! - Requests are forwarded to the UI (the webview through Tauri events, or a browser tab connected to
//!   `ws://127.0.0.1:47800/ui` in relay mode); the UI's reply goes back to the agent.
//! - The UI pushes events (`circuit.changed`, `sim.frame`, ...) which are fanned out to subscribed agents;
//!   `sim.frame` is throttled to 10 Hz per agent.
//! - Before it sends the token a client can make the server prove it holds the token: `prove {nonce}` answers
//!   [`server_proof`] for this port (the only call besides `auth` open before authentication).
//! - A few methods are answered by the hub itself (auth, prove, hello, subscribe, unsubscribe, ping) and some have
//!   a headless fallback when no UI is connected (list_examples, validate, simulate with `json`).
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::ErrorKind;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::{Message, WebSocket};

pub const DEFAULT_PORT: u16 = 47800;
pub const UI_TIMEOUT: Duration = Duration::from_secs(30);
/// Analyses run in the window can take minutes (`bspice mcp` waits up to 600 s for them): a 30 s cap made
/// `simulate` / `run_analysis` fail with -32003 while the window was still computing.
pub const UI_TIMEOUT_LONG: Duration = Duration::from_secs(600);

/// The address the control API listens on: the IPv4 loopback address and nothing else. A wildcard (`0.0.0.0`) or an
/// interface address would put the token-checked API on the network, and a program does not have to send an `Origin`
/// that [`origin_is_local`] could judge. Clients are told `127.0.0.1` (module docs, `docs/AGENT_API.md`). A function of
/// its own so the choice is tested on every platform; the bind itself then refuses a port another program holds.
fn listen_addr(port: u16) -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], port))
}

/// How long the hub waits for the window's answer to `method`.
pub fn ui_timeout(method: &str) -> Duration {
    match method {
        "simulate" | "run_analysis" | "tolerance" | "temp_sweep" => UI_TIMEOUT_LONG,
        _ => UI_TIMEOUT,
    }
}

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(5);
const WRITE_TIMEOUT: Duration = Duration::from_secs(10);
/// A connection that has not authenticated this long after its handshake is closed with E_AUTH (OR2 A1).
const AUTH_DEADLINE: Duration = Duration::from_secs(10);
/// Connections held at once: unauthenticated ones (handshake included) and authenticated ones (OR2 A1).
const MAX_UNAUTH: usize = 64;
const MAX_AUTH: usize = 32;
/// Largest message or frame before the connection has authenticated: an `auth` request is a few hundred bytes (OR2 A2).
const PRE_AUTH_MESSAGE: usize = 16 * 1024;
/// After authentication: tungstenite's own defaults (64 MiB message, 16 MiB frame).
const AUTH_MESSAGE: usize = 64 << 20;
const AUTH_FRAME: usize = 16 << 20;

fn ws_config(message: usize, frame: usize) -> tungstenite::protocol::WebSocketConfig {
    let mut c = tungstenite::protocol::WebSocketConfig::default();
    c.max_message_size = Some(message);
    c.max_frame_size = Some(frame);
    c
}

/// One counted connection: unauthenticated until `promote`. Dropping it frees the slot.
struct Slot {
    hub: Arc<Hub>,
    authed: bool,
}

impl Slot {
    fn take(hub: &Arc<Hub>) -> Option<Slot> {
        if hub.unauth.fetch_add(1, Ordering::SeqCst) >= hub.max_unauth.load(Ordering::SeqCst) {
            hub.unauth.fetch_sub(1, Ordering::SeqCst);
            return None;
        }
        Some(Slot { hub: hub.clone(), authed: false })
    }
    /// Move to the authenticated count; false when that is full.
    fn promote(&mut self) -> bool {
        if self.authed {
            return true;
        }
        if self.hub.auth.fetch_add(1, Ordering::SeqCst) >= self.hub.max_auth.load(Ordering::SeqCst) {
            self.hub.auth.fetch_sub(1, Ordering::SeqCst);
            return false;
        }
        self.hub.unauth.fetch_sub(1, Ordering::SeqCst);
        self.authed = true;
        true
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        (if self.authed { &self.hub.auth } else { &self.hub.unauth }).fetch_sub(1, Ordering::SeqCst);
    }
}

pub const EVENTS: &[&str] = &["circuit.changed", "selection.changed", "view.changed", "sim.state", "sim.diags", "sim.frame", "file.changed", "activity"];

/// Methods forwarded to the UI (and mirrored as MCP tools).
pub const METHODS: &[&str] = &[
    "open_circuit", "get_circuit", "save_circuit", "apply", "add_part", "add_wire", "set_param", "delete", "move", "select", "view_focus", "view_set",
    "open_panel", "set_mode", "show_trace", "annotate", "run_live", "pause", "simulate", "tolerance", "temp_sweep", "measure", "get_measurements", "get_energy", "get_waveform", "get_diags",
    "screenshot", "list_parts", "create_part", "list_examples",
];

#[derive(Debug, Clone)]
pub struct RpcError {
    pub code: i64,
    pub message: String,
    pub data: Option<Value>,
}

impl RpcError {
    pub fn new(code: i64, message: impl Into<String>) -> Self {
        RpcError { code, message: message.into(), data: None }
    }
    pub fn to_value(&self) -> Value {
        let mut v = json!({"code": self.code, "message": self.message});
        if let Some(d) = &self.data {
            v["data"] = d.clone();
        }
        v
    }
    pub fn from_value(v: &Value) -> Self {
        RpcError {
            code: v.get("code").and_then(|c| c.as_i64()).unwrap_or(-32000),
            message: v.get("message").and_then(|m| m.as_str()).map(|s| s.to_string()).unwrap_or_else(|| v.to_string()),
            data: v.get("data").cloned(),
        }
    }
}

pub const E_METHOD: i64 = -32601;
pub const E_PARAMS: i64 = -32602;
pub const E_AUTH: i64 = -32001;
pub const E_NO_UI: i64 = -32002;
pub const E_TIMEOUT: i64 = -32003;

/// A request on its way to the UI.
#[derive(Debug, Clone)]
pub struct UiRequest {
    pub rid: u64,
    pub method: String,
    pub params: Value,
    /// `ai:<name>`
    pub author: String,
}

impl UiRequest {
    pub fn to_value(&self) -> Value {
        json!({"jsonrpc": "2.0", "id": self.rid, "method": self.method, "params": self.params, "author": self.author})
    }
}

/// Where requests go: the Tauri webview or a browser tab.
pub trait UiLink: Send + Sync {
    fn send(&self, req: &UiRequest) -> Result<(), String>;
}

struct Client {
    id: u64,
    tx: Sender<String>,
    subs: Option<HashSet<String>>, // None = not subscribed
    last_frame: Option<Instant>,
}

pub struct Hub {
    token: String,
    pub token_path: Option<PathBuf>,
    /// Accept a UI connection on `/ui` (relay mode).
    accept_ui_ws: bool,
    ui: Mutex<Option<(u64, Arc<dyn UiLink>)>>,
    ui_ready: AtomicBool,
    pending: Mutex<HashMap<u64, Sender<Result<Value, RpcError>>>>,
    next: AtomicU64,
    clients: Mutex<Vec<Client>>,
    pub app_name: String,
    unauth: AtomicUsize,
    auth: AtomicUsize,
    max_unauth: AtomicUsize,
    max_auth: AtomicUsize,
    auth_deadline_ms: AtomicU64,
    /// The port [`Hub::listen`] serves: part of every proof, so a proof from a server on another port does not pass.
    port: AtomicU16,
}

/// Poison-tolerant guard: each write below is one replace/insert/remove/push, so a panic cannot leave the data invalid.
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Compare two tokens in constant time: every byte is read whatever the difference (the lengths are compared first;
/// tokens have a fixed, public length). The agent hub and browser mode (`src-tauri/src/browser.rs`) both use this.
pub fn token_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// HMAC-SHA256 (RFC 2104) of `msg` under `key`, as 64 hex digits.
pub fn hmac_hex(key: &[u8], msg: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let pad = |x: u8| k.iter().map(|b| b ^ x).collect::<Vec<u8>>();
    let inner = Sha256::new().chain_update(pad(0x36)).chain_update(msg).finalize();
    let outer = Sha256::new().chain_update(pad(0x5c)).chain_update(inner).finalize();
    outer.iter().map(|x| format!("{x:02x}")).collect()
}

/// The answer that shows a server holds `token`, for the client's `nonce`, bound to what it serves (`what`) and its
/// port. A client checks it before it sends the token (the control API's `prove`, browser mode's `/bs-ping`).
pub fn server_proof(token: &str, what: &str, port: u16, nonce: &str) -> String {
    hmac_hex(token.as_bytes(), format!("bspice-server-proof|{what}|{port}|{nonce}").as_bytes())
}

/// A client's nonce for [`server_proof`]: 32 bytes from the OS random source, 64 hex digits.
pub fn new_nonce() -> String {
    random_token()
}

/// A nonce a server answers: 32 to 128 hex digits.
pub fn nonce_ok(n: &str) -> bool {
    (32..=128).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_hexdigit())
}

/// 32 bytes from the OS: BCryptGenRandom on Windows, /dev/urandom elsewhere. The repo's std-only way, the same one
/// `mcp.rs` uses for task ids (a shared module there is a later, separate change).
#[cfg(windows)]
fn fill_os_random(buf: &mut [u8]) -> bool {
    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptGenRandom(algorithm: *mut std::ffi::c_void, buffer: *mut u8, len: u32, flags: u32) -> i32;
    }
    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;
    // SAFETY: `buf` is a valid mutable slice of `len` bytes and the system-preferred RNG takes no algorithm handle.
    unsafe { BCryptGenRandom(std::ptr::null_mut(), buf.as_mut_ptr(), buf.len() as u32, BCRYPT_USE_SYSTEM_PREFERRED_RNG) == 0 }
}

#[cfg(unix)]
fn fill_os_random(buf: &mut [u8]) -> bool {
    use std::io::Read;
    std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(buf)).is_ok()
}

#[cfg(not(any(windows, unix)))]
fn fill_os_random(_buf: &mut [u8]) -> bool {
    false
}

/// A new agent token: 32 bytes from the OS random source, 64 hex digits. Without an OS source (a platform without one)
/// the std-only fallback is a keyed hash over time, process id and a counter, still 64 hex digits.
fn random_token() -> String {
    let mut b = [0u8; 32];
    if !fill_os_random(&mut b) {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        let state = RandomState::new();
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        for (i, chunk) in b.chunks_mut(8).enumerate() {
            let mut h = state.build_hasher();
            h.write_u128(nanos);
            h.write_u32(std::process::id());
            h.write_usize(i);
            chunk.copy_from_slice(&h.finish().to_le_bytes()[..chunk.len()]);
        }
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// The app's settings folder: `%APPDATA%/BetterSPICE` (Windows), `$XDG_CONFIG_HOME|~/.config/BetterSPICE` elsewhere
/// (recent files, window state, log, user parts, update.json).
pub fn config_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from))
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .unwrap_or_else(std::env::temp_dir);
    base.join("BetterSPICE")
}

/// The agent token. Windows: `%USERPROFILE%/.bspice/agent-token`, outside AppData on purpose. A packaged app (the Claude
/// desktop app is one) has its writes to AppData redirected into a private copy, so an agent running under it read
/// another `agent-token` than the window the user started from Explorer, and every connection was refused (found
/// 2026-11-08). The user profile outside AppData is not redirected. Elsewhere: in [`config_dir`].
pub fn token_path() -> PathBuf {
    // tests and scripts point it at a scratch file: they must never write the user's token
    if let Some(p) = std::env::var_os("BSPICE_AGENT_TOKEN").filter(|p| !p.is_empty()) {
        return PathBuf::from(p);
    }
    #[cfg(windows)]
    if let Some(home) = std::env::var_os("USERPROFILE").filter(|h| !h.is_empty()) {
        return PathBuf::from(home).join(".bspice").join("agent-token");
    }
    config_dir().join("agent-token")
}

/// Where the token was before 0.2.3 (Windows: `%APPDATA%/BetterSPICE/agent-token`), kept up to date for older `bspice`.
/// None when `BSPICE_AGENT_TOKEN` names the file: a run pointed at its own token file (tests, scripts) neither reads
/// nor writes the user's token, also not the old copy. Before this a scratch run without its own APPDATA adopted the
/// token of the user's running app and wrote it into the scratch file.
fn old_token_path() -> Option<PathBuf> {
    if std::env::var_os("BSPICE_AGENT_TOKEN").is_some_and(|p| !p.is_empty()) {
        return None;
    }
    Some(config_dir().join("agent-token"))
}

fn token_in(p: &std::path::Path) -> Option<String> {
    std::fs::read_to_string(p).ok().map(|s| s.trim().to_string()).filter(|t| t.len() >= 16)
}

/// The app's token: the shared file, else the one an older version left in the settings folder, else a new one. Written
/// to the shared place (and the old one, for older clients) on every start, so the token every client reads is the one
/// of the window that is running. A file other accounts could read (Linux, macOS: group or others have access, or
/// another account owns it) is not trusted, its token may be known: a new token replaces it, in both files. The files
/// are created private from the start (see [`keep_token`]). Windows: the user's profile folder is private and nothing
/// is changed there.
pub fn load_or_create_token() -> Result<(String, PathBuf), String> {
    load_or_create_token_at(&token_path(), old_token_path().as_deref())
}

fn load_or_create_token_at(p: &std::path::Path, old: Option<&std::path::Path>) -> Result<(String, PathBuf), String> {
    // a token read from a file others could read is burnt: no file may keep it
    let burnt: Vec<String> = std::iter::once(p).chain(old).filter(|f| !private_to_user(f)).filter_map(token_in).collect();
    let usable = |f: &std::path::Path| token_in(f).filter(|t| private_to_user(f) && !burnt.contains(t));
    let t = usable(p).or_else(|| old.and_then(usable)).unwrap_or_else(random_token);
    for f in std::iter::once(p).chain(old) {
        if private_to_user(f) && token_in(f).as_deref() == Some(t.as_str()) {
            continue;
        }
        match keep_token(f, &t) {
            Ok(()) => {}
            Err(e) if f == p => return Err(format!("Cannot write the agent token file {}: {e}.", f.display())),
            Err(e) => eprintln!("BetterSPICE: Cannot write the agent token file {}: {e}. (only older bspice versions read it)", f.display()),
        }
    }
    Ok((t, p.to_path_buf()))
}

/// Write the token to a new file that is private from the start (mode 0600 in a 0700 folder it creates; Linux, macOS),
/// then move it over `p`, so there is no moment the token is readable by others. Same code path as the browser token
/// (`src-tauri/src/browser.rs`).
fn keep_token(p: &std::path::Path, t: &str) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(d) = p.parent().filter(|d| !d.as_os_str().is_empty()) {
        let mut b = std::fs::DirBuilder::new();
        b.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
        b.create(d)?;
    }
    let tmp = p.with_extension(format!("new{}", std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let r = o.open(&tmp).and_then(|mut f| f.write_all(t.as_bytes())).and_then(|()| std::fs::rename(&tmp, p));
    if r.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    r
}

/// The facts the token-file privacy check decides on. Unix reads them from the file itself; Windows has no mode or
/// owner bits and passes the profile folder's guarantee in (see [`private_to_user`]).
struct TokenFileFacts {
    is_file: bool,
    /// Unix permission bits (`std::os::unix::fs::MetadataExt::mode`).
    mode: u32,
    /// The file belongs to the user running this process.
    owned_by_me: bool,
}

/// A token file is private to the user when it is a regular file this user owns that the group and others cannot read,
/// write or enter (mode `& 0o077 == 0`). One decision for every platform so it is tested on every platform; Windows
/// has no mode bits and passes the profile folder's guarantee in as `0o600`, owned.
fn token_file_is_private(f: &TokenFileFacts) -> bool {
    f.is_file && f.mode & 0o077 == 0 && f.owned_by_me
}

/// Is the file `p` there, owned by this user, with no access for the group or others (Linux, macOS)? The token gives
/// control of the app: other users of the machine must not read it. Windows keeps the user's profile folder private
/// (the token lives under `%USERPROFILE%` and `%APPDATA%`), so there it is only "the file is there". Browser mode's
/// token file is held to the same rule.
pub fn private_to_user(p: &std::path::Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        extern "C" {
            fn geteuid() -> u32;
        }
        // SAFETY: geteuid takes no arguments, cannot fail and touches no memory.
        let me = unsafe { geteuid() };
        std::fs::metadata(p).is_ok_and(|m| token_file_is_private(&TokenFileFacts { is_file: m.is_file(), mode: m.mode(), owned_by_me: m.uid() == me }))
    }
    #[cfg(not(unix))]
    token_file_is_private(&TokenFileFacts { is_file: p.is_file(), mode: 0o600, owned_by_me: true })
}

/// Token for clients (MCP server): the shared file, else the one older app versions write.
pub fn read_token() -> Option<String> {
    token_in(&token_path()).or_else(|| old_token_path().and_then(|o| token_in(&o)))
}

/// Percent-encode everything but RFC 3986 unreserved characters (UTF-8 bytes), for a URL query value.
pub fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Inverse of [`pct_encode`] (`%XX` escapes; `+` stays `+`). Malformed escapes are kept as typed.
pub fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() && b[i + 1].is_ascii_hexdigit() && b[i + 2].is_ascii_hexdigit() {
            out.push(u8::from_str_radix(&s[i + 1..i + 3], 16).unwrap_or(b'%'));
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query(q: &str) -> HashMap<String, String> {
    q.split('&')
        .filter_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            Some((pct_decode(k), pct_decode(v)))
        })
        .collect()
}

fn origin_is_local(o: &str) -> bool {
    let o = o.to_ascii_lowercase();
    ["http://localhost", "http://127.0.0.1", "https://localhost", "http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"]
        .iter()
        .any(|p| o == *p || o.starts_with(&format!("{p}:")) || o.starts_with(&format!("{p}/")))
}

/// Origins whose pages may connect as the relay's UI (`/ui`) without the token: only those the user names in
/// `BSPICE_UI_ORIGIN` (comma separated). Any program can send an Origin header, so none is trusted by default.
fn ui_origin_ok(o: &str) -> bool {
    origin_listed(o, &std::env::var("BSPICE_UI_ORIGIN").unwrap_or_default())
}

fn origin_listed(o: &str, list: &str) -> bool {
    let o = o.trim_end_matches('/').to_ascii_lowercase();
    list.split(',').map(|s| s.trim().trim_end_matches('/').to_ascii_lowercase()).any(|a| !a.is_empty() && a == o)
}

impl Hub {
    pub fn new(token: String, token_path: Option<PathBuf>, accept_ui_ws: bool, app_name: &str) -> Arc<Hub> {
        Arc::new(Hub {
            token,
            token_path,
            accept_ui_ws,
            ui: Mutex::new(None),
            ui_ready: AtomicBool::new(false),
            pending: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            clients: Mutex::new(vec![]),
            app_name: app_name.into(),
            unauth: AtomicUsize::new(0),
            auth: AtomicUsize::new(0),
            max_unauth: AtomicUsize::new(MAX_UNAUTH),
            max_auth: AtomicUsize::new(MAX_AUTH),
            auth_deadline_ms: AtomicU64::new(AUTH_DEADLINE.as_millis() as u64),
            port: AtomicU16::new(0),
        })
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    /// Install the UI link (Tauri). `ready` turns true when the bridge announces itself (`bridge.ready` event).
    pub fn set_ui(&self, link: Arc<dyn UiLink>) {
        *lock(&self.ui) = Some((0, link));
    }

    pub fn ui_connected(&self) -> bool {
        lock(&self.ui).is_some() && self.ui_ready.load(Ordering::SeqCst)
    }

    pub fn agent_count(&self) -> usize {
        lock(&self.clients).len()
    }

    /// Forward a request to the UI and wait for its reply.
    pub fn request_ui(&self, method: &str, params: Value, author: &str, timeout: Duration) -> Result<Value, RpcError> {
        let link = lock(&self.ui).as_ref().map(|(_, l)| l.clone());
        let Some(link) = link.filter(|_| self.ui_ready.load(Ordering::SeqCst)) else {
            return Err(RpcError::new(
                E_NO_UI,
                format!("No BetterSPICE window is connected, so `{method}` cannot run. Open the desktop app and retry."),
            ));
        };
        let rid = self.next.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = channel();
        lock(&self.pending).insert(rid, tx);
        let req = UiRequest { rid, method: method.into(), params, author: author.into() };
        if let Err(e) = link.send(&req) {
            lock(&self.pending).remove(&rid);
            return Err(RpcError::new(E_NO_UI, format!("Could not pass `{method}` to the BetterSPICE window: {e}.")));
        }
        match rx.recv_timeout(timeout) {
            Ok(r) => r,
            Err(_) => {
                lock(&self.pending).remove(&rid);
                Err(RpcError::new(
                    E_TIMEOUT,
                    format!("The BetterSPICE window did not answer `{method}` within {} s. Reload it and retry.", timeout.as_secs()),
                ))
            }
        }
    }

    /// Answer every request still waiting for the window with `why` (E_NO_UI): a reloaded or closed window never
    /// replies, and agents used to wait for the full timeout (up to 600 s for an analysis).
    pub fn fail_pending(&self, why: &str) {
        let waiting: Vec<_> = self.pending.lock().unwrap_or_else(|e| e.into_inner()).drain().collect();
        for (_, tx) in waiting {
            let _ = tx.send(Err(RpcError::new(E_NO_UI, why))); // the waiter may have timed out already
        }
    }

    /// The UI's reply to request `rid`.
    pub fn reply(&self, rid: u64, result: Option<Value>, error: Option<Value>) {
        if let Some(tx) = lock(&self.pending).remove(&rid) {
            let r = match error {
                Some(e) if !e.is_null() => Err(RpcError::from_value(&e)),
                _ => Ok(result.unwrap_or(Value::Null)),
            };
            let _ = tx.send(r);
        }
    }

    /// An event from the UI: fan out to subscribed agents (sim.frame throttled to 10 Hz per agent).
    pub fn emit(&self, event: &str, data: Value) {
        if event == "bridge.ready" {
            self.ui_ready.store(true, Ordering::SeqCst);
        } else if event == "bridge.closed" {
            self.ui_ready.store(false, Ordering::SeqCst);
            self.fail_pending("the BetterSPICE window reloaded or closed before it answered. Call again once it is back");
        }
        let msg = json!({"jsonrpc": "2.0", "method": event, "params": data}).to_string();
        let mut cl = lock(&self.clients);
        let now = Instant::now();
        cl.retain_mut(|c| {
            let Some(subs) = &c.subs else { return true };
            if !(subs.contains("*") || subs.contains(event)) {
                return true;
            }
            if event == "sim.frame" {
                if let Some(t) = c.last_frame {
                    if now.duration_since(t) < Duration::from_millis(100) {
                        return true;
                    }
                }
                c.last_frame = Some(now);
            }
            c.tx.send(msg.clone()).is_ok()
        });
    }

    fn hello(&self, agent: &str) -> Value {
        json!({
            "app": self.app_name,
            "version": env!("CARGO_PKG_VERSION"),
            "agent": agent,
            "author": format!("ai:{agent}"),
            "ui": self.ui_connected(),
            "methods": METHODS,
            "events": EVENTS,
        })
    }

    /// Handle one agent request (already authenticated).
    pub fn handle(&self, client: u64, agent: &mut String, method: &str, params: Value) -> Result<Value, RpcError> {
        match method {
            "hello" | "auth" => {
                if let Some(a) = params.get("agent").and_then(|v| v.as_str()) {
                    *agent = sanitize_agent(a);
                }
                Ok(self.hello(agent))
            }
            "ping" => Ok(json!("pong")),
            "subscribe" => {
                let evs: HashSet<String> = match params.get("events").and_then(|v| v.as_array()) {
                    Some(a) => a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
                    None => ["*".to_string()].into_iter().collect(),
                };
                for e in &evs {
                    if e != "*" && !EVENTS.contains(&e.as_str()) {
                        return Err(RpcError::new(E_PARAMS, format!("Unknown event `{e}`. Events: {}.", EVENTS.join(", "))));
                    }
                }
                let mut cl = lock(&self.clients);
                if let Some(c) = cl.iter_mut().find(|c| c.id == client) {
                    c.subs = Some(evs.clone());
                }
                Ok(json!({"subscribed": evs.into_iter().collect::<Vec<_>>()}))
            }
            "unsubscribe" => {
                let mut cl = lock(&self.clients);
                if let Some(c) = cl.iter_mut().find(|c| c.id == client) {
                    c.subs = None;
                }
                Ok(json!({"subscribed": []}))
            }
            _ => {
                let author = format!("ai:{agent}");
                let p = if params.is_null() { json!({}) } else { params };
                match self.request_ui(method, p.clone(), &author, ui_timeout(method)) {
                    Err(e) if e.code == E_NO_UI || e.code == E_METHOD => match native(method, &p) {
                        Some(r) => r,
                        None if e.code == E_METHOD => Err(RpcError::new(E_METHOD, format!("Unknown method `{method}`. Methods: {}.", METHODS.join(", ")))),
                        None => Err(e),
                    },
                    other => other,
                }
            }
        }
    }

    /// Start listening on 127.0.0.1:`port` (background thread). Errors name the port and the likely cause.
    pub fn listen(self: &Arc<Self>, port: u16) -> Result<(), String> {
        let l = TcpListener::bind(listen_addr(port)).map_err(|e| {
            format!("Cannot listen on 127.0.0.1:{port}: {e}. Another BetterSPICE window or `bspice serve` probably owns the port. Close it or pass --port.")
        })?;
        self.port.store(port, Ordering::SeqCst);
        let hub = self.clone();
        std::thread::Builder::new()
            .name("bs-agent-accept".into())
            .spawn(move || {
                for s in l.incoming().flatten() {
                    let h = hub.clone();
                    let Some(slot) = Slot::take(&hub) else {
                        // too many connections that have not authenticated: drop this one without a thread
                        continue;
                    };
                    if let Err(e) = std::thread::Builder::new().name("bs-agent-conn".into()).spawn(move || h.connection(s, slot)) {
                        eprintln!("BetterSPICE control API: cannot start a thread for a new connection ({e}). It was dropped");
                    }
                }
            })
            .map_err(|e| format!("Cannot start the control API thread: {e}."))?;
        Ok(())
    }

    fn connection(self: Arc<Self>, stream: TcpStream, mut slot: Slot) {
        // a client that connects and says nothing held a thread for good, and one that stops reading blocked its thread
        // in `send` while its events piled up in memory: the handshake has a deadline, and a stuck write ends the connection
        let _ = stream.set_read_timeout(Some(HANDSHAKE_TIMEOUT));
        let _ = stream.set_write_timeout(Some(WRITE_TIMEOUT));
        let mut path = String::from("/");
        let mut query = HashMap::new();
        let mut origin: Option<String> = None;
        let mut bearer: Option<String> = None;
        let cb = |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
            path = req.uri().path().to_string();
            query = parse_query(req.uri().query().unwrap_or(""));
            origin = req.headers().get("origin").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
            bearer = req.headers().get("authorization").and_then(|v| v.to_str().ok()).and_then(|s| s.strip_prefix("Bearer ")).map(|s| s.to_string());
            Ok(resp)
        };
        let Ok(mut ws) = tungstenite::accept_hdr_with_config(stream, cb, Some(ws_config(PRE_AUTH_MESSAGE, PRE_AUTH_MESSAGE))) else { return };
        let token_ok = query.get("token").is_some_and(|t| token_eq(t, &self.token)) || bearer.as_deref().is_some_and(|t| token_eq(t, &self.token));
        // Browsers always send Origin; reject cross-site pages that are not local.
        if let Some(o) = &origin {
            if !origin_is_local(o) && !token_ok {
                let _ = ws.send(Message::text(json!({"jsonrpc":"2.0","method":"error","params":{"message": format!("Origin {o} is not allowed to use the BetterSPICE control API.")}}).to_string()));
                let _ = ws.close(None);
                return;
            }
        }
        if path.trim_end_matches('/') == "/ui" {
            if !self.accept_ui_ws {
                let _ = ws.send(Message::text(json!({"jsonrpc":"2.0","method":"error","params":{"message":"This server is the desktop app. The UI side is the app's own window. /ui is only served by `bspice serve`."}}).to_string()));
                let _ = ws.close(None);
                return;
            }
            if origin.as_deref().map(ui_origin_ok).unwrap_or(false) || token_ok {
                drop(slot);
                ws.set_config(|c| {
                    c.max_message_size = Some(AUTH_MESSAGE);
                    c.max_frame_size = Some(AUTH_FRAME);
                });
                self.ui_connection(ws);
            } else {
                let _ = ws.close(None);
            }
            return;
        }
        let agent = query.get("agent").map(|a| sanitize_agent(a)).unwrap_or_else(|| "agent".into());
        if token_ok && !slot.promote() {
            let _ = ws.send(Message::text(json!({"jsonrpc":"2.0","method":"error","params":{"code":E_AUTH,"message":"Too many connections to the BetterSPICE control API."}}).to_string()));
            let _ = ws.close(None);
            return;
        }
        if token_ok {
            ws.set_config(|c| {
                c.max_message_size = Some(AUTH_MESSAGE);
                c.max_frame_size = Some(AUTH_FRAME);
            });
        }
        self.agent_connection(ws, token_ok, agent, slot);
    }

    fn agent_connection(self: Arc<Self>, mut ws: WebSocket<TcpStream>, mut authed: bool, mut agent: String, mut slot: Slot) {
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = channel::<String>();
        lock(&self.clients).push(Client { id, tx: tx.clone(), subs: None, last_frame: None });
        let _ = ws.get_ref().set_read_timeout(Some(Duration::from_millis(25)));
        let deadline = Instant::now() + Duration::from_millis(self.auth_deadline_ms.load(Ordering::SeqCst));
        // Requests are handled on worker threads so a slow UI call never blocks events or other requests.
        loop {
            if !authed && Instant::now() >= deadline {
                // an idle unauthenticated socket held a thread for good (OR2 A1)
                let _ = ws.send(Message::text(json!({"jsonrpc":"2.0","id":null,"error":{"code":E_AUTH,"message":"Not authenticated in time: the connection was closed. Connect with ?token=<token> or call auth {token} within a few seconds."}}).to_string()));
                let _ = ws.close(None);
                let _ = ws.flush();
                break;
            }
            match ws.read() {
                Ok(Message::Text(t)) => {
                    if !authed && t.len() > 4096 {
                        // never parse a big message from a client that has not authenticated (OR2 A2)
                        let _ = ws.send(Message::text(json!({"jsonrpc":"2.0","id":null,"error":{"code":E_AUTH,"message":"Not authenticated: the message is too large for a client that has not called auth {token}."}}).to_string()));
                        let _ = ws.close(None);
                        let _ = ws.flush();
                        break;
                    }
                    let Ok(v) = serde_json::from_str::<Value>(&t) else {
                        let _ = tx.send(json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error: the message is not valid JSON."}}).to_string());
                        continue;
                    };
                    if v.is_array() {
                        let _ = tx.send(json!({"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Batch requests are not supported: send one JSON-RPC request per message."}}).to_string());
                        continue;
                    }
                    let rid = v.get("id").cloned().unwrap_or(Value::Null);
                    // a request without a string `method` was forwarded to the window as `` and answered "no window
                    // is connected" (or nothing at all)
                    let Some(method) = v.get("method").and_then(|m| m.as_str()).filter(|m| !m.is_empty()).map(|m| m.to_string()) else {
                        if !rid.is_null() || v.get("result").is_none() && v.get("error").is_none() {
                            let _ = tx.send(json!({"jsonrpc":"2.0","id":rid,"error":{"code":-32600,"message":"Invalid Request: the message needs a string `method` (see docs/AGENT_API.md)."}}).to_string());
                        }
                        continue;
                    };
                    let params = v.get("params").cloned().unwrap_or(Value::Null);
                    if method == "prove" {
                        // the client checks the server before it sends the token: an HMAC of its nonce, never the token
                        let r = match params.get("nonce").and_then(|n| n.as_str()).filter(|n| nonce_ok(n)) {
                            Some(n) => Ok(json!({"proof": server_proof(&self.token, "control-api", self.port.load(Ordering::SeqCst), n)})),
                            None => Err(RpcError::new(-32602, "prove needs a nonce of 32 to 128 hex digits.")),
                        };
                        let _ = tx.send(rpc_response(&rid, r).to_string());
                        continue;
                    }
                    if !authed {
                        if method == "auth" && params.get("token").and_then(|t| t.as_str()).is_some_and(|t| token_eq(t, &self.token)) {
                            if !slot.promote() {
                                let _ = tx.send(json!({"jsonrpc":"2.0","id":rid,"error":{"code":E_AUTH,"message":"Too many connections to the BetterSPICE control API."}}).to_string());
                                let _ = drain(&mut ws, &rx);
                                break;
                            }
                            authed = true;
                            ws.set_config(|c| {
                                c.max_message_size = Some(AUTH_MESSAGE);
                                c.max_frame_size = Some(AUTH_FRAME);
                            });
                        } else {
                            let path = self.token_path.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| token_path().display().to_string());
                            let _ = tx.send(json!({"jsonrpc":"2.0","id":rid,"error":{"code":E_AUTH,"message":format!("Not authenticated. Connect with ?token=<token> or call auth {{token}} first. The token is in {path}.")}}).to_string());
                            continue;
                        }
                    }
                    if method == "hello" || method == "auth" || method == "subscribe" || method == "unsubscribe" || method == "ping" {
                        let r = self.handle(id, &mut agent, &method, params);
                        if !rid.is_null() {
                            let _ = tx.send(rpc_response(&rid, r).to_string());
                        }
                        continue;
                    }
                    let hub = self.clone();
                    let tx2 = tx.clone();
                    let mut ag = agent.clone();
                    std::thread::spawn(move || {
                        let r = hub.handle(id, &mut ag, &method, params);
                        if !rid.is_null() {
                            let _ = tx2.send(rpc_response(&rid, r).to_string());
                        }
                    });
                }
                Ok(Message::Ping(p)) => {
                    let _ = ws.send(Message::Pong(p));
                }
                Ok(Message::Close(_)) => break,
                Ok(_) => {}
                Err(tungstenite::Error::Io(e)) if e.kind() == ErrorKind::WouldBlock || e.kind() == ErrorKind::TimedOut => {}
                Err(_) => break,
            }
            if !drain(&mut ws, &rx) {
                break;
            }
        }
        lock(&self.clients).retain(|c| c.id != id);
    }

    /// Relay mode: a browser tab is the UI. Requests go out as JSON-RPC requests; replies and events come back.
    fn ui_connection(self: Arc<Self>, mut ws: WebSocket<TcpStream>) {
        let (tx, rx) = channel::<String>();
        struct WsLink(Mutex<Sender<String>>);
        impl UiLink for WsLink {
            fn send(&self, req: &UiRequest) -> Result<(), String> {
                lock(&self.0).send(req.to_value().to_string()).map_err(|_| "the browser tab disconnected".to_string())
            }
        }
        let link_id = self.next.fetch_add(1, Ordering::SeqCst);
        *lock(&self.ui) = Some((link_id, Arc::new(WsLink(Mutex::new(tx)))));
        self.ui_ready.store(true, Ordering::SeqCst);
        eprintln!("bspice serve: browser UI connected");
        let _ = ws.get_ref().set_read_timeout(Some(Duration::from_millis(25)));
        loop {
            match ws.read() {
                Ok(Message::Text(t)) => {
                    let Ok(v) = serde_json::from_str::<Value>(&t) else { continue };
                    if let Some(id) = v.get("id").and_then(|i| i.as_u64()) {
                        if v.get("method").is_none() {
                            self.reply(id, v.get("result").cloned(), v.get("error").cloned());
                            continue;
                        }
                    }
                    if let Some(m) = v.get("method").and_then(|m| m.as_str()) {
                        let data = v.get("params").cloned().unwrap_or(Value::Null);
                        if m == "event" {
                            let ev = data.get("event").and_then(|e| e.as_str()).unwrap_or("").to_string();
                            self.emit(&ev, data.get("data").cloned().unwrap_or(Value::Null));
                        } else {
                            self.emit(m, data);
                        }
                    }
                }
                Ok(Message::Close(_)) => break,
                Ok(_) => {}
                Err(tungstenite::Error::Io(e)) if e.kind() == ErrorKind::WouldBlock || e.kind() == ErrorKind::TimedOut => {}
                Err(_) => break,
            }
            if !drain(&mut ws, &rx) {
                break;
            }
        }
        let mut ui = lock(&self.ui);
        if ui.as_ref().map(|(i, _)| *i == link_id).unwrap_or(false) {
            *ui = None;
            self.ui_ready.store(false, Ordering::SeqCst);
            drop(ui);
            self.fail_pending("the browser tab disconnected before it answered. Call again once it is back");
        }
        eprintln!("bspice serve: browser UI disconnected");
    }
}

fn drain(ws: &mut WebSocket<TcpStream>, rx: &Receiver<String>) -> bool {
    loop {
        match rx.recv_timeout(Duration::from_millis(0)) {
            Ok(m) => {
                if ws.send(Message::text(m)).is_err() {
                    return false;
                }
            }
            Err(RecvTimeoutError::Timeout) => return true,
            Err(RecvTimeoutError::Disconnected) => return true,
        }
    }
}

pub fn rpc_response(id: &Value, r: Result<Value, RpcError>) -> Value {
    match r {
        Ok(v) => json!({"jsonrpc": "2.0", "id": id, "result": v}),
        Err(e) => json!({"jsonrpc": "2.0", "id": id, "error": e.to_value()}),
    }
}

pub fn sanitize_agent(a: &str) -> String {
    let s: String = a.chars().filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' ')).take(40).collect();
    let s = s.trim().to_string();
    if s.is_empty() {
        "agent".into()
    } else {
        s
    }
}

/// Headless fallbacks used when no UI is connected (or the UI does not implement the method).
/// `list_examples` filters: `query` (every word must appear in the name, file, category or description),
/// `category` (exact, case-insensitive), then `offset` / `limit`.
pub fn filter_examples(list: Vec<crate::examples::ExampleInfo>, p: &Value) -> Vec<crate::examples::ExampleInfo> {
    let words: Vec<String> = p.get("query").and_then(|v| v.as_str()).unwrap_or("").to_lowercase().split_whitespace().map(|s| s.to_string()).collect();
    let cat = p.get("category").and_then(|v| v.as_str()).map(|s| s.to_lowercase());
    let offset = p.get("offset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    let limit = p.get("limit").and_then(|v| v.as_u64()).map(|n| n as usize).unwrap_or(usize::MAX);
    list.into_iter()
        .filter(|e| cat.as_ref().is_none_or(|c| e.category.to_lowercase() == *c))
        .filter(|e| {
            let hay = format!("{} {} {} {}", e.name, e.file, e.category, e.description).to_lowercase();
            words.iter().all(|w| hay.contains(w.as_str()))
        })
        .skip(offset)
        .take(limit)
        .collect()
}

pub fn native(method: &str, p: &Value) -> Option<Result<Value, RpcError>> {
    let diag_err = |d: Vec<crate::diag::DiagJson>| {
        let first = d.iter().find(|x| x.is_error()).or(d.first()).map(|x| format!("{} {}", x.message, x.fix)).unwrap_or_default();
        RpcError { code: -32010, message: first, data: Some(json!({"diags": d})) }
    };
    match method {
        "list_examples" => Some(match crate::examples::find_examples_dir() {
            Some(d) => Ok(serde_json::to_value(filter_examples(crate::examples::list_examples(&d), p)).unwrap_or(Value::Null)),
            None => Err(RpcError::new(-32010, "No examples folder found. Set BSPICE_EXAMPLES to the folder holding the .bsc examples.")),
        }),
        "list_parts" | "create_part" => Some(crate::mcp::Headless::default().call(method, p)),
        "validate" => {
            let j = p.get("json").map(|v| if v.is_string() { v.as_str().unwrap().to_string() } else { v.to_string() })?;
            Some(Ok(json!({"diags": crate::sim::validate(&j)})))
        }
        "simulate" => {
            let j = p.get("json").map(|v| if v.is_string() { v.as_str().unwrap().to_string() } else { v.to_string() })?;
            let a = p.get("analysis").and_then(|v| v.as_str()).unwrap_or("op");
            Some(crate::sim::simulate(&j, a, p.get("params").unwrap_or(p)).map_err(diag_err))
        }
        _ => None,
    }
}

#[cfg(test)]
mod token_tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("bs-token-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_new_token_is_kept_and_leaves_no_temp_file() {
        let d = scratch("new");
        let p = d.join("cfg").join("agent-token");
        let (t, got) = load_or_create_token_at(&p, None).unwrap();
        assert_eq!(got, p);
        assert_eq!(t.len(), 64);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), t);
        assert_eq!(load_or_create_token_at(&p, None).unwrap().0, t, "a private token is kept");
        assert_eq!(std::fs::read_dir(p.parent().unwrap()).unwrap().count(), 1, "no temp file left");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    fn mode(p: &std::path::Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(p).unwrap().permissions().mode() & 0o777
    }

    /// Created private from the start, the folder too (not chmod after the write).
    #[cfg(unix)]
    #[test]
    fn a_new_token_file_is_private_from_the_start() {
        let d = scratch("mode");
        let p = d.join("cfg").join("agent-token");
        let old = d.join("old").join("agent-token");
        load_or_create_token_at(&p, Some(&old)).unwrap();
        assert_eq!(mode(&p), 0o600, "token file");
        assert_eq!(mode(&old), 0o600, "old copy");
        assert_eq!(mode(p.parent().unwrap()), 0o700, "token folder");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A file others could read (an older version wrote it so, or another account put it there): its token may be known,
    /// so a new one replaces it, in both files.
    #[cfg(unix)]
    #[test]
    fn a_token_file_others_could_read_is_rotated() {
        use std::os::unix::fs::PermissionsExt;
        let d = scratch("rotate");
        let p = d.join("cfg").join("agent-token");
        let old = d.join("old").join("agent-token");
        let (t, _) = load_or_create_token_at(&p, Some(&old)).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o644)).unwrap();
        let (t2, _) = load_or_create_token_at(&p, Some(&old)).unwrap();
        assert_ne!(t2, t, "a token others could read is kept");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), t2);
        assert_eq!(std::fs::read_to_string(&old).unwrap(), t2, "the old copy follows");
        assert_eq!(mode(&p), 0o600);
        // the old copy alone readable by others: it is not adopted either
        std::fs::set_permissions(&old, std::fs::Permissions::from_mode(0o640)).unwrap();
        let (t3, _) = load_or_create_token_at(&p, Some(&old)).unwrap();
        assert_ne!(t3, t2);
        assert_eq!(mode(&old), 0o600);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The privacy decision every platform uses: a regular file this user owns, with no access for the group or
    /// others. Windows passes its profile folder's guarantee in (a file that is there is private, `0o600`, owned);
    /// Unix passes the real mode and owner, so a token file another account could read is not private and is rotated.
    #[test]
    fn a_token_file_other_accounts_could_read_is_not_private() {
        let file = |mode: u32, owned_by_me: bool| TokenFileFacts { is_file: true, mode, owned_by_me };
        assert!(token_file_is_private(&file(0o600, true)), "0600 is private");
        assert!(token_file_is_private(&file(0o400, true)), "0400 is private");
        assert!(token_file_is_private(&file(0o700, true)), "0700 is private");
        for mode in [0o644, 0o640, 0o604, 0o660, 0o606, 0o666, 0o777, 0o601, 0o610, 0o701] {
            assert!(!token_file_is_private(&file(mode, true)), "{mode:04o} lets the group or others in");
        }
        assert!(!token_file_is_private(&file(0o600, false)), "a file another account owns is not private to this user");
        assert!(!token_file_is_private(&TokenFileFacts { is_file: false, mode: 0o600, owned_by_me: true }), "a missing file is not private");
    }

    /// The decision is wired to the real file on every platform: the file a new token is kept in is private and a
    /// path with no file is not. On Windows this is the `is_file` branch, which keeps the profile folder's guarantee.
    #[test]
    fn a_token_file_that_is_there_is_private_and_a_missing_one_is_not() {
        let d = scratch("there");
        let p = d.join("cfg").join("agent-token");
        assert!(!private_to_user(&p), "a missing token file is not private");
        load_or_create_token_at(&p, None).unwrap();
        assert!(private_to_user(&p), "the file a new token is kept in is private");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// On Unix the decision reads the file's real mode and owner: 0600 is private, 0644 is readable by others.
    #[cfg(unix)]
    #[test]
    fn the_privacy_decision_reads_the_real_file_mode_on_unix() {
        use std::os::unix::fs::PermissionsExt;
        let d = scratch("decide");
        let p = d.join("cfg").join("agent-token");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, "0123456789abcdef").unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert!(private_to_user(&p), "0600 is private");
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(!private_to_user(&p), "0644 is readable by others");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The token compare is constant time: one comparison for the agent token and the browser token, true only for the
    /// same bytes.
    #[test]
    fn the_shared_token_compare_takes_equal_tokens_only() {
        assert!(token_eq("0123456789abcdef", "0123456789abcdef"));
        assert!(!token_eq("0123456789abcdef", "0123456789abcdee"), "same length, one byte differs");
        assert!(!token_eq("0123456789abcdef", "0123456789abcde"), "shorter");
        assert!(!token_eq("0123456789abcdef", "0123456789abcdef0"), "longer");
        assert!(!token_eq("", "0"));
        assert!(token_eq("", ""));
    }

    /// A new agent token comes from the OS random source.
    #[cfg(any(windows, unix))]
    #[test]
    fn a_new_token_comes_from_the_os_random_source() {
        let mut a = [0u8; 32];
        assert!(fill_os_random(&mut a), "no OS random source on this platform");
        let mut b = [0u8; 32];
        assert!(fill_os_random(&mut b));
        assert_ne!(a, b, "the OS source repeated itself");
        assert!(a.iter().any(|x| *x != 0));
    }

    #[test]
    fn a_new_token_is_64_hex_digits_and_differs_from_the_next() {
        let t = random_token();
        assert_eq!(t.len(), 64);
        assert!(t.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(t, random_token());
    }

    /// A file too short to be an agent token is not used as one: a new token is made and kept in its place.
    #[test]
    fn a_token_file_shorter_than_a_token_is_replaced() {
        let d = scratch("short");
        let p = d.join("cfg").join("agent-token");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, "deadbeef").unwrap();
        let (t, _) = load_or_create_token_at(&p, None).unwrap();
        assert_ne!(t, "deadbeef", "a short token file was used as it was");
        assert_eq!(t.len(), 64);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), t);
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[cfg(test)]
mod conn_tests {
    use super::*;
    use std::net::{IpAddr, Ipv4Addr};

    fn free_port() -> u16 {
        TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port()
    }

    fn connect(port: u16) -> WebSocket<TcpStream> {
        let s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        tungstenite::client(format!("ws://127.0.0.1:{port}/"), s).unwrap().0
    }

    /// A WebSocket client with extra handshake headers (origin, bearer token) for the path `path`.
    fn connect_with(port: u16, path: &str, headers: &[(&str, &str)]) -> WebSocket<TcpStream> {
        let s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut b = tungstenite::http::Request::builder()
            .uri(format!("ws://127.0.0.1:{port}{path}"))
            .header("Host", format!("127.0.0.1:{port}"))
            // a hand-built request carries its own WebSocket key (a client built from a URL makes one)
            .header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
            .header("Sec-WebSocket-Version", "13")
            .header("Connection", "Upgrade")
            .header("Upgrade", "websocket");
        for (k, v) in headers {
            b = b.header(*k, *v);
        }
        let req = b.body(()).unwrap();
        tungstenite::client(req, s).unwrap().0
    }

    /// The hub answered with `what` (an error frame, or the close that follows it).
    fn refused_with(ws: &mut WebSocket<TcpStream>, what: &str) -> bool {
        for _ in 0..4 {
            match ws.read() {
                Ok(Message::Text(t)) => {
                    if t.contains(what) {
                        return true;
                    }
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        false
    }

    /// The control API listens on the IPv4 loopback address only. A wildcard or an interface address would put the
    /// token-checked API on the network, where another program can connect without an `Origin` header to judge. The
    /// socket is bound here as well, so the address the OS reports is the chosen one. Runtime check on a machine with
    /// a second address: `netstat -ano | findstr :<port>` lists `127.0.0.1:<port>` only, and a connection to the
    /// machine's LAN address on that port is refused.
    #[test]
    fn the_control_api_listens_on_loopback_only() {
        let port = free_port();
        let addr = listen_addr(port);
        assert!(addr.is_ipv4(), "the control API keeps the IPv4 address every client is told: {addr}");
        assert_eq!(addr.ip(), IpAddr::V4(Ipv4Addr::LOCALHOST), "the control API must listen on 127.0.0.1, not {addr}");
        assert_eq!(addr.port(), port, "the port asked for is the port listened on");
        let l = TcpListener::bind(addr).unwrap();
        assert_eq!(l.local_addr().unwrap(), addr, "the bound socket is the chosen loopback address");
    }

    /// A page of another site may not speak to the control API without the token, and a host name that only starts
    /// with a local one is another site.
    #[test]
    fn a_foreign_origin_without_the_token_is_refused() {
        for origin in ["https://evil.example", "http://localhost.evil.example", "http://127.0.0.1.evil.example"] {
            let hub = Hub::new("0123456789abcdef".into(), None, false, "t");
            let port = free_port();
            hub.listen(port).unwrap();
            let mut ws = connect_with(port, "/", &[("Origin", origin)]);
            assert!(refused_with(&mut ws, "is not allowed to use the BetterSPICE control API"), "{origin} was not refused");
        }
    }

    /// The token may come in the `Authorization: Bearer` header instead of the query.
    #[test]
    fn the_bearer_header_authenticates_the_connection() {
        let hub = Hub::new("0123456789abcdef".into(), None, false, "t");
        let port = free_port();
        hub.listen(port).unwrap();
        let mut ws = connect_with(port, "/", &[("Authorization", "Bearer 0123456789abcdef")]);
        ws.send(Message::text(json!({"jsonrpc":"2.0","id":1,"method":"hello","params":{}}).to_string())).unwrap();
        let mut hello = false;
        for _ in 0..4 {
            match ws.read() {
                Ok(Message::Text(t)) => {
                    hello |= t.contains("\"result\"") && t.contains("\"app\"");
                    if hello {
                        break;
                    }
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        assert!(hello, "the bearer token was not accepted");
    }

    /// The desktop app answers the UI itself: its hub does not take a browser tab as the window.
    #[test]
    fn a_ui_socket_is_refused_by_the_desktop_app() {
        let hub = Hub::new("0123456789abcdef".into(), None, false, "t");
        let port = free_port();
        hub.listen(port).unwrap();
        let mut ws = connect_with(port, "/ui", &[("Origin", "http://localhost:5173")]);
        assert!(refused_with(&mut ws, "This server is the desktop app"), "the desktop hub accepted a UI socket");
        assert!(!hub.ui_connected());
    }

    /// The relay takes a browser tab as its window only with the token, or from an origin the user named in
    /// `BSPICE_UI_ORIGIN` (none by default: any program can send an Origin header).
    #[test]
    fn a_ui_socket_takes_only_the_token_or_a_named_origin() {
        let hub = Hub::new("0123456789abcdef".into(), None, true, "t");
        let port = free_port();
        hub.listen(port).unwrap();
        for origin in ["http://localhost:9999", "http://localhost:5173", "http://localhost:5173.evil.example"] {
            let mut bad = connect_with(port, "/ui", &[("Origin", origin)]);
            for _ in 0..4 {
                match bad.read() {
                    Ok(Message::Close(_)) | Err(_) => break,
                    _ => {}
                }
            }
            assert!(!hub.ui_connected(), "{origin} became the window");
        }
        let mut ok = connect_with(port, "/ui?token=0123456789abcdef", &[("Origin", "http://localhost:5173")]);
        let mut connected = false;
        for _ in 0..40 {
            if hub.ui_connected() {
                connected = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(connected, "a tab with the token was not accepted as the window");
        let _ = ok.close(None);
        assert!(origin_listed("http://localhost:5173/", "http://127.0.0.1:5173, http://localhost:5173"));
        assert!(!origin_listed("http://localhost:5173", ""));
        assert!(!origin_listed("http://localhost:51730", "http://localhost:5173"));
    }

    /// The server proof is an HMAC-SHA256 (RFC 4231 case 2) bound to the port and the nonce.
    #[test]
    fn the_server_proof_is_an_hmac_of_port_and_nonce() {
        assert_eq!(hmac_hex(b"Jefe", b"what do ya want for nothing?"), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        let n = new_nonce();
        assert!(nonce_ok(&n) && !nonce_ok("abc") && !nonce_ok(&"g".repeat(40)));
        let p = server_proof("tok", "control-api", 47800, &n);
        assert_ne!(p, server_proof("tok", "control-api", 47801, &n), "another port");
        assert_ne!(p, server_proof("tok", "browser", 47800, &n), "another service");
        assert_ne!(p, server_proof("tok2", "control-api", 47800, &n), "another token");
        assert!(!p.contains("tok"));
    }

    /// A message over the pre-auth limit is refused by its size, before it is parsed.
    #[test]
    fn a_message_over_the_pre_auth_limit_is_refused_before_it_is_parsed() {
        let hub = Hub::new("0123456789abcdef".into(), None, false, "t");
        let port = free_port();
        hub.listen(port).unwrap();
        let mut ws = connect(port);
        let big = json!({"jsonrpc":"2.0","id":1,"method":"hello","params":{"x":"a".repeat(5000)}}).to_string();
        assert!(big.len() > 4096, "{}", big.len());
        ws.send(Message::text(big)).unwrap();
        assert!(refused_with(&mut ws, "too large for a client"), "a message over the pre-auth limit was parsed");
    }

    /// Only this many authenticated agents are held at once.
    #[test]
    fn the_authenticated_connection_count_is_capped() {
        let hub = Hub::new("0123456789abcdef".into(), None, false, "t");
        hub.max_auth.store(1, Ordering::SeqCst);
        let port = free_port();
        hub.listen(port).unwrap();
        let mut first = connect_with(port, "/?token=0123456789abcdef", &[]);
        first.send(Message::text(json!({"jsonrpc":"2.0","id":1,"method":"hello","params":{}}).to_string())).unwrap();
        let mut hello = false;
        for _ in 0..4 {
            match first.read() {
                Ok(Message::Text(t)) => {
                    hello |= t.contains("\"result\"");
                    if hello {
                        break;
                    }
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        assert!(hello, "the first agent was not authenticated");
        let mut second = connect_with(port, "/?token=0123456789abcdef", &[]);
        assert!(refused_with(&mut second, "Too many connections"), "a second authenticated connection was accepted");
    }

    /// An error reply that carries E_AUTH, or the end of the connection.
    fn expect_auth_error_then_close(ws: &mut WebSocket<TcpStream>) {
        let mut saw = false;
        for _ in 0..4 {
            match ws.read() {
                Ok(Message::Text(t)) => saw |= t.contains(&E_AUTH.to_string()),
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
        assert!(saw, "no E_AUTH error before the close");
    }

    #[test]
    fn idle_unauthenticated_connection_is_closed_with_e_auth() {
        let hub = Hub::new("tok".into(), None, false, "t");
        hub.auth_deadline_ms.store(600, Ordering::SeqCst);
        let port = free_port();
        hub.listen(port).unwrap();
        let mut ws = connect(port);
        let t0 = Instant::now();
        expect_auth_error_then_close(&mut ws);
        assert!(t0.elapsed() < Duration::from_secs(4), "took {:?}", t0.elapsed());
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(hub.unauth.load(Ordering::SeqCst), 0, "the slot was not freed");
    }

    #[test]
    fn unauthenticated_connections_are_capped() {
        let hub = Hub::new("tok".into(), None, false, "t");
        hub.max_unauth.store(3, Ordering::SeqCst);
        let port = free_port();
        hub.listen(port).unwrap();
        let mut keep: Vec<_> = (0..3).map(|_| connect(port)).collect();
        // the fourth is dropped before the handshake answers
        let s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        assert!(tungstenite::client(format!("ws://127.0.0.1:{port}/"), s).is_err());
        // an authenticated connection leaves its slot free
        keep[0].send(Message::text(json!({"jsonrpc":"2.0","id":1,"method":"auth","params":{"token":"tok"}}).to_string())).unwrap();
        let _ = keep[0].read();
        std::thread::sleep(Duration::from_millis(200));
        let _ok = connect(port);
    }

    #[test]
    fn a_big_message_before_auth_is_refused_not_parsed() {
        let hub = Hub::new("tok".into(), None, false, "t");
        let port = free_port();
        hub.listen(port).unwrap();
        let mut ws = connect(port);
        // 2 MiB of a JSON array: over the pre-auth limit
        let big = format!("[{}0]", "1,".repeat(1 << 20));
        let _ = ws.send(Message::text(big));
        let mut parsed = false;
        for _ in 0..4 {
            match ws.read() {
                Ok(Message::Text(t)) => parsed |= t.contains("Batch requests"),
                Ok(_) => {}
                Err(_) => break,
            }
        }
        assert!(!parsed, "the message was parsed before authentication");
        // the same size works after auth (limit lifted)
        let mut ws = connect(port);
        ws.send(Message::text(json!({"jsonrpc":"2.0","id":1,"method":"auth","params":{"token":"tok"}}).to_string())).unwrap();
        let _ = ws.read();
        let big = format!("[{}0]", "1,".repeat(1 << 20));
        ws.send(Message::text(big)).unwrap();
        let mut batch = false;
        for _ in 0..4 {
            match ws.read() {
                Ok(Message::Text(t)) => {
                    batch |= t.contains("Batch requests");
                    if batch {
                        break;
                    }
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        assert!(batch, "an authenticated client's big message was not answered");
    }

    /// The token still guards the connection after the comparison moved to one helper: the right token authenticates, a
    /// token of the same length does not.
    #[test]
    fn the_agent_token_guards_the_connection() {
        let hub = Hub::new("0123456789abcdef".into(), None, false, "t");
        let port = free_port();
        hub.listen(port).unwrap();
        let mut ws = connect(port);
        ws.send(Message::text(json!({"jsonrpc":"2.0","id":1,"method":"auth","params":{"token":"0123456789abcdee"}}).to_string())).unwrap();
        let mut refused = false;
        for _ in 0..4 {
            match ws.read() {
                Ok(Message::Text(t)) => {
                    refused |= t.contains(&E_AUTH.to_string());
                    if refused {
                        break;
                    }
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        assert!(refused, "a wrong token was not refused");
        ws.send(Message::text(json!({"jsonrpc":"2.0","id":2,"method":"auth","params":{"token":"0123456789abcdef"}}).to_string())).unwrap();
        let mut hello = false;
        for _ in 0..4 {
            match ws.read() {
                Ok(Message::Text(t)) => {
                    hello |= t.contains("\"result\"") && t.contains("\"app\"");
                    if hello {
                        break;
                    }
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        assert!(hello, "the right token was not accepted");
    }
}

/// Item 3.6: a poisoned lock must not take the always-on hub down. A thread panics while holding one of the hub's
/// mutexes (a panic while the guard is alive poisons that mutex); every public method that locks the same mutex must
/// then still return instead of panicking on `lock().unwrap()`.
#[cfg(test)]
mod poison_tests {
    use super::*;

    /// A hub with a test token and no token file: it never reads or writes the user's token.
    fn test_hub() -> Arc<Hub> {
        Hub::new("0123456789abcdef0123456789abcdef".into(), None, false, "poison-test")
    }

    /// Spawn `job` and fail the test unless it panicked. A panic while `job` holds a hub guard poisons that mutex.
    fn panic_holding(job: impl FnOnce() + Send + 'static) {
        let t = std::thread::spawn(job);
        assert!(t.join().is_err(), "the poisoning thread did not panic");
    }

    #[test]
    fn poisoned_clients_list_does_not_take_the_hub_down() {
        let hub = test_hub();
        let h = Arc::clone(&hub);
        panic_holding(move || {
            let _guard = h.clients.lock().unwrap();
            panic!("poison the client list on purpose");
        });
        // the poison does not remove the (empty) client list: reads of it must still work
        assert_eq!(hub.agent_count(), 0, "the client list is empty after the poison");
        hub.emit("circuit.changed", json!({"id": "R1"}));
        assert_eq!(hub.agent_count(), 0, "the client list is empty after the poison");
    }

    #[test]
    fn poisoned_pending_map_does_not_take_the_hub_down() {
        let hub = test_hub();
        let h = Arc::clone(&hub);
        panic_holding(move || {
            let _guard = h.pending.lock().unwrap();
            panic!("poison the pending map on purpose");
        });
        // nobody waits for this id: answering it must return, not panic
        hub.reply(1, None, None);
        hub.fail_pending("poison test");
    }

    #[test]
    fn poisoned_ui_link_reports_not_connected() {
        let hub = test_hub();
        let h = Arc::clone(&hub);
        panic_holding(move || {
            let _guard = h.ui.lock().unwrap();
            panic!("poison the ui link on purpose");
        });
        assert!(!hub.ui_connected(), "a poisoned ui link must report no window, not panic");
    }

    #[test]
    fn poisoned_ui_link_still_answers_a_headless_call() {
        let hub = test_hub();
        let h = Arc::clone(&hub);
        panic_holding(move || {
            let _guard = h.ui.lock().unwrap();
            panic!("poison the ui link on purpose");
        });
        // `validate` has a native fallback (Hub::native), so a recovered ui lock that reports no window still
        // answers: no UI and no sleep involved, the call returns at once.
        let mut agent = String::new();
        let r = hub.handle(1, &mut agent, "validate", json!({"json": "this is not a circuit"}));
        let v = r.expect("the hub did not answer `validate` after a poisoned ui lock");
        let diags = v.get("diags").and_then(|d| d.as_array()).expect("the answer is not the validate diags");
        assert!(
            diags.iter().any(|d| d.get("code").and_then(|c| c.as_str()) == Some("E_PARSE")),
            "no E_PARSE diag in the answer: {v}"
        );
    }
}
