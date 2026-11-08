#!/usr/bin/env python3
"""Hand check of the comparison: for a few analyses, read the LTspice .raw with a second, independent reader
(struct, no numpy dtype tricks), rerun BetterSPICE and ngspice to JSON, pick the same signal at the same time points
and print the three values side by side, then the worst error computed here against the one robust.py reports.

    python tools/robustness/spotcheck.py [work dir of a mode, default <work>/tight]
"""
import json, struct, sys, subprocess, math
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import robust

WORK = robust.WORK
MODE = Path(sys.argv[1]) if len(sys.argv) > 1 else WORK / "tight"
CASES = [("verification/circuits/rc_step.bsc", "tran", "v(out)"),
         ("verification/circuits/bjt_ce.bsc", "ac", "v(out)"),
         ("verification/circuits/divider.bsc", "dc", "v(out)"),
         ("verification/circuits/diode_rectifier.bsc", "tran", "v(out)"),
         ("verification/circuits/cmos_inverter.bsc", "dc", "v(out)")]


def raw_slow(path):
    """Second raw reader: header by hand, every record with struct.unpack."""
    b = Path(path).read_bytes()
    k = b.find("Binary:\n".encode("utf-16le"))
    head = b[:k].decode("utf-16le")
    body = b[k + 16:]
    names, nv, npt, flags = [], 0, 0, ""
    inv = False
    for ln in head.split("\n"):
        if ln.startswith("No. Variables:"):
            nv = int(ln.split(":")[1])
        elif ln.startswith("No. Points:"):
            npt = int(ln.split(":")[1])
        elif ln.startswith("Flags:"):
            flags = ln.split(":")[1].lower()
        elif ln.startswith("Variables:"):
            inv = True
        elif inv and ln.strip():
            names.append(ln.split("\t")[2])
    cols = [[] for _ in range(nv)]
    if "complex" in flags:
        sz = 16 * nv
        for i in range(npt):
            v = struct.unpack(f"<{2 * nv}d", body[i * sz:(i + 1) * sz])
            for j in range(nv):
                cols[j].append(complex(v[2 * j], v[2 * j + 1]))
    elif "double" in flags:
        sz = 8 * nv
        for i in range(npt):
            v = struct.unpack(f"<{nv}d", body[i * sz:(i + 1) * sz])
            for j in range(nv):
                cols[j].append(v[j])
    else:
        sz = 8 + 4 * (nv - 1)
        for i in range(npt):
            v = struct.unpack("<d" + "f" * (nv - 1), body[i * sz:(i + 1) * sz])
            for j in range(nv):
                cols[j].append(v[j])
    return names, cols


