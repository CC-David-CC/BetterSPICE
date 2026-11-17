//! The native live engine (0.5.0 item 4): a heavy circuit's live view runs `bs_live::Session` (the same calls as the
//! WASM engine, the same math, so the same frames bit for bit) on its own thread in this process instead of WASM in the
//! page's live worker, about 1.4x faster per step on boards of 100+ parts.
//!
//! While the live view runs, the session's thread runs the step loop itself (bs_live::Session::tick, paced by the
//! timebase from this thread's clock) and the page fetches what built up with an asynchronous `pull` once per screen
//! frame; every other call is answered between two slices of stepping. A round trip costs about 5 ms in WebView2
//! however little it carries, so the page never waits for the engine while it runs (0.6.0).
//!
//! The live worker (ui/src/engine/live/native.ts) calls it over the `bslive` URI scheme:
//! `POST bslive://localhost/<op>?s=<session>` (`http://bslive.localhost/...` on Windows), body = the document JSON for
//! `new` / `edit`, else a JSON array of arguments; the reply is bs_live's binary buffer. `new` without `s` opens a
//! session and answers its id in the `x-bslive-session` header. Each session is one thread that owns its engine
//! (`bs_engine::Live` need not be Send) and answers its calls in order; `free` ends it. The page uses this only when
//! the switch in ui/src/engine/live/core.ts picks it, and falls back to WASM when a call fails.
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Mutex, OnceLock};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::UriSchemeResponder;

/// A call for a session's thread: operation, body, and where the reply goes.
/// Where a call's answer goes: the `bslive` scheme's responder in the window, an HTTP reply in browser mode (browser.rs).
pub type Respond = Box<dyn FnOnce(Response<Vec<u8>>) + Send>;
type Job = (String, Vec<u8>, Respond);

fn sessions() -> &'static Mutex<HashMap<u64, Sender<Job>>> {
    static S: OnceLock<Mutex<HashMap<u64, Sender<Job>>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Live engines open at once; the oldest is ended when a page opens more (a reloaded page never says `free`).
const MAX_SESSIONS: usize = 8;

fn reply(status: StatusCode, body: Vec<u8>, session: Option<u64>) -> Response<Vec<u8>> {
    let mut b = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "POST, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Content-Type")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "x-bslive-session")
        .header(header::CACHE_CONTROL, "no-store");
    if let Some(s) = session {
        b = b.header("x-bslive-session", s.to_string());
    }
    b.body(body).unwrap_or_else(|_| Response::new(Vec::new()))
}

/// A session's thread: the engine lives and dies here. Between calls it runs the live loop on its own when the page
/// said `go` (bs_live::Session::tick: paced by the timebase from this thread's clock); every call waiting is answered
/// first, so a call waits at most one slice of stepping.
///
/// `par` false (the default): the engine keeps its device load on this one thread, as a run inside a batch does
/// (bs_engine::threads::in_batch, crate::par). The parallel load's workers spin between iterations; with the other
/// cores busy (builds, other programs) they lose their time slices, and a 578-part board ran 1.8x slower than on one
/// thread (measured with every core loaded). The live view must not fight the rest of the machine. Same bits either
/// way. `par` true (`new?par=1`): the engine decides as in Simulate.
fn spawn(id: u64, par: bool) -> Option<Sender<Job>> {
    let (tx, rx) = channel::<Job>();
    std::thread::Builder::new()
        .name(format!("bs-live-native-{id}"))
        .spawn(move || {
            if par {
                serve(id, rx);
            } else {
                // a batch of one job on its own scoped thread: that thread is marked as a batch worker, so its engine
                // loads serially (the second, empty job ends at once)
                let cell = Mutex::new(Some(rx));
                bs_engine::threads::map_n(&[true, false], 2, |&first| {
                    let rx = if first { cell.lock().unwrap_or_else(|p| p.into_inner()).take() } else { None };
                    if let Some(rx) = rx {
                        serve(id, rx);
                    }
                });
            }
        })
        .ok()?;
    Some(tx)
}

