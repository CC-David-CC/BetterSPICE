#!/usr/bin/env python3
"""Robustness table: the same circuits through BetterSPICE, ngspice and LTspice.

    python tools/robustness/robust.py decks   <sets...>            write the decks (bs-verify example `decks`)
    python tools/robustness/robust.py run     --mode tight|default  run every analysis through the three simulators
    python tools/robustness/robust.py report                       compare and write results JSON + tables

See docs/ROBUSTNESS.md for the method. Everything is written under --work (default
D:/BetterSPICE-temp/agents/robust2/work); the results JSON goes to tools/robustness/results.json.
"""
import argparse, ctypes, json, os, re, subprocess, sys, time, hashlib
from concurrent.futures import ThreadPoolExecutor
from ctypes import wintypes
from pathlib import Path
import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
LTSPICE = Path(os.environ.get("LTSPICE", r"C:/Users/user/AppData/Local/Programs/ADI/LTspice/LTspice.exe"))
WORK = Path(os.environ.get("ROBUST_WORK", "D:/BetterSPICE-temp/agents/robust2/work"))
TARGET = Path(os.environ.get("CARGO_TARGET_DIR", "D:/BetterSPICE-temp/agents/robust2/target"))
BSPICE = TARGET / "release" / "bspice.exe"
DECKS_EXE = TARGET / "release" / "examples" / "decks.exe"
NGDLL = REPO / "vendor" / "ngspice" / "bin" / "ngspice.dll"
TIMEOUT = float(os.environ.get("ROBUST_TIMEOUT", "180"))

# tolerances of crates/bs-verify (docs/VERIFICATION.md)
OP_ABS_V, OP_ABS_I, OP_REL = 1e-6, 1e-9, 1e-6
AC_DB, AC_DEG, AC_FLOOR_REL = 0.01, 0.1, 1e-8

SIMS = ("bs", "ng", "lt")
SIMNAME = {"bs": "BetterSPICE", "ng": "ngspice", "lt": "LTspice"}


# ---------------------------------------------------------------- running processes

def env():
    e = dict(os.environ)
    e["BSPICE_PORT"] = "1"
    e["BSPICE_AGENT_TOKEN"] = str(WORK.parent / "tmp" / "agent-token")
    e["BSPICE_NGSPICE"] = str(NGDLL)
    e["TMP"] = e["TEMP"] = str(WORK.parent / "tmp")
    return e


_u32 = ctypes.windll.user32 if os.name == "nt" else None


def visible_windows(pid):
    """Visible top-level windows owned by `pid` (LTspice must show none in batch mode)."""
    if _u32 is None:
        return 0
    n = [0]

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def cb(h, _l):
        p = wintypes.DWORD()
        _u32.GetWindowThreadProcessId(h, ctypes.byref(p))
        if p.value == pid and _u32.IsWindowVisible(h):
            n[0] += 1
        return True

    _u32.EnumWindows(cb, 0)
    return n[0]


def run_proc(cmd, cwd, timeout=TIMEOUT, watch_windows=False):
    """Run hidden with a timeout; on timeout kill only this PID (and its own children). Returns
    (returncode|None, stdout, stderr, wall seconds, windows_seen)."""
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0
    t0 = time.perf_counter()
    p = subprocess.Popen([str(c) for c in cmd], cwd=str(cwd), env=env(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, startupinfo=si, creationflags=0x08000000)
    seen = 0
    out = err = b""
    try:
        if watch_windows:
            while p.poll() is None and time.perf_counter() - t0 < timeout:
                seen = max(seen, visible_windows(p.pid))
                time.sleep(0.02)
            if p.poll() is None:
                raise subprocess.TimeoutExpired(cmd, timeout)
            out, err = p.communicate(timeout=10)
        else:
            out, err = p.communicate(timeout=timeout)
        rc = p.returncode
    except subprocess.TimeoutExpired:
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], capture_output=True)
        try:
            out, err = p.communicate(timeout=10)
        except Exception:
            pass
        rc = None
    return rc, out.decode("utf-8", "replace"), err.decode("utf-8", "replace"), time.perf_counter() - t0, seen


# ---------------------------------------------------------------- data

