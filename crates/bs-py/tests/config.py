"""Shared settings and circuits for the bs-py Python suite.

Machine paths come from the environment or from the git-ignored ``local-tests.txt`` at the repository root, never from
this file: ``BSPICE_CLI`` / ``bspice_cli`` is the tree's own ``bspice`` build (the parity tests), ``BSPICE_PY_TMP`` the
scratch folder. ``require()`` is the loud skip: it prints SKIPPED and the caller returns, and ``BS_REQUIRE_ALL=1``
turns the skip into a failure, so a proof run can require everything.

Every circuit is built through ``Circuit.apply`` with the same ops ``bspice app apply`` takes, so no ``.bsc`` fixture
and no machine path is checked in. The tests run in the offline venv where the wheel is installed; see
``docs/PYTHON_API.md`` and this folder's ``README.md`` for the commands.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
TESTS = Path(__file__).resolve().parent


def _local(key: str):
    """A ``key = value`` line of the git-ignored ``local-tests.txt``, or ``None``."""
    f = ROOT / "local-tests.txt"
    if not f.is_file():
        return None
    for line in f.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        if k.strip().lower() == key:
            return v.strip() or None
    return None


def setting(env_key: str, local_key: str):
    """The environment variable, else the ``local-tests.txt`` key, else ``None``."""
    value = os.environ.get(env_key)
    if value and value.strip():
        return value.strip()
    return _local(local_key)


def require(env_key: str, local_key: str, what: str):
    """A path the test needs: print ``SKIPPED`` and return ``None``, or fail under ``BS_REQUIRE_ALL=1``."""
    value = setting(env_key, local_key)
    if value:
        return value
    message = f"SKIPPED: {what} needs {env_key} (or `{local_key}` in local-tests.txt)."
    if os.environ.get("BS_REQUIRE_ALL") == "1":
        raise AssertionError(message.replace("SKIPPED:", "REQUIRED:"))
    print(message, file=sys.stderr)
    return None


def cli():
    """The tree's own ``bspice`` (``cargo build -p bs-cli --profile quick``) for the parity tests."""
    return require("BSPICE_CLI", "bspice_cli", "the CLI parity test")


def tmpdir() -> Path:
    """A scratch folder inside the workspace (``BSPICE_PY_TMP``), never the repository root."""
    value = setting("BSPICE_PY_TMP", "bspice_py_tmp")
    d = Path(value) if value else Path(tempfile.gettempdir()) / "bs-py-tests"
    d.mkdir(parents=True, exist_ok=True)
    return d


def run_cli(cli_path: str, *args: str, timeout: float = 120.0) -> subprocess.CompletedProcess:
    """Run ``bspice`` headless (no window, no stdin) with a time limit, its output decoded as UTF-8."""
    env = dict(os.environ)
    env["BSPICE_PORT"] = "1"
    return subprocess.run(
        [cli_path, *args],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        env=env,
    )


def cli_json(proc: subprocess.CompletedProcess):
    """The JSON object a CLI run printed; a failure carries the command's whole output in the message."""
    if proc.returncode != 0:
        raise AssertionError(f"bspice exited {proc.returncode}:\nstdout: {proc.stdout}\nstderr: {proc.stderr}")
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as e:
        raise AssertionError(f"bspice printed no JSON ({e}):\nstdout: {proc.stdout}\nstderr: {proc.stderr}")


def workspace_version() -> str:
    """The workspace version from the root ``Cargo.toml`` (the wheel's version and ``__version__`` follow it)."""
    with (ROOT / "Cargo.toml").open("rb") as f:
        return str(tomllib.load(f)["workspace"]["package"]["version"])


def stub_file() -> Path:
    """The stub the running module was installed with, else the source tree's (same bytes: the wheel packs it)."""
    import betterspice as bs

    installed = Path(bs.__file__).with_suffix(".pyi")
    if installed.is_file():
        return installed
    return ROOT / "crates" / "bs-py" / "betterspice.pyi"


def empty_circuit(name: str = "circuit"):
    """The app's empty ``.bsc`` document."""
    return {"bsc": 1, "name": name, "parts": [], "wires": [], "labels": [], "probes": []}


