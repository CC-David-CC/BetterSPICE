//! `bspice serve`: control-API relay for the browser UI (dev mode).
//! Agents connect to `ws://127.0.0.1:<port>/?token=...` exactly as with the desktop app; the browser tab
//! (Vite dev server, http://localhost:5173) connects its agent bridge to `ws://127.0.0.1:<port>/ui` with the token
//! (or from an origin named in `BSPICE_UI_ORIGIN`).
use crate::hub::{load_or_create_token, Hub};
use std::process::ExitCode;

pub fn serve(port: u16) -> ExitCode {
    let (token, path) = match load_or_create_token() {
        Ok(t) => t,
        Err(e) => {
            eprintln!("bspice serve: {e}");
            return ExitCode::from(1);
        }
    };
    let hub = Hub::new(token, Some(path.clone()), true, "bspice serve (browser relay)");
    if let Err(e) = hub.listen(port) {
        eprintln!("bspice serve: {e}");
        return ExitCode::from(1);
    }
    eprintln!("bspice serve: listening on ws://127.0.0.1:{port} (agents: /?token=<token from {}>, browser UI: /ui)", path.display());
    loop {
        std::thread::park();
    }
}