class Data:
    """x axis plus signals by lower-case name. tran / dc / op: real arrays. ac: array [2, n] = (dB, degrees)."""

    def __init__(self, kind, x, sigs, x_name=""):
        self.kind, self.x, self.sigs, self.x_name = kind, np.asarray(x, float), sigs, x_name

    def save(self, path):
        np.savez_compressed(path, kind=self.kind, x=self.x, x_name=self.x_name, names=json.dumps(list(self.sigs)),
                            **{f"s{i}": v for i, v in enumerate(self.sigs.values())})

    @staticmethod
    def load(path):
        z = np.load(path, allow_pickle=False)
        names = json.loads(str(z["names"]))
        return Data(str(z["kind"]), z["x"], {n: z[f"s{i}"] for i, n in enumerate(names)}, str(z["x_name"]))


def ac_pair(re_, im):
    c = np.asarray(re_, float) + 1j * np.asarray(im, float)
    return np.vstack([20 * np.log10(np.maximum(np.abs(c), 1e-300)), np.degrees(np.angle(c))])


def load_bs(kind, j):
    if kind == "op":
        sigs = {}
        names, vals = j["net_names"], j["node_v"]
        for n in range(1, len(names)):
            sigs[f"v({names[n]})".lower()] = np.array([vals[n]])
        for pid, pins in zip(j["part_ids"], j["pin_i"]):
            if len(pins) == 2:
                sigs[f"i({pid})".lower()] = np.array([pins[0]])
            elif len(pins) == 4:
                sigs[f"i({pid}.p1)".lower()] = np.array([pins[0]])
                sigs[f"i({pid}.s1)".lower()] = np.array([pins[2]])
        return Data("op", [0.0], sigs)
    if kind == "ac":
        return Data("ac", j["f"], {s["name"].lower(): np.vstack([s["mag_db"], s["phase_deg"]]) for s in j["series"]})
    return Data(kind, j["t"], {s["name"].lower(): np.asarray(s["values"], float) for s in j["series"]}, j.get("x_name", ""))


def load_ng(kind, j):
    if kind == "op":
        return Data("op", [0.0], {s["name"].lower(): np.asarray(s["values"][:1], float) for s in j["series"]})
    if kind == "ac":
        return Data("ac", j["x"], {s["name"].lower(): ac_pair(s["values"], s.get("imag") or [0.0] * len(s["values"])) for s in j["series"]})
    return Data(kind, j["x"], {s["name"].lower(): np.asarray(s["values"], float) for s in j["series"]}, j.get("x_name", ""))


def read_raw(path):
    """LTspice binary .raw (UTF-16 header). Returns (header dict, variable names, array [nvars, npoints] real or complex)."""
    d = Path(path).read_bytes()
    mk = "Binary:\n".encode("utf-16le")
    i = d.find(mk)
    if i < 0:
        raise ValueError("not a binary LTspice raw file (ASCII raw is not supported)")
    head = d[:i].decode("utf-16le")
    body = d[i + len(mk):]
    hd = {}
    names = []
    inv = False
    for line in head.splitlines():
        if inv:
            p = line.split("\t")
            if len(p) >= 3:
                names.append(p[2])
            continue
        if line.startswith("Variables:"):
            inv = True
            continue
        if ":" in line:
            k, v = line.split(":", 1)
            hd[k.strip()] = v.strip()
    nv, npts = int(hd["No. Variables"]), int(hd["No. Points"])
    flags = hd.get("Flags", "").lower().split()
    if "fastaccess" in flags:
        raise ValueError("fastaccess raw file")
    if "complex" in flags:
        a = np.frombuffer(body[: npts * nv * 16], dtype="<f8").reshape(npts, nv, 2)
        arr = (a[:, :, 0] + 1j * a[:, :, 1]).T
    elif "double" in flags:
        arr = np.frombuffer(body[: npts * nv * 8], dtype="<f8").reshape(npts, nv).T.copy()
    else:
        rec = np.dtype([("x", "<f8"), ("v", "<f4", (nv - 1,))])
        a = np.frombuffer(body[: npts * rec.itemsize], dtype=rec)
        arr = np.vstack([a["x"][None, :], a["v"].T.astype(float)])
    return hd, names, arr


