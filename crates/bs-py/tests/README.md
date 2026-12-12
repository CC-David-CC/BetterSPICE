# Python API tests (`crates/bs-py/tests/`)

The Python suite for the `betterspice` wheel. It runs with **unittest** (stdlib only) on the local Python 3.12, in an
offline venv on `D:` where the wheel is installed with `pip install --no-index`. Nothing is downloaded and no
`.bsc` fixture is checked in: every circuit is built through `Circuit.apply` with the same ops `bspice app apply`
takes, so the tests also exercise the document layer.

The suite needs the built wheel (`pip install betterspice` in the venv), numpy (the base interpreter's
`--system-site-packages` provides it) and, for the CLI parity cases, the tree's own `bspice` build. Without
`BSPICE_CLI` those cases print `SKIPPED`. `BS_REQUIRE_ALL=1` turns that into a failure, as the repository's
external-tool tests do.

## Files

| File | Covers |
|---|---|
| `config.py` | Paths from the environment or `local-tests.txt` (never hard-coded), the loud `require()` skip, the CLI runner (`BSPICE_PORT=1`, stdin from NUL, 120 s limit), and the circuits (RC step, diode, divider, sine divider). |
| `test_rc.py` | The RC step against its closed form, the final value, the 10-90 % rise time and its limits, the saved `measurements` array, `Measurements`/`Measurement`, and the DC sweep of the same circuit (points, x axis, series, defaults, a measurement). |
| `test_ac.py` | The RC low-pass: complex response against the analytic one, the `-3 dB` corner (`bw3db` with `level`), the gain and phase at the corner, the dB identity of expressions on AC, and the default source (the first source part in document order). |
| `test_readonly.py` | The read-only rule: every array is `writeable=False`, an in-place edit raises `ValueError`, the same object comes back on a second read. |
| `test_wavemath.py` | The engine's waveform math through `Result.__getitem__`: `ddt`, `rms`, `db`, `V(A,B)`, `xy`, a broken expression and an unknown name. |
| `test_apply.py` | The document ops, `ApplyResult`, the JSON/save/load round trip, atomicity of a refused batch, `export_spice`, and the same ops through `bspice app --scratch apply` (when `BSPICE_CLI` is set). |
| `test_errors.py` | The error mapping: `E_PARSE`, `E_MODEL` (vendor model and pin count), `E_NO_GROUND`, `E_FILE`, `E_PARAM`, `KeyError` for an unknown signal, `TypeError` for a wrong argument type. Every `BspiceError` has `code`, `message`, `fix`, `diags`. |
| `test_op_vs_cli.py` | The diode operating point and a default `tran()` against the tree's own `bspice` on the same file (1e-12 relative, expected bit-identical). |
| `test_wheel.py` | The wheel install: the module imports from the venv's site-packages, the metadata version equals `__version__` and the workspace version, the stub is next to the `.pyd`, a tiny `op()` runs. |
| `test_stub.py` | `betterspice.pyi` against the runtime module (top-level names, class members, no undeclared public member). |
| `test_docs_example.py` | Extracts the worked example from `docs/PYTHON_API.md` between the `<!-- example -->` markers, runs it, and checks the page's first screen. |
| `wheel_record.rs` | The Rust gate: `cargo test -p bs-py --test wheel_record` runs `tools/py/wheel.py check` and `info` on the wheel named by `BSPICE_PY_WHEEL`, with `BSPICE_PYTHON`. |

## Commands (Windows x64)

Build at `CARGO_BUILD_JOBS=2`, one cargo at a time (the workspace's RAM rules). `PYO3_PYTHON` names the CPython 3.9+
cargo builds against. The commands below use the default `target/` and a `.venv` in the repository.

```powershell
# 1. the extension module and the wheel (the wheel script is tools/py/wheel.py)
cargo build -p bs-py --release --features extension-module
python tools\py\wheel.py build --module target\release\betterspice.dll --out dist
python tools\py\wheel.py check dist\betterspice-1.1.0-cp39-abi3-win_amd64.whl

# 2. the offline venv (no network: ensurepip from the stdlib, numpy from the base interpreter)
python -m venv --clear --system-site-packages .venv
.venv\Scripts\python.exe -m pip install --no-index --find-links dist betterspice

# 3. the tree's own CLI for test_op_vs_cli / the apply parity case
cargo build -p bs-cli --profile quick

# 4. the suite
$env:BSPICE_CLI='target\quick\bspice.exe'
.venv\Scripts\python.exe -m unittest discover -s crates\bs-py\tests -t crates\bs-py\tests -p "test_*.py" -v
```

The scratch folder defaults to the system temp. Set `BSPICE_PY_TMP` to keep it elsewhere. The Rust-side wheel gate
(`cargo test -p bs-py --test wheel_record`) runs `tools/py/wheel.py check` on the wheel and
needs `BSPICE_PY_WHEEL` and `BSPICE_PYTHON`. Without them it prints `SKIPPED` (`BS_REQUIRE_ALL=1` fails it).

The prerelease and weekly tiers run this suite: the entry `python-api-tests` calls `tools/test/py_api.py`, which builds
the wheel, installs it in an offline venv under the tier's temp folder and runs every test here, so a broken Python test
fails a release run. The entry names the interpreter in `BSPICE_PYTHON`. When no CPython 3.9+ is found it skips loudly
and `BS_REQUIRE_ALL=1` makes that a failure.

## Reading a failure

The tolerances are fixed in advance: 2e-4 V on the RC closed form, 1e-4 V at 5 ms, 0.2 % on the rise
time, 1e-6 relative on the AC magnitude, 1e-3 degree on its phase, 0.5 % on the corner and 0.01 dB on the gain. They are
not to be widened: a failure means the number moved, and that is the finding.