/// The session's loop: the calls in order, the run between them.
fn serve(id: u64, rx: Receiver<Job>) {
    let mut s = bs_live::Session::new();
    // answer one call; false: the session ends
    let answer = |s: &mut bs_live::Session, (op, body, responder): Job| -> bool {
        let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| s.call(&op, &body)));
        match out {
            Ok(buf) => responder(reply(StatusCode::OK, buf, Some(id))),
            Err(_) => {
                // a model panicked: this engine is gone; the page reloads (on WASM when it repeats)
                *s = bs_live::Session::new();
                responder(reply(StatusCode::INTERNAL_SERVER_ERROR, b"engine panic".to_vec(), Some(id)));
            }
        }
        op != "free"
    };
    loop {
        // every call that is waiting, in order
        loop {
            match rx.try_recv() {
                Ok(job) => {
                    if !answer(&mut s, job) {
                        return;
                    }
                }
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => return,
            }
        }
        let next = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| s.tick())) {
            Ok(t) => t,
            Err(_) => {
                s.tick_panicked();
                bs_live::Tick::Idle
            }
        };
        let job = match next {
            bs_live::Tick::Worked => continue,
            bs_live::Tick::Wait(d) => match rx.recv_timeout(d) {
                Ok(job) => job,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => return,
            },
            bs_live::Tick::Idle => match rx.recv() {
                Ok(job) => job,
                Err(_) => return,
            },
        };
        if !answer(&mut s, job) {
            return;
        }
    }
}

/// The `bslive` URI scheme handler (registered in lib.rs).
pub fn handle(request: Request<Vec<u8>>, responder: UriSchemeResponder) {
    handle_with(request, Box::new(move |r| responder.respond(r)));
}

/// The handler with any responder: the scheme's (above) or browser mode's HTTP server (browser.rs, `/bslive/...`).
pub fn handle_with(request: Request<Vec<u8>>, responder: Respond) {
    if request.method() == tauri::http::Method::OPTIONS {
        responder(reply(StatusCode::NO_CONTENT, Vec::new(), None));
        return;
    }
    let uri = request.uri();
    let op = uri.path().trim_start_matches('/').to_string();
    let sid = uri.query().and_then(|q| q.split('&').find_map(|kv| kv.strip_prefix("s="))).and_then(|v| v.parse::<u64>().ok());
    let par = uri.query().is_some_and(|q| q.split('&').any(|kv| kv == "par=1"));
    let body = request.into_body();
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let mut map = sessions().lock().unwrap_or_else(|p| p.into_inner());
    let (id, tx) = match sid {
        Some(id) => match map.get(&id) {
            Some(tx) => (id, tx.clone()),
            None => {
                drop(map);
                responder(reply(StatusCode::GONE, b"no such session".to_vec(), None));
                return;
            }
        },
        None if op == "new" => {
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            if map.len() >= MAX_SESSIONS {
                if let Some(&old) = map.keys().min() {
                    map.remove(&old);
                }
            }
            let Some(tx) = spawn(id, par) else {
                drop(map);
                responder(reply(StatusCode::SERVICE_UNAVAILABLE, b"no thread".to_vec(), None));
                return;
            };
            map.insert(id, tx.clone());
            (id, tx)
        }
        None => {
            drop(map);
            responder(reply(StatusCode::BAD_REQUEST, b"no session".to_vec(), None));
            return;
        }
    };
    if op == "free" {
        map.remove(&id);
    }
    drop(map);
    if let Err(e) = tx.send((op, body, responder)) {
        // the thread ended (panic while ending): answer instead of leaving the page waiting
        let (_, _, responder) = e.0;
        responder(reply(StatusCode::GONE, b"session ended".to_vec(), None));
        sessions().lock().unwrap_or_else(|p| p.into_inner()).remove(&id);
    }
}