def load_lt(kind, rawpath):
    hd, names, arr = read_raw(rawpath)
    sigs = {}
    if kind == "op":
        for k, nm in enumerate(names):
            sigs[nm.lower()] = np.asarray(arr[k][:1], float)
        return Data("op", [0.0], sigs)
    x = arr[0]
    if kind == "ac":
        x = np.abs(x.real if np.iscomplexobj(x) else x)
        for k in range(1, len(names)):
            c = arr[k]
            sigs[names[k].lower()] = ac_pair(c.real, c.imag)
        return Data("ac", x, sigs)
    x = np.asarray(x.real if np.iscomplexobj(x) else x, float)
    if kind == "tran":
        x = np.abs(x)  # LTspice marks a time point that only changes the step with a negative sign
    for k in range(1, len(names)):
        sigs[names[k].lower()] = np.asarray(arr[k], float)
    return Data(kind, x, sigs, names[0])


# ---------------------------------------------------------------- failure classes

READ_PAT = re.compile(r"unknown subcircuit|unknown device|unknown model|unrecognized|unsupported|syntax|invalid|rejected the netlist|"
                      r"undefined|not found|unable to find|could not find|missing|illegal|can.?t find|no such|cannot|expected|"
                      r"unknown parameter|bad |malformed|no analysis", re.I)
CONV_PAT = re.compile(r"time ?step too small|timestep too small|singular matrix|no convergence|did not converge|failed to converge|"
                      r"convergence|gmin|source stepping|iteration limit|nonconv|NONCONV|too many iterations|matrix is singular|"
                      r"internal timestep|step too small|doAnalyses", re.I)


def classify(msg):
    if CONV_PAT.search(msg):
        return "converge"
    if READ_PAT.search(msg):
        return "read"
    return "other"


def norm_msg(msg):
    m = re.sub(r"[A-Za-z]:[\\/][^\s|]*", "<path>", msg)
    m = re.sub(r"\b\d+(\.\d+)?([eE][-+]?\d+)?[a-zA-Z]*\b", "#", m)
    m = re.sub(r"\s+", " ", m).strip()
    return m[:140]


# ---------------------------------------------------------------- the three runners

def bs_cmd(bsc, a, reltol):
    s = a["spec"]
    k = a["kind"]
    c = [BSPICE, k, bsc]
    if k == "tran":
        c += ["--stop", repr(s["stop"]), "--max-step", repr(s["maxStep"])]
    elif k == "ac":
        c += ["--source", s["source"], "--fstart", repr(s["fstart"]), "--fstop", repr(s["fstop"]), "--ppd", str(s["ppd"])]
    elif k == "dc":
        c += ["--source", s["source"], "--start", repr(s["start"]), "--stop", repr(s["stop"]), "--step", repr(s["step"])]
    if reltol:
        c += ["--reltol", repr(reltol)]
    return c


def json_diags(text):
    """Messages of diag objects printed by bspice (JSON, one object per line or one array)."""
    out = []
    for m in re.finditer(r'"message"\s*:\s*"((?:[^"\\]|\\.)*)"', text):
        out.append(m.group(1).encode().decode("unicode_escape", "ignore") if "\\" in m.group(1) else m.group(1))
    return out


def complete(kind, d, spec):
    """Did the run reach the end of the requested sweep?"""
    if d is None or len(d.x) == 0:
        return False
    if kind == "op":
        return len(d.sigs) > 0
    if kind == "tran":
        return d.x[-1] >= spec["stop"] * (1 - 1e-6)
    if kind == "ac":
        return d.x[-1] >= spec["fstop"] * (1 - 1e-6)
    if kind == "dc":
        st, sp, step = spec["start"], spec["stop"], abs(spec["step"])
        last = st + np.sign(sp - st) * np.floor(abs(sp - st) / step + 1e-9) * step  # last point of the sweep
        lo, hi = min(st, last), max(st, last)
        return bool(np.min(d.x) <= lo + 0.01 * step and np.max(d.x) >= hi - 0.01 * step)
    return True