def rc_ops():
    """The RC step: 0 -> 1 V pulse, R = 1 kOhm, C = 1 uF (tau = 1 ms), OUT over the capacitor."""
    return [
        {"op": "add", "part": {"type": "vpulse", "id": "V1", "pins": [[0, 0], [0, 6]],
                               "p": {"v1": 0, "v2": 1, "delay": 0, "rise": 1e-9, "fall": 1e-9,
                                     "width": 10e-3, "period": 20e-3}}},
        {"op": "add", "part": {"type": "res", "id": "R1", "pins": [[0, 0], [6, 0]], "p": {"r": 1000}}},
        {"op": "add", "part": {"type": "cap", "id": "C1", "pins": [[6, 0], [6, 6]], "p": {"c": 1e-6}}},
        {"op": "add", "part": {"type": "gnd", "id": "G1", "pins": [[0, 6]]}},
        {"op": "wire", "a": [0, 6], "b": [6, 6]},
        {"op": "label", "name": "OUT", "at": [6, 0]},
    ]


def rc_circuit(name: str = "rc step"):
    """The RC step built from ops through the API under test."""
    import betterspice as bs

    c = bs.Circuit.from_json(empty_circuit(name))
    c.apply(rc_ops())
    return c


def diode_ops():
    """V1 = 5 V DC, R1 = 1 kOhm to OUT, D1 from OUT to ground: the operating point is the diode's forward point."""
    return [
        {"op": "add", "part": {"type": "vdc", "id": "V1", "pins": [[0, 0], [0, 6]], "p": {"v": 5}}},
        {"op": "add", "part": {"type": "res", "id": "R1", "pins": [[0, 0], [6, 0]], "p": {"r": 1000}}},
        {"op": "add", "part": {"type": "diode", "id": "D1", "pins": [[6, 0], [6, 6]], "p": {}}},
        {"op": "add", "part": {"type": "gnd", "id": "G1", "pins": [[0, 6]]}},
        {"op": "wire", "a": [0, 6], "b": [6, 6]},
        {"op": "label", "name": "OUT", "at": [6, 0]},
    ]


def diode_circuit(name: str = "diode"):
    """The 5 V / 1 kOhm / diode circuit built from ops."""
    import betterspice as bs

    c = bs.Circuit.from_json(empty_circuit(name))
    c.apply(diode_ops())
    return c


def divider_ops():
    """5 V DC into two 1 kOhm resistors: V(OUT) = 2.5 V exactly (the wheel test's tiny run)."""
    return [
        {"op": "add", "part": {"type": "vdc", "id": "V1", "pins": [[0, 0], [0, 6]], "p": {"v": 5}}},
        {"op": "add", "part": {"type": "res", "id": "R1", "pins": [[0, 0], [6, 0]], "p": {"r": 1000}}},
        {"op": "add", "part": {"type": "res", "id": "R2", "pins": [[6, 0], [6, 6]], "p": {"r": 1000}}},
        {"op": "add", "part": {"type": "gnd", "id": "G1", "pins": [[0, 6]]}},
        {"op": "wire", "a": [0, 6], "b": [6, 6]},
        {"op": "label", "name": "OUT", "at": [6, 0]},
    ]


def divider_circuit(name: str = "divider"):
    """The 5 V / 1 kOhm / 1 kOhm divider built from ops."""
    import betterspice as bs

    c = bs.Circuit.from_json(empty_circuit(name))
    c.apply(divider_ops())
    return c


def sine_divider_ops():
    """A 1 V / 1 kHz sine into a 1 kOhm / 1 kOhm divider: V(OUT) is the sine, V(B) = V(OUT) / 2."""
    return [
        {"op": "add", "part": {"type": "vsin", "id": "V1", "pins": [[0, 0], [0, 6]],
                               "p": {"amp": 1.0, "freq": 1000.0, "offset": 0.0, "phase": 0.0}}},
        {"op": "add", "part": {"type": "res", "id": "R1", "pins": [[0, 0], [6, 0]], "p": {"r": 1000}}},
        {"op": "add", "part": {"type": "res", "id": "R2", "pins": [[6, 0], [6, 6]], "p": {"r": 1000}}},
        {"op": "add", "part": {"type": "gnd", "id": "G1", "pins": [[0, 6]]}},
        {"op": "wire", "a": [0, 6], "b": [6, 6]},
        {"op": "label", "name": "OUT", "at": [0, 0]},
        {"op": "label", "name": "B", "at": [6, 0]},
    ]


def sine_divider_circuit(name: str = "sine divider"):
    """The sine divider built from ops (the waveform-math fixture)."""
    import betterspice as bs

    c = bs.Circuit.from_json(empty_circuit(name))
    c.apply(sine_divider_ops())
    return c
