# Multi-pin equivalent fitters (`crates/bs-models/src/equiv_multi/`)

Each file fits one family of multi-pin vendor subcircuits to a part of the live engine. `../equiv_multi.rs` tries the families and calls these. The vendor model is measured in ngspice and the mapping is accepted only when the engine part reproduces it. Run through `bspice models equiv --family multi`. Test with `cargo test -p bs-models`.

## Files

| File | What it does |
|---|---|
| `comb.rs` | Combinational parts that are a pure function of up to 12 input pins, mapped onto the engine's truth-table unit. |
| `igbt.rs` | IGBTs: finds collector, gate and emitter by measurement and fits `vth`, `kp` and `vce_sat` of the engine's `igbt` part. |
| `network.rs` | Parts that are a network of engine primitives (dual diodes, bridges, ESD arrays): flattens the vendor text element for element. |
| `reg.rs` | Counters and shift registers, mapped onto the `cnt<N>` and `sr<N>` gate variants and checked on a random transient. |
| `seq.rs` | Flip-flops, latches and multi-unit packages, mapped onto the sequential gate units. |