def run_one(sim, job, outdir):
    """Run one simulator on one analysis. Returns a record (no arrays); arrays go to outdir/<id>.<sim>.npz."""
    a, bsc, mode = job["analysis"], job["bsc"], job["mode"]
    key = job["key"]
    rec = {"sim": sim, "ran": False, "read": True, "fail_class": "", "msg": "", "wall_s": None, "reported_s": None, "points": 0, "windows": 0}
    npz = outdir / f"{key}.{sim}.npz"
    kind = a["kind"]
    if sim == "bs":
        reltol = job["reltol"] if mode == "tight" else None
        res = outdir / f"{key}.bs.json"
        cmd = bs_cmd(bsc, a, reltol) + ["--out", str(res)]
        rc, out, err, wall, _ = run_proc(cmd, REPO)
        rec["wall_s"] = wall
        if rc is None:
            rec.update(fail_class="timeout", msg=f"timeout after {TIMEOUT:.0f} s")
            return rec
        if rc != 0 or not res.exists():
            msgs = json_diags(out) + json_diags(err)
            rec["msg"] = "; ".join(dict.fromkeys(msgs))[:600] or (err.strip() or out.strip())[:300] or f"exit code {rc}"
            rec["fail_class"] = classify(rec["msg"])
            rec["read"] = rec["fail_class"] != "read"
            return rec
        d = load_bs(kind, json.loads(res.read_text()))
        res.unlink()
    else:
        deck = job["deck"]
        cir = outdir / f"{key}.{sim}.cir"
        if sim == "lt" and mode == "tight":
            deck = deck.replace(".end\n", ".options numdgt=15\n.end\n")
        cir.write_text(deck, encoding="utf-8")
        if sim == "ng":
            res = outdir / f"{key}.ng.json"
            rc, out, err, wall, _ = run_proc([BSPICE, "ngspice", cir, "--out", str(res)], REPO)
            rec["wall_s"] = wall
            if rc is None:
                rec.update(fail_class="timeout", msg=f"timeout after {TIMEOUT:.0f} s")
                return rec
            if rc != 0 or not res.exists():
                msgs = json_diags(out) + json_diags(err)
                rec["msg"] = "; ".join(dict.fromkeys(msgs))[:600] or f"exit code {rc}"
                rec["fail_class"] = classify(rec["msg"])
                rec["read"] = rec["fail_class"] != "read"
                return rec
            d = load_ng(kind, json.loads(res.read_text()))
            res.unlink()
        else:
            for f in (cir.with_suffix(".raw"), cir.with_suffix(".op.raw"), cir.with_suffix(".log")):
                f.exists() and f.unlink()
            rc, out, err, wall, seen = run_proc([LTSPICE, "-b", cir], outdir, watch_windows=True)
            rec["wall_s"], rec["windows"] = wall, seen
            log = cir.with_suffix(".log").read_text("utf-8", "replace") if cir.with_suffix(".log").exists() else ""
            m = re.search(r"Total elapsed time:\s*([\d.]+)", log)
            rec["reported_s"] = float(m.group(1)) if m else None
            raw = cir.with_suffix(".op.raw") if (kind == "op" and cir.with_suffix(".op.raw").exists()) else cir.with_suffix(".raw")
            if rc is None:
                rec.update(fail_class="timeout", msg=f"timeout after {TIMEOUT:.0f} s")
                return rec
            warn = sum(1 for l in log.splitlines() if "Ignoring unknown model parameter" in l)
            rec["ignored_params"] = warn
            lines = [l.strip() for l in log.splitlines()
                     if re.search(r"error|unknown|unable|too small|singular|fail|converge|not found|undefined|invalid|illegal|abort", l, re.I)
                     and "Ignoring unknown model parameter" not in l and not l.lstrip().startswith((".", "^", "*"))
                     and not l.startswith(("Circuit:", "Files loaded", "Start Time"))]
            if not raw.exists():
                rec["msg"] = "; ".join(dict.fromkeys(lines))[:600] or "no raw file written"
                rec["fail_class"] = classify(rec["msg"])
                rec["read"] = rec["fail_class"] != "read"
                return rec
            try:
                d = load_lt(kind, raw)
            except Exception as e:
                rec["msg"] = f"raw file unreadable: {e}"
                rec["fail_class"] = "other"
                return rec
            rec["lt_log_lines"] = lines[:6]
            if lines and not complete(kind, d, a["spec"]):
                rec["msg"] = "; ".join(dict.fromkeys(lines))[:600]
    rec["points"] = int(len(d.x))
    rec["ran"] = bool(complete(kind, d, a["spec"]))
    if not rec["ran"] and not rec["msg"]:
        rec["fail_class"] = "converge" if kind in ("tran", "dc") else "other"
        rec["msg"] = f"stopped early at {d.x[-1]:.6g}" if len(d.x) else "no points"
    elif not rec["ran"]:
        rec["fail_class"] = classify(rec["msg"])
    d.save(npz)
    return rec


