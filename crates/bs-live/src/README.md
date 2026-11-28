# bs-live source (`crates/bs-live/src/`)

`lib.rs` is the whole crate. `Session` wraps one `bs_engine::Live`, `Session::call` runs one operation and returns the binary reply, and `Session::tick` is the self-timed run loop that advances at most 4 ms of wall time per slice and never ahead of real time. `decode` and `head_f64` read a reply back (the tests and `examples/live_identity.rs` use them). The unit tests in the file check the protocol and the run loop. Test it with `cargo test -p bs-live`.

## Files

| File | What it does |
|---|---|
| `lib.rs` | `Session`, `Tick`, the reply layout (header JSON, padding, `f64` numbers), the run-on-its-own loop, `decode`, `head_f64` and the unit tests. |
