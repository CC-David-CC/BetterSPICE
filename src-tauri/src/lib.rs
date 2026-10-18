//! BetterSPICE desktop shell (Tauri 2).
//!
//! Commands (invoke from the UI with `@tauri-apps/api/core` `invoke`):
//! - `open_file({ title?, filters? }) -> { path, text } | null`
//! - `save_file({ text, path?, suggestedName?, filters? }) -> path | null` (no `path`: shows Save dialog)
//! - `read_text({ path }) -> string`, `write_text({ path, text })`
//! - `simulate({ json, analysis, params }) -> result` (engine on a worker thread; rejects with Diag[])
//! - `validate({ json }) -> Diag[]`
//! - `list_examples() -> ExampleInfo[]`
//! - `verify_circuit({ json, path? }) -> CircuitResult` (bs-engine vs ngspice, MCP verify_circuit)
//! - `user_parts_dir() -> path` (creates %APPDATA%/BetterSPICE/parts), `list_dir({ path }) -> name[]`, `remove_file({ path })`
//! - `report({ json, path?, out?, fftProbe?, schematicSvg? }) -> html`
//! - `verification_status() -> [{device, class, analyses, analyses_pass, worst, approx_pct?}]` (self-contained circuit report, see report.rs)
//! - `watch_file({ path })` / `unwatch_file()`: emits `file://changed` `{ path, text }` on external writes
//! - `agent_reply`, `agent_emit`, `agent_info`: the in-webview side of the control API (see agent_api.rs)

mod agent_api;
mod commands;
mod import; // AG8: import_file
mod report;
mod watcher;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(watcher::WatchState::default())
        .setup(|app| {
            agent_api::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::open_file,
            commands::save_file,
            commands::read_text,
            commands::write_text,
            commands::simulate,
            commands::validate,
            import::import_file,
            report::report,
            report::verification_status,
            commands::list_examples,
            commands::user_parts_dir,
            commands::list_dir,
            commands::remove_file,
            commands::verify_circuit,
            watcher::watch_file,
            watcher::unwatch_file,
            agent_api::agent_reply,
            agent_api::agent_emit,
            agent_api::agent_info,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            eprintln!(
                "BetterSPICE failed to start the desktop window: {e}. Check that WebView2 is installed (https://developer.microsoft.com/microsoft-edge/webview2/)."
            );
            std::process::exit(1);
        });
}