# ---------------------------------------------------------------- comparison (the rules of bs-verify)

def interp(x, y, xq):
    n = len(x)
    k = np.searchsorted(x, xq, side="right")
    k1 = np.clip(k, 1, n - 1)
    x0, x1 = x[k1 - 1], x[k1]
    with np.errstate(divide="ignore", invalid="ignore"):
        v = y[k1 - 1] + (y[k1] - y[k1 - 1]) * (xq - x0) / (x1 - x0)
    v = np.where(x1 <= x0, y[k1], v)
    v = np.where(xq <= x[0], y[0], v)
    v = np.where(xq >= x[-1], y[-1], v)
    return v


def union_grid(a, b):
    lo, hi = max(a[0], b[0]), min(a[-1], b[-1])
    span = max(abs(hi - lo), 1e-300)
    v = np.sort(np.concatenate([a, b]))
    v = v[(v >= lo - 1e-15 * span) & (v <= hi + 1e-15 * span)]
    if len(v) == 0:
        return v
    keep = np.concatenate([[True], np.diff(v) > 1e-12 * span])
    return v[keep]


def sorted_xy(x, ys):
    idx = np.argsort(x, kind="stable")
    return x[idx], [y[idx] if y.ndim == 1 else y[:, idx] for y in ys]


def compare_signal(kind, name, xo, yo, xr, yr, extra):
    """Returns dict(pass, err, tol, at) for one signal, `o` = the simulator under test, `r` = the reference."""
    unit = "A" if name.startswith("i(") else "V"
    floor = OP_ABS_V if unit == "V" else OP_ABS_I
    if kind == "op":
        o, r = float(yo[0]), float(yr[0])
        err = abs(o - r)
        rel = err / max(abs(r), 1e-300)
        return {"pass": bool(err <= floor or rel <= OP_REL), "err": err, "tol": max(floor, OP_REL * abs(r)), "unit": unit, "at": 0.0}
    if kind in ("tran", "dc"):
        xo, (yo,) = sorted_xy(xo, [yo])
        xr, (yr,) = sorted_xy(xr, [yr])
        g = union_grid(xo, xr)
        if len(g) < 2:
            return {"pass": False, "err": float("nan"), "tol": 0.0, "unit": unit, "at": 0.0, "note": "no common range"}
        a, b = interp(xo, yo, g), interp(xr, yr, g)
        e = np.abs(a - b)
        e = np.where(np.isnan(e), np.inf, e)
        i = int(np.argmax(e))
        if kind == "tran":
            rng = float(np.max(b) - np.min(b))
            tol = max(extra["tran_tol"] * rng, max(floor, OP_REL * float(np.max(np.abs(b)))))
            return {"pass": bool(e[i] <= tol), "err": float(e[i]), "tol": tol, "unit": unit, "at": float(g[i])}
        tolp = np.maximum(floor, OP_REL * np.abs(b))
        ratio = float(np.max(e / tolp))
        return {"pass": ratio <= 1.0, "err": float(e[i]), "tol": float(tolp[i]), "unit": unit, "at": float(g[i])}
    raise ValueError(kind)