def main():
    decks = {d["file"]: d for d in json.loads((WORK / "decks.json").read_text("utf-8")) if "analyses" in d}
    recs = json.loads((MODE / "records.json").read_text("utf-8"))
    res = json.loads((WORK / "results_tight.json").read_text("utf-8"))["rows"]
    for f, kind, sig in CASES:
        d = decks[f]
        idx = next(i for i, a in enumerate(d["analyses"]) if a["kind"] == kind)
        key = robust.job_key(f, idx, "tight")
        an = d["analyses"][idx]
        # the signal's names in each simulator
        name = next(n for n in d["map"] if n.lower() == sig or d["map"][n].lower() == sig)
        ngn, ltn = d["map"][name].lower(), d["map"][name].lower()
        print(f"=== {f} {an['label']}  signal {name}  (ngspice vector {d['map'][name]})")
        names, cols = raw_slow(MODE / f"{key}.lt.raw")
        names_l = [n.lower() for n in names]
        print("  LTspice raw: plot variables", names, "points", len(cols[0]))
        xl, yl = np.abs(np.array(cols[0]).real) if kind in ("tran", "ac") else np.array(cols[0]).real, np.array(cols[names_l.index(ltn)])
        env = robust.env()
        bs_args = robust.bs_cmd(str(robust.REPO / f), an, d["reltol"]) + ["--out", str(WORK / "tmp" / "spot_bs.json")]
        subprocess.run([str(c) for c in bs_args], env=env, cwd=robust.REPO, capture_output=True, timeout=120)
        subprocess.run([str(robust.BSPICE), "ngspice", str(MODE / f"{key}.ng.cir"), "--out", str(WORK / "tmp" / "spot_ng.json")], env=env, cwd=robust.REPO, capture_output=True, timeout=120)
        bs = json.loads((WORK / "tmp" / "spot_bs.json").read_text())
        ng = json.loads((WORK / "tmp" / "spot_ng.json").read_text())
        if kind == "ac":
            xb = np.array(bs["f"])
            sb = next(s for s in bs["series"] if s["name"].lower() == name.lower())
            yb = np.array(sb["mag_db"])
            sn = next(s for s in ng["series"] if s["name"].lower() == ngn)
            yn = 20 * np.log10(np.abs(np.array(sn["values"]) + 1j * np.array(sn["imag"])))
            yl = 20 * np.log10(np.abs(yl))
            xn = np.array(ng["x"])
            pts = [xb[0], xb[len(xb) // 3], xb[len(xb) // 2], xb[-1]]
            unit = "dB"
        else:
            xb = np.array(bs["t"])
            sb = next(s for s in bs["series"] if s["name"].lower() == name.lower())
            yb = np.array(sb["values"])
            sn = next(s for s in ng["series"] if s["name"].lower() == ngn)
            yn = np.array(sn["values"])
            xn = np.array(ng["x"])
            lo, hi = min(xb[0], xn[0], xl[0]), max(xb[-1], xn[-1], xl[-1])
            pts = [lo + (hi - lo) * q for q in (0.0, 0.25, 0.5, 0.75, 1.0)]
            unit = "V"
        print(f"  grids: BetterSPICE {len(xb)} pts, ngspice {len(xn)} pts, LTspice {len(xl)} pts")
        order = np.argsort(xl, kind="stable")
        for p in pts:
            print(f"  x={p:.6g}:  BS {np.interp(p, xb, yb):.9g}   ng {np.interp(p, xn if kind != 'dc' else np.sort(xn), yn if kind != 'dc' else yn[np.argsort(xn)]):.9g}   LT {np.interp(p, xl[order], yl[order]):.9g} {unit}")
        # worst difference on the union grid, simple version (no 1e-12 merging)
        g = np.unique(np.concatenate([xb, xn, xl[order]]))
        g = g[(g >= max(xb[0], xn.min(), xl.min())) & (g <= min(xb[-1], xn.max(), xl.max()))]
        ib = np.interp(g, xb, yb)
        io = np.argsort(xn)
        i_n = np.interp(g, xn[io], yn[io])
        i_l = np.interp(g, xl[order], yl[order])
        mine = {"bs_vs_ng": np.max(np.abs(ib - i_n)), "lt_vs_ng": np.max(np.abs(i_l - i_n)), "bs_vs_lt": np.max(np.abs(ib - i_l))}
        row = next(r for r in res if r["file"] == f and r["idx"] == idx)
        # robust.py's number for the same signal
        data = {s: robust.Data.load(MODE / f"{key}.{s}.npz") for s in ("bs", "ng", "lt")}
        tool = {}
        for pn, (a, b) in {"bs_vs_ng": ("bs", "ng"), "lt_vs_ng": ("lt", "ng"), "bs_vs_lt": ("bs", "lt")}.items():
            if kind == "ac":
                r_ = robust.compare_ac([(name.lower(), ngn)], data[a], data[b], robust.vmax_db(data[b]))[name.lower()]["err"]
            else:
                r_ = robust.compare_signal(kind, name.lower(), data[a].x, data[a].sigs[name.lower()], data[b].x, data[b].sigs[ngn], {"tran_tol": d["tran_tol"]})["err"]
            tool[pn] = r_
        for pn in mine:
            print(f"  worst |diff| {pn}: this script {mine[pn]:.4e}   robust.py {tool[pn]:.4e}   {'same' if math.isclose(mine[pn], tool[pn], rel_tol=1e-3, abs_tol=1e-12) else 'DIFFERENT (see note)'}")
        print()


if __name__ == "__main__":
    main()
