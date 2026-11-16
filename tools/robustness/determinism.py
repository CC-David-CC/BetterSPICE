#!/usr/bin/env python3
"""Determinism check: the same 20 circuits through the simulators twice (LTspice only with ROBUST_RUN_LTSPICE=1), then compare what the table counts
(ran to the end, failure class, within tolerance per pair). Wall times are allowed to differ, nothing else is.

    python tools/robustness/determinism.py [--mode tight] [--n 20]
"""
import argparse, json, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import robust


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", default="tight")
    ap.add_argument("--n", type=int, default=20)
    a = ap.parse_args()
    decks = [d for d in json.loads((robust.WORK / "decks.json").read_text("utf-8")) if "analyses" in d and "error" not in d]
    pick = [decks[i * len(decks) // a.n]["file"] for i in range(a.n)]  # evenly spread over the sorted suite
    regex = "^(" + "|".join(p.replace(".", r"\.") for p in pick) + ")$"
    out = []
    for run in (1, 2):
        tag = f"det{run}"
        py = [sys.executable, str(Path(robust.__file__)), "run", "--mode", a.mode, "--tag", tag, "--only", regex, "--fresh"]
        subprocess.run(py, check=True, capture_output=True)
        rep = robust.WORK / f"results_{tag}.json"
        subprocess.run([sys.executable, str(Path(robust.__file__)), "report", "--mode", a.mode, "--tag", tag, "--only", regex, "--out", str(rep)], check=True, capture_output=True)
        out.append(json.loads(rep.read_text("utf-8"))["rows"])
    diffs = []
    n_an = 0
    for r1, r2 in zip(*out):
        n_an += 1
        assert (r1["file"], r1["idx"]) == (r2["file"], r2["idx"])
        for s in robust.SIMS if robust.RUN_LTSPICE else ("bs", "bn", "ng"):
            for k in ("ran", "fail_class", "points"):
                if r1["runs"][s][k] != r2["runs"][s][k]:
                    diffs.append((r1["file"], r1["label"], s, k, r1["runs"][s][k], r2["runs"][s][k]))
        for pn in set(r1["compare"]) | set(r2["compare"]):
            c1, c2 = r1["compare"].get(pn), r2["compare"].get(pn)
            if (c1 or {}).get("analysis_pass") != (c2 or {}).get("analysis_pass") or (c1 or {}).get("pass") != (c2 or {}).get("pass"):
                diffs.append((r1["file"], r1["label"], pn, "pass", c1 and c1.get("pass"), c2 and c2.get("pass")))
    res = {"circuits": len(pick), "analyses": n_an, "differences": diffs, "files": pick,
           "note": " through all three simulators" if robust.RUN_LTSPICE else " through BetterSPICE (rescue on and off) and ngspice, LTspice not run"}
    (robust.WORK / "determinism.json").write_text(json.dumps(res, indent=1), encoding="utf-8")
    print(f"{len(pick)} circuits, {n_an} analyses, run twice: {len(diffs)} differences")
    for d in diffs:
        print("  ", d)


if __name__ == "__main__":
    main()