def compare_ac(names, o, r, ref_vmax_db):
    """AC rules for all signals; returns {name: result}."""
    out = {}
    same = len(o.x) == len(r.x) and np.all(np.abs(o.x - r.x) <= 1e-9 * np.abs(r.x))
    floor_abs_db = 20 * np.log10(max(ref_vmax_db * AC_FLOOR_REL, 1e-300))
    for n, rn in names:
        so, sr = o.sigs[n], r.sigs[rn]
        if same:
            f, odb, oph, rdb, rph = o.x, so[0], so[1], sr[0], sr[1]
        else:
            lo, lr = np.log10(o.x), np.log10(r.x)
            g = union_grid(lo, lr)
            f = 10 ** g
            odb, rdb = interp(lo, so[0], g), interp(lr, sr[0], g)
            oph, rph = interp(lo, np.unwrap(np.radians(so[1])) * 180 / np.pi, g), interp(lr, np.unwrap(np.radians(sr[1])) * 180 / np.pi, g)
        floor = max(np.max(rdb) + 20 * np.log10(AC_FLOOR_REL), floor_abs_db)
        above = np.any((rdb < floor) & (odb >= floor + 20))
        m = rdb >= floor
        d = np.abs(odb - rdb)
        dph = np.abs(((oph - rph) + 180) % 360 - 180)
        d = np.where(np.isnan(d), np.inf, d)
        dph = np.where(np.isnan(dph), np.inf, dph)
        md = float(d[m].max()) if m.any() else 0.0
        mp = float(dph[m].max()) if m.any() else 0.0
        ok = md <= AC_DB and mp <= AC_DEG and not above
        out[n] = {"pass": bool(ok), "err": md, "err_phase": mp, "tol": AC_DB, "unit": "dB", "at": 0.0}
    return out


def vmax_db(d):
    """Largest AC magnitude of any node voltage in `d` (linear)."""
    m = 0.0
    for n, s in d.sigs.items():
        if n.startswith("v("):
            m = max(m, float(np.max(10 ** (s[0] / 20))))
    return m


def compare_pair(kind, o, r, names, extra):
    res = {}
    if kind == "ac":
        return compare_ac(names, o, r, vmax_db(r))
    for n, rn in names:
        res[n] = compare_signal(kind, n, o.x, o.sigs[n], r.x, r.sigs[rn], extra)
    return res


# ---------------------------------------------------------------- commands

def job_key(f, idx, mode):
    base = re.sub(r"[^A-Za-z0-9_.-]+", "_", f)
    return f"{base}__{idx}__{mode}"[-150:]


def cmd_decks(a):
    out = []
    for s in a.sets:
        p = Path(s)
        rc, o, e, w, _ = run_proc([DECKS_EXE, p], REPO, timeout=1200)
        if rc != 0:
            sys.exit(f"decks failed for {s}: {e[:500]}")
        out += json.loads(o)
    # file names relative to the repo
    for d in out:
        d["file"] = os.path.relpath(d["file"], REPO).replace("\\", "/") if os.path.isabs(d["file"]) else d["file"]
    (WORK / "decks.json").write_text(json.dumps(out), encoding="utf-8")
    n = sum(len(d.get("analyses", [])) for d in out)
    print(f"{len(out)} circuits, {n} analyses -> {WORK / 'decks.json'}")


def load_jobs(a):
    sets = json.loads((WORK / "decks.json").read_text("utf-8"))
    jobs = []
    for d in sets:
        if "error" in d:
            continue
        for i, an in enumerate(d["analyses"]):
            if an.get("error"):
                continue
            if a.only and not re.search(a.only, d["file"]):
                continue
            jobs.append({"set": d, "analysis": an, "idx": i, "bsc": str(REPO / d["file"]), "reltol": d["reltol"],
                         "key": job_key(d["file"], i, a.mode), "mode": a.mode,
                         "deck": an["deck_tight" if a.mode == "tight" else "deck_default"]})
    if a.limit:
        jobs = jobs[: a.limit]
    return jobs


def cmd_run(a):
    outdir = WORK / a.mode
    outdir.mkdir(parents=True, exist_ok=True)
    jobs = load_jobs(a)
    recs_path = outdir / "records.json"
    done = json.loads(recs_path.read_text("utf-8")) if recs_path.exists() and not a.fresh else {}
    todo = [j for j in jobs if j["key"] not in done]
    print(f"{len(jobs)} jobs, {len(todo)} to run, mode {a.mode}, {a.workers} workers")
    t0 = time.time()

    def work(j):
        r = {}
        for s in SIMS:
            try:
                r[s] = run_one(s, j, outdir)
            except Exception as e:  # a bug in this tool must not look like a simulator result
                r[s] = {"sim": s, "ran": False, "read": True, "fail_class": "tool_error", "msg": f"tool error: {e!r}", "wall_s": None}
        return j["key"], r

    n = 0
    with ThreadPoolExecutor(a.workers) as ex:
        for key, r in ex.map(work, todo):
            done[key] = r
            n += 1
            if n % 10 == 0:
                recs_path.write_text(json.dumps(done), encoding="utf-8")
                print(f"  {n}/{len(todo)} {time.time() - t0:.0f} s", flush=True)
    recs_path.write_text(json.dumps(done), encoding="utf-8")
    print(f"done in {time.time() - t0:.0f} s")


