#!/usr/bin/env python3
"""Build the `betterspice` wheel and run the Python API suite in a throwaway offline venv.

    python tools/test/py_api.py --target <cargo target>    the tier entry: wheel, venv, suite
    python tools/test/py_api.py --suite                    inside the venv: run crates/bs-py/tests

The first form is what the prerelease and weekly tiers run. It
  1. finds a CPython 3.9+ interpreter: `BSPICE_PYTHON`, else the `bspice_python` key of the git-ignored `local-tests.txt`,
     else `python` on PATH;
  2. builds the extension module (`cargo build -p bs-py --release --features extension-module`) and packs the wheel with
     `tools/py/wheel.py build`, then verifies it with `wheel.py check` and the Rust test `wheel_record`;
  3. makes a venv with `--system-site-packages` and installs the wheel with `pip install --no-index --find-links`: the
     base interpreter's numpy is the only dependency, so nothing is downloaded;
  4. runs the suite with that venv's python and prints one JSON line per check (`{"id","ok","skip","ms","msg"}`, the
     tier runner's contract), `BSPICE_PY_WHEEL` and `BSPICE_PY_TMP` pointing at the built wheel and the scratch folder.
Without a CPython 3.9+ interpreter the step skips loudly and `BS_REQUIRE_ALL=1` (the tiers' default) turns the skip into a
failure, as the repository's other external-tool tests do.

Nothing outside the work folder (the tier's temp folder) is written; no network is used.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SUITE = REPO / "crates" / "bs-py" / "tests"
WHEEL_SCRIPT = REPO / "tools" / "py" / "wheel.py"
MIN_PYTHON = (3, 9)
CARGO_TIMEOUT = 1500
VENV_TIMEOUT = 180
INSTALL_TIMEOUT = 300
SUITE_TIMEOUT = 900
PROBE = (
    "import json, platform, sys; "
    "print(json.dumps({'impl': platform.python_implementation(), 'version': list(sys.version_info[:3]), "
    "'bits': platform.architecture()[0]}))"
)
FAILED = False


def emit(check_id: str, ok: bool, started: float, msg: str = "", skip: bool = False) -> None:
    """One JSON line for the tier runner; a skip is a skip, never a pass (unless the runner asked for one)."""
    global FAILED
    if not ok and not skip:
        FAILED = True
    print(
        json.dumps(
            {"id": check_id, "ok": bool(ok), "skip": bool(skip), "ms": int((time.time() - started) * 1000), "msg": msg},
            ensure_ascii=False,
        ),
        flush=True,
    )


def tail(text: str, lines: int = 25) -> str:
    rows = [row for row in (text or "").splitlines() if row.strip()]
    return " | ".join(rows[-lines:])[-1200:]


def run_tool(cmd: list, *, cwd: Path, env: dict, timeout: int, log_path: Path):
    """Run a tool with a time limit, its output to `log_path`; (exit code, output, seconds), code None on a start error."""
    started = time.time()
    log_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        proc = subprocess.run(
            [str(part) for part in cmd],
            cwd=str(cwd),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except OSError as ex:
        return None, f"cannot start {cmd[0]}: {ex}", time.time() - started
    except subprocess.TimeoutExpired:
        return None, f"{Path(str(cmd[0])).name} did not finish in {timeout} s", time.time() - started
    log_path.write_text(proc.stdout or "", encoding="utf-8", errors="replace")
    return proc.returncode, proc.stdout or "", time.time() - started


def local_tests(key: str) -> str:
    """A `key = value` line of the git-ignored `local-tests.txt` at the repository root, or ''."""
    try:
        text = (REPO / "local-tests.txt").read_text(encoding="utf-8")
    except OSError:
        return ""
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, value = line.split("=", 1)
        if name.strip().lower() == key.lower():
            return value.strip()
    return ""


def probe_python(path: str):
    """(path, 'CPython x.y.z (64bit)') for a CPython 3.9+ interpreter, or (None, why not)."""
    if not Path(path).is_file():
        return None, f"{path} does not exist"
    try:
        proc = subprocess.run(
            [path, "-c", PROBE],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
        )
    except (OSError, subprocess.TimeoutExpired) as ex:
        return None, f"{path} cannot run: {ex}"
    if proc.returncode != 0:
        return None, f"{path} is not a working Python: {tail(proc.stderr or proc.stdout, 3)}"
    try:
        info = json.loads((proc.stdout or "").strip().splitlines()[-1])
    except (ValueError, IndexError):
        return None, f"{path} did not report a Python version"
    if info.get("impl") != "CPython":
        return None, f"{path} is {info.get('impl')}, not CPython"
    version = tuple(info.get("version") or ())
    text = ".".join(str(part) for part in version)
    if version < MIN_PYTHON:
        return None, f"{path} is CPython {text}, older than 3.9"
    if info.get("bits") != "64bit":
        return None, f"{path} is CPython {text} {info.get('bits')}, and the wheel is 64-bit"
    return path, f"CPython {text}"


def find_python():
    """(path, version text) or (None, why not): BSPICE_PYTHON, local-tests `bspice_python`, then `python` on PATH."""
    explicit = os.environ.get("BSPICE_PYTHON", "").strip()
    source = "BSPICE_PYTHON"
    if not explicit:
        explicit = local_tests("bspice_python")
        source = "local-tests.txt bspice_python"
    if explicit:
        candidates = [explicit]
    else:
        candidates = [c for c in (shutil.which("python"), shutil.which("python3")) if c]
        source = "PATH"
    if not candidates:
        return None, "BSPICE_PYTHON is not set and python is not on PATH"
    tried = []
    for candidate in candidates:
        path, why = probe_python(candidate)
        if path:
            return path, why
        tried.append(f"{why} ({source})")
    return None, "; ".join(tried)


def module_file(target: Path) -> Path:
    return target / "release" / ("betterspice.dll" if os.name == "nt" else "libbetterspice.so")


def venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def run_suite(tests_dir: Path) -> int:
    """The suite itself, inside the venv: one JSON line per test, exit 1 when one failed."""
    started = time.time()
    if not tests_dir.is_dir():
        emit("python-api/suite", False, started, f"{tests_dir} does not exist")
        return 1
    sys.path.insert(0, str(tests_dir))
    loader = unittest.TestLoader()
    suite = loader.discover(str(tests_dir), pattern="test_*.py", top_level_dir=str(tests_dir))
    count = suite.countTestCases()
    if count == 0:
        emit("python-api/suite", False, started, f"no test_*.py under {tests_dir}")
        return 1
    result = JsonResult()
    suite.run(result)
    skipped = len(result.skipped) - result.require_fail
    failed = len(result.failures) + len(result.errors) + result.require_fail
    print(
        f"Ran {result.testsRun} tests in {time.time() - started:.1f}s: {result.testsRun - failed} ok, "
        f"{len(result.failures)} failed, {len(result.errors)} errors, {skipped} skipped"
        + (f", {result.require_fail} skipped under BS_REQUIRE_ALL=1" if result.require_fail else ""),
        flush=True,
    )
    return 1 if failed else 0


class JsonResult(unittest.TestResult):
    """One JSON line per test; a unittest skip is a failure under BS_REQUIRE_ALL=1 (the repository's rule)."""

    def __init__(self):
        super().__init__()
        self._started = time.time()
        self.require_fail = 0

    def startTest(self, test):
        self._started = time.time()
        super().startTest(test)

    def _emit(self, test, ok: bool, msg: str = "", skip: bool = False) -> None:
        print(
            json.dumps(
                {"id": test.id(), "ok": ok, "skip": skip, "ms": int((time.time() - self._started) * 1000), "msg": msg},
                ensure_ascii=False,
            ),
            flush=True,
        )

    @staticmethod
    def _short(err) -> str:
        return "".join(traceback.format_exception(*err)).strip().splitlines()[-1][:300]

    def addSuccess(self, test):
        super().addSuccess(test)
        self._emit(test, True)

    def addFailure(self, test, err):
        super().addFailure(test, err)
        self._emit(test, False, self._short(err))

    def addError(self, test, err):
        super().addError(test, err)
        self._emit(test, False, self._short(err))

    def addSkip(self, test, reason):
        super().addSkip(test, reason)
        if os.environ.get("BS_REQUIRE_ALL") == "1":
            self.require_fail += 1
            self._emit(test, False, f"skipped under BS_REQUIRE_ALL=1: {reason}")
        else:
            self._emit(test, True, f"skipped: {reason}", skip=True)

    def addExpectedFailure(self, test, err):
        super().addExpectedFailure(test, err)
        self._emit(test, True, "expected failure")

    def addUnexpectedSuccess(self, test):
        super().addUnexpectedSuccess(test)
        self._emit(test, False, "unexpected success")


def main(argv: list) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--target", default=os.environ.get("CARGO_TARGET_DIR") or str(REPO / "target"),
                        help="cargo target folder (the tier passes its {target})")
    parser.add_argument("--work", default="", help="work folder (default: bs-py-wheel under the temp folder)")
    parser.add_argument("--suite", action="store_true", help="run the suite in the current interpreter and print JSON lines")
    args = parser.parse_args(argv)
    if args.suite:
        return run_suite(SUITE)

    target = Path(args.target).resolve()
    work = Path(args.work) if args.work else Path(tempfile.gettempdir()) / "bs-py-wheel"
    work.mkdir(parents=True, exist_ok=True)
    started = time.time()

    python, why = find_python()
    if python is None:
        message = f"no CPython 3.9+ interpreter for the Python API tests: {why}"
        if os.environ.get("BS_REQUIRE_ALL") == "1":
            print(f"REQUIRED: {message} (BS_REQUIRE_ALL=1)", file=sys.stderr, flush=True)
            emit("python-api", False, started, f"REQUIRED: {message} (BS_REQUIRE_ALL=1)")
            return 1
        print(f"SKIPPED: {message} (set BS_REQUIRE_ALL=1 to make the skip a failure)", file=sys.stderr, flush=True)
        emit("python-api", True, started, f"{message}: skipped", skip=True)
        return 0
    emit("python-api/interpreter", True, started, f"{python}: {why}")

    build_started = time.time()
    env = dict(os.environ)
    env.setdefault("CARGO_BUILD_JOBS", "2")
    env["PYO3_PYTHON"] = str(python)
    env["CARGO_TARGET_DIR"] = str(target)
    code, out, seconds = run_tool(
        ["cargo", "build", "-p", "bs-py", "--release", "--features", "extension-module"],
        cwd=REPO,
        env=env,
        timeout=CARGO_TIMEOUT,
        log_path=work / "logs" / "cargo-build.log",
    )
    module = module_file(target)
    if code != 0:
        emit("python-api/build", False, build_started, f"cargo build -p bs-py failed ({code}) after {seconds:.0f} s: {tail(out)}")
        return 1
    if not module.is_file():
        emit("python-api/build", False, build_started, f"cargo build did not write {module}")
        return 1
    emit("python-api/build", True, build_started, f"{module} ({module.stat().st_size} bytes) in {seconds:.0f} s")

    wheel_started = time.time()
    dist = work / "dist"
    shutil.rmtree(dist, ignore_errors=True)
    code, out, seconds = run_tool(
        [sys.executable, str(WHEEL_SCRIPT), "build", "--module", str(module), "--out", str(dist)],
        cwd=REPO,
        env=dict(os.environ),
        timeout=300,
        log_path=work / "logs" / "wheel-build.log",
    )
    wheels = sorted(dist.glob("betterspice-*.whl"))
    if code != 0 or len(wheels) != 1:
        emit("python-api/wheel", False, wheel_started, f"tools/py/wheel.py build failed ({code}): {tail(out)}")
        return 1
    wheel = wheels[0]
    code, info, seconds2 = run_tool(
        [sys.executable, str(WHEEL_SCRIPT), "check", str(wheel)],
        cwd=REPO,
        env=dict(os.environ),
        timeout=300,
        log_path=work / "logs" / "wheel-check.log",
    )
    if code != 0:
        emit("python-api/wheel", False, wheel_started, f"tools/py/wheel.py check failed ({code}): {tail(info)}")
        return 1
    emit(
        "python-api/wheel",
        True,
        wheel_started,
        f"{wheel.name} ({wheel.stat().st_size} bytes), {info.strip()}, built in {seconds + seconds2:.1f} s",
    )

    # the Rust check of the same wheel (crates/bs-py/tests/wheel_record.rs): it needs the wheel this step built, so it runs
    # here and the cargo-workspace entry leaves it out (cargo_tests.py)
    record_started = time.time()
    env_rec = dict(env, BSPICE_PY_WHEEL=str(wheel), BSPICE_PYTHON=str(python))
    code, out, seconds = run_tool(
        ["cargo", "test", "--profile", "quick", "-p", "bs-py", "--test", "wheel_record", "--", "--nocapture"],
        cwd=REPO,
        env=env_rec,
        timeout=CARGO_TIMEOUT,
        log_path=work / "logs" / "wheel-record.log",
    )
    if code != 0 or "test result: ok. 1 passed" not in (out or ""):
        emit("python-api/wheel-record", False, record_started, f"cargo test -p bs-py --test wheel_record failed ({code}): {tail(out)}")
        return 1
    emit("python-api/wheel-record", True, record_started, f"wheel_record passed on {wheel.name} in {seconds:.0f} s")

    venv_started = time.time()
    venv = work / "venv"
    code, out, seconds = run_tool(
        [python, "-m", "venv", "--clear", "--system-site-packages", str(venv)],
        cwd=work,
        env=dict(os.environ),
        timeout=VENV_TIMEOUT,
        log_path=work / "logs" / "venv.log",
    )
    suite_python = venv_python(venv)
    if code != 0 or not suite_python.is_file():
        emit("python-api/venv", False, venv_started, f"python -m venv failed ({code}): {tail(out)}")
        return 1
    emit("python-api/venv", True, venv_started, f"{suite_python} from {python} in {seconds:.0f} s")

    install_started = time.time()
    env_pip = dict(os.environ, PIP_NO_INDEX="1", PIP_DISABLE_PIP_VERSION_CHECK="1", PIP_NO_INPUT="1")
    code, out, seconds = run_tool(
        [suite_python, "-m", "pip", "install", "--no-index", "--find-links", str(dist), "--quiet", "betterspice"],
        cwd=work,
        env=env_pip,
        timeout=INSTALL_TIMEOUT,
        log_path=work / "logs" / "pip-install.log",
    )
    if code != 0:
        emit("python-api/install", False, install_started, f"pip install --no-index failed ({code}): {tail(out)}")
        return 1
    code, out, _ = run_tool(
        [suite_python, "-c", "import betterspice as bs; print(bs.__version__); print(bs.__file__)"],
        cwd=REPO,
        env=dict(os.environ),
        timeout=120,
        log_path=work / "logs" / "import.log",
    )
    rows = [row.strip() for row in (out or "").splitlines() if row.strip()]
    if code != 0 or len(rows) < 2:
        emit("python-api/install", False, install_started, f"the installed wheel does not import ({code}): {tail(out)}")
        return 1
    emit("python-api/install", True, install_started, f"betterspice {rows[0]} at {rows[1]} in {seconds:.1f} s")

    suite_started = time.time()
    scratch = work / "scratch"
    scratch.mkdir(parents=True, exist_ok=True)
    env_suite = dict(os.environ, BSPICE_PY_WHEEL=str(wheel), BSPICE_PY_TMP=str(scratch), BSPICE_PYTHON=str(python))
    print(f"running the Python API suite with {suite_python}, BSPICE_PY_WHEEL={wheel}", flush=True)
    try:
        proc = subprocess.run(
            [str(suite_python), str(Path(__file__).resolve()), "--suite"],
            cwd=str(REPO),
            env=env_suite,
            stdin=subprocess.DEVNULL,
            timeout=SUITE_TIMEOUT,
        )
        code = proc.returncode
    except subprocess.TimeoutExpired:
        code = None
    if code != 0:
        emit("python-api/suite", False, suite_started, f"the Python API suite failed ({code}): see the test lines above")
        return 1
    emit("python-api/suite", True, suite_started, f"the suite passed in {time.time() - suite_started:.1f} s")
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
