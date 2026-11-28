# Verification circuits (`verification/circuits/`)

The circuits of the accuracy suite. Each `<name>.bsc` has a `<name>.verify.json` sidecar that says which analyses to
run, which signals to compare, the tolerance class, and any proven ngspice difference with its bound and the reason. The
sidecar keys are in [VERIFICATION.md](../../docs/VERIFICATION.md).

The top level holds one circuit per device and analysis. `devices/` adds circuits per device type, `hier/` hierarchical
sheets, `semi/` semiconductor sweeps, `vendor/` circuits with vendor models, and `gen/` the circuits that
`verification/tools/gen_suite.py` generates from the specs in `verification/gen/` (do not edit those by hand).

Run them with `bspice verify verification/circuits`, which compares our engine with ngspice signal by signal
(`crates/bs-verify`).