def analysis_compare(j, rec, outdir):
    """Compare the three data sets of one analysis. Returns {pair: {signal: result}} and signal counts."""
    kind = j["analysis"]["kind"]
    d = j["set"]
    data = {}
    for s in SIMS:
        if rec[s]["ran"]:
            data[s] = Data.load(outdir / f"{j['key']}.{s}.npz")
    # signals: the sidecar's list or every name the engine produced that ngspice also reports
    mp = d["map"]
    want = j["analysis"]["signals"] or sorted(mp)
    if kind == "ac":
        want = [w for w in want if w.startswith("V(")] if j["analysis"]["signals"] else want
    extra = {"tran_tol": d["tran_tol"]}
    # universe: the signals of the sidecar (or every node / current ngspice reports) that BetterSPICE produced;
    # without a BetterSPICE result, those ngspice produced
    base = data.get("bs") or data.get("ng")
    universe = [w for w in want if w in mp and w.lower() in base.sigs] if base else []
    pairs = {"bs_vs_ng": ("bs", "ng"), "lt_vs_ng": ("lt", "ng"), "bs_vs_lt": ("bs", "lt")}
    out = {}
    for pn, (so, sr) in pairs.items():
        if so not in data or sr not in data:
            continue
        o, r = data[so], data[sr]
        names = [(w.lower(), mp[w].lower()) for w in universe if w.lower() in o.sigs and mp[w].lower() in r.sigs]
        missing = [w for w in universe if not (w.lower() in o.sigs and mp[w].lower() in r.sigs)]
        try:
            res = compare_pair(kind, o, r, names, extra) if names else {}
        except Exception as e:
            out[pn] = {"error": repr(e), "signals": 0}
            continue
        out[pn] = {"signals": len(res), "pass": sum(1 for v in res.values() if v["pass"]), "missing": len(missing),
                   "missing_names": missing[:5], "analysis_pass": bool(res) and all(v["pass"] for v in res.values()) and not missing,
                   "worst": sorted(((n, v["err"], v["tol"]) for n, v in res.items() if not v["pass"]), key=lambda t: -(t[1] / max(t[2], 1e-300)))[:3]}
    return out


def cmd_report(a):
    jobsel = argparse.Namespace(mode=a.mode, only=a.only, limit=0)
    jobs = load_jobs(jobsel)
    outdir = WORK / a.mode
    recs = json.loads((outdir / "records.json").read_text("utf-8"))
    rows = []
    for j in jobs:
        if j["key"] not in recs:
            continue
        rec = recs[j["key"]]
        cmp_ = analysis_compare(j, rec, outdir)
        rows.append({"file": j["set"]["file"], "name": j["set"]["name"], "idx": j["idx"], "kind": j["analysis"]["kind"], "label": j["analysis"]["label"],
                     "vendor": j["set"]["vendor"], "devices": j["set"]["devices"], "mode": a.mode,
                     "runs": {s: {k: v for k, v in rec[s].items()} for s in SIMS}, "compare": cmp_})
    res = {"mode": a.mode, "rows": rows}
    Path(a.out).write_text(json.dumps(res, indent=1), encoding="utf-8")
    print(f"{len(rows)} analyses -> {a.out}")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("decks")
    p.add_argument("sets", nargs="+")
    p = sub.add_parser("run")
    p.add_argument("--mode", choices=["tight", "default"], default="tight")
    p.add_argument("--workers", type=int, default=1)
    p.add_argument("--only", default="")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--fresh", action="store_true")
    p = sub.add_parser("report")
    p.add_argument("--mode", choices=["tight", "default"], default="tight")
    p.add_argument("--only", default="")
    p.add_argument("--out", default=str(WORK / "results_tight.json"))
    a = ap.parse_args()
    WORK.mkdir(parents=True, exist_ok=True)
    {"decks": cmd_decks, "run": cmd_run, "report": cmd_report}[a.cmd](a)


if __name__ == "__main__":
    main()
