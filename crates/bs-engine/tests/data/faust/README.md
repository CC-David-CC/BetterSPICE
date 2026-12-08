# Faust golden texts (`crates/bs-engine/tests/data/faust/`)

The `.dsp` texts `bspice export-faust` wrote at 44.1, 48, 96 and 192 kHz before the F2 size limit was added. The test
`the_normal_rates_produce_the_same_text_as_before` (`tests/export_faust.rs`) exports the same circuit again and compares
every file byte for byte, so a change to the normal-rate text fails a test instead of slipping in.

| Files | Example | Method |
|---|---|---|
| `dk-overdrive-<rate>.dsp` | `examples/audio/overdrive-diode-clipping-stage.bsc` | `dk` |
| `sos-mixer-<rate>.dsp` | `examples/audio/audio-mixer-three-inputs.bsc` | `sos` |
| `wdf-soft-limiter-<rate>.dsp` | `examples/audio/diode-soft-limiter.bsc` | `wdf` |

`<rate>` is 44100, 48000, 96000 or 192000. The `sos` and `wdf` texts do not depend on the rate; they are kept at every
rate so each tested rate has its own file. Writing the `wdf` text needs no Faust compiler.

## Regenerate

From the repository root, with the CLI built (`cargo build -p bs-cli`), for each example, method and rate:

    bspice export-faust examples/audio/overdrive-diode-clipping-stage.bsc --method dk --sr 44100 -o crates/bs-engine/tests/data/faust/dk-overdrive-44100.dsp
    bspice export-faust examples/audio/audio-mixer-three-inputs.bsc --method sos --sr 44100 -o crates/bs-engine/tests/data/faust/sos-mixer-44100.dsp
    bspice export-faust examples/audio/diode-soft-limiter.bsc --method wdf --sr 44100 -o crates/bs-engine/tests/data/faust/wdf-soft-limiter-44100.dsp

and the same three with `--sr 48000`, `--sr 96000` and `--sr 192000`. The header of each file names the circuit file and
the engine version, so a version bump changes every golden: regenerate only for an intended change and read the diff.

The test sets the same options the CLI passes: the example's own file name as `sourceName`, the method, and the one rate
in `srs` (also for `sos` and `wdf`, where the rate does not enter the text).
