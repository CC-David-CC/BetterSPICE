#!/usr/bin/env python3
"""Summaries of robust.py reports: tables for docs/ROBUSTNESS.md and the machine-readable results.json.

    python tools/robustness/summarize.py --set verify:tight=<results.json> --set verify:default=<results.json> ...
        --verify-json <bspice verify --json output> --meta meta.json --out tools/robustness/results.json --md out.md
"""
import argparse, json, statistics as st
from collections import Counter, defaultdict
from pathlib import Path

SIMS = ("bs", "bn", "ng", "lt")
NAME = {"bn": "BetterSPICE (rescue off)", "bs": "BetterSPICE (default)", "ng": "ngspice", "lt": "LTspice"}
PAIRS = (("bn_vs_ng", "BetterSPICE (rescue off) vs ngspice"), ("bs_vs_ng", "BetterSPICE (default) vs ngspice"), ("lt_vs_ng", "LTspice vs ngspice"), ("bs_vs_lt", "BetterSPICE (default) vs LTspice"), ("bn_vs_lt", "BetterSPICE (rescue off) vs LTspice"))
REFS = (("bn_vs_ref", "BetterSPICE (rescue off)"), ("bs_vs_ref", "BetterSPICE (default)"), ("ng_vs_ref", "ngspice"), ("lt_vs_ref", "LTspice"))


def med(v):
    v = [x for x in v if x is not None]
    return st.median(v) if v else None


def norm(m):
    import re
    m = re.sub(r"\S+\.cir\(\d+\):", "<deck>:", m)
    m = re.sub(r"[A-Za-z]:[\\/][^\s|;]*", "<path>", m)
    m = re.sub(r"\b\d+(\.\d+)?([eE][-+]?\d+)?[a-zA-Z]*\b", "#", m)
    parts = list(dict.fromkeys(x.strip() for x in m.split(";")))
    return re.sub(r"\s+", " ", "; ".join(parts)).strip()[:200]


def rerun(r, s):
    """False when simulator s has no record of its own for this analysis (an LTspice run not repeated, see robust.py ltreuse)."""
    return r["runs"][s].get("fail_class") != "not_rerun"


def summarize(rows):
    out = {"analyses": len(rows), "circuits": len({r["file"] for r in rows}), "by_kind": dict(Counter(r["kind"] for r in rows)), "sims": {}, "pairs": {}, "failures": {}}
    out["rescue"] = {"default_runs_that_used_the_doctor": sum(1 for r in rows if r["runs"]["bs"].get("rescued")),
                     "ran_with_rescue_failed_without": sum(1 for r in rows if r["runs"]["bs"]["ran"] and not r["runs"]["bn"]["ran"]),
                     "ran_without_rescue_failed_with": sum(1 for r in rows if r["runs"]["bn"]["ran"] and not r["runs"]["bs"]["ran"])}
    out["lt_ran_bn_not"] = sum(1 for r in rows if r["runs"]["lt"]["ran"] and not r["runs"]["bn"]["ran"])
    out["bn_ran_lt_not"] = sum(1 for r in rows if r["runs"]["bn"]["ran"] and not r["runs"]["lt"]["ran"] and rerun(r, "lt"))
    out["lt_reused"] = sum(1 for r in rows if r["runs"]["lt"].get("reused_from"))
    out["lt_not_rerun"] = sum(1 for r in rows if not rerun(r, "lt"))
    out["lt_reused_circuits"] = len({r["file"] for r in rows if rerun(r, "lt")})
    for s in SIMS:
        runs = [r["runs"][s] for r in rows if rerun(r, s)]
        ran = [x for x in runs if x["ran"]]
        fc = Counter(x["fail_class"] for x in runs if not x["ran"])
        o = {"attempted": len(runs), "read": sum(1 for x in runs if x["fail_class"] != "read" and x["fail_class"] != "tool_error"), "ran_to_end": len(ran),
             "fail_read": fc.get("read", 0), "fail_converge": fc.get("converge", 0), "fail_timeout": fc.get("timeout", 0),
             "fail_other": fc.get("other", 0) + fc.get("tool_error", 0),
             "wall_median_s": med([x["wall_s"] for x in ran]), "wall_total_s": sum(x["wall_s"] or 0 for x in runs),
             "by_kind_ran": {k: sum(1 for r in rows if r["kind"] == k and r["runs"][s]["ran"]) for k in out["by_kind"]}}
        if s == "lt":
            o["reported_median_s"] = med([x.get("reported_s") for x in ran])
            o["analyses_with_ignored_model_params"] = sum(1 for x in runs if x.get("ignored_params"))
            o["windows_seen_max"] = max((x.get("windows", 0) for x in runs), default=0)
        circ = defaultdict(list)
        for r in rows:
            if rerun(r, s):
                circ[r["file"]].append(r["runs"][s]["ran"])
        o["circuits_all_ran"] = sum(1 for v in circ.values() if all(v))
        o["circuits_attempted"] = len(circ)
        out["sims"][s] = o
        g = Counter((x["fail_class"], norm(x["msg"])) for x in runs if not x["ran"])
        out["failures"][s] = [{"class": k[0], "message": k[1], "count": n} for k, n in g.most_common(12)]
    for pn, _ in PAIRS + tuple((a, b) for a, b in REFS):
        both = [r["compare"][pn] for r in rows if pn in r["compare"] and "error" not in r["compare"][pn]]
        p = {"analyses_compared": len(both), "analyses_pass": sum(1 for c in both if c["analysis_pass"]), "signals": sum(c["signals"] for c in both),
             "signals_pass": sum(c["pass"] for c in both), "signals_missing": sum(c["missing"] for c in both),
             "analyses_pass_x10": sum(1 for c in both if c.get("analysis_pass_x10")), "signals_pass_x10": sum(c.get("pass_x10", 0) for c in both)}
        p["by_kind"] = {}
        for k in out["by_kind"]:
            bk = [r["compare"][pn] for r in rows if r["kind"] == k and pn in r["compare"] and "error" not in r["compare"][pn]]
            p["by_kind"][k] = {"compared": len(bk), "pass": sum(1 for c in bk if c["analysis_pass"]), "signals": sum(c["signals"] for c in bk), "signals_pass": sum(c["pass"] for c in bk)}
        out["pairs"][pn] = p
    # where LTspice does better than BetterSPICE
    lt_better = []
    for r in rows:
        if r["runs"]["lt"]["ran"] and not r["runs"]["bs"]["ran"]:
            lt_better.append({"file": r["file"], "analysis": r["label"], "what": "LTspice ran, BetterSPICE did not", "bs": r["runs"]["bs"]["msg"][:120]})
        c1, c2 = r["compare"].get("bs_vs_ng"), r["compare"].get("lt_vs_ng")
        if c1 and c2 and c2["analysis_pass"] and not c1["analysis_pass"]:
            lt_better.append({"file": r["file"], "analysis": r["label"], "what": "agrees with ngspice, BetterSPICE does not"})
    bs_better = [r for r in rows if r["runs"]["bs"]["ran"] and not r["runs"]["lt"]["ran"] and rerun(r, "lt")]
    out["lt_better"] = lt_better
    out["lt_ran_bs_not"] = sum(1 for x in lt_better if x["what"].startswith("LTspice ran"))
    out["bs_ran_lt_not"] = len(bs_better)
    out["lt_closer_to_ng_than_bs"] = sum(1 for x in lt_better if x["what"].startswith("agrees"))
    ok = lambda r, k: bool(r["compare"].get(k, {}).get("analysis_pass"))
    has = lambda r, k: k in r["compare"] and "error" not in r["compare"][k]
    both = [r for r in rows if has(r, "bs_vs_ref") and has(r, "lt_vs_ref")]
    out["ref_lt_within_bs_not"] = sum(1 for r in both if ok(r, "lt_vs_ref") and not ok(r, "bs_vs_ref"))
    out["ref_bs_within_lt_not"] = sum(1 for r in both if ok(r, "bs_vs_ref") and not ok(r, "lt_vs_ref"))
    bn = [r for r in rows if has(r, "bs_vs_ref") and has(r, "ng_vs_ref")]
    out["ref_ng_within_bs_not"] = sum(1 for r in bn if ok(r, "ng_vs_ref") and not ok(r, "bs_vs_ref"))
    out["ref_bs_within_ng_not"] = sum(1 for r in bn if ok(r, "bs_vs_ref") and not ok(r, "ng_vs_ref"))
    c = [r for r in rows if r["compare"].get("bs_vs_ng") and r["compare"].get("lt_vs_ng") and r["compare"]["bs_vs_ng"]["analysis_pass"] and not r["compare"]["lt_vs_ng"]["analysis_pass"]]
    out["bs_closer_to_ng_than_lt"] = len(c)
    return out


def md_table(name, s):
    L = []
    n = s["analyses"]
    L.append(f"{n} analyses of {s['circuits']} circuits ({', '.join(f'{v} {k}' for k, v in s['by_kind'].items())}).\n")
    L.append("| | BetterSPICE | ngspice | LTspice |\n|---|---:|---:|---:|")
    def row(label, f):
        L.append(f"| {label} | " + " | ".join(f(s["sims"][x]) for x in SIMS) + " |")
    row("Netlist read without a parse error", lambda o: f"{o['read']} of {o['attempted']}")
    row("Ran to the end", lambda o: f"{o['ran_to_end']} of {o['attempted']}")
    row("Failed: could not read the netlist", lambda o: str(o["fail_read"]))
    row("Failed: did not converge or stopped early", lambda o: str(o["fail_converge"]))
    row("Failed: timeout or other", lambda o: str(o["fail_timeout"] + o["fail_other"]))
    row("Circuits with every analysis run", lambda o: f"{o['circuits_all_ran']} of {s['circuits']}")
    row("Median wall time of a run (process, s)", lambda o: f"{o['wall_median_s']:.3f}" if o["wall_median_s"] is not None else "-")
    L.append("")
    hdr = "| {} | analyses compared | within the verify tolerances | within 10x the tolerances | signals compared | signals within the verify tolerances |"
    sep = "|---|---:|---:|---:|---:|---:|"
    L.append(hdr.format("Agreement"))
    L.append(sep)
    for pn, lab in PAIRS:
        p = s["pairs"][pn]
        L.append(f"| {lab} | {p['analyses_compared']} | {p['analyses_pass']} | {p['analyses_pass_x10']} | {p['signals']} | {p['signals_pass']} |")
    if s["pairs"]["ng_vs_ref"]["analyses_compared"]:
        L.append("")
        L.append(hdr.format("Against the refined ngspice reference (op, dc, tran)"))
        L.append(sep)
        for pn, lab in REFS:
            p = s["pairs"][pn]
            L.append(f"| {lab} | {p['analyses_compared']} | {p['analyses_pass']} | {p['analyses_pass_x10']} | {p['signals']} | {p['signals_pass']} |")
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--set", action="append", default=[], help="name:mode=results.json")
    ap.add_argument("--meta", default="")
    ap.add_argument("--timing", default="")
    ap.add_argument("--vendor", default="")
    ap.add_argument("--determinism", default="")
    ap.add_argument("--spotcheck", default="")
    ap.add_argument("--verify-json", default="", help="output of `bspice verify verification/circuits --json`: in-process times and its own pass count")
    ap.add_argument("--out", required=True)
    ap.add_argument("--md", default="")
    a = ap.parse_args()
    res = {"meta": json.loads(Path(a.meta).read_text("utf-8")) if a.meta else {}, "sets": {}}
    if a.timing:
        res["timing"] = json.loads(Path(a.timing).read_text("utf-8"))
    md = []
    vj = json.loads(Path(a.verify_json).read_text("utf-8")) if a.verify_json else None
    for spec in a.set:
        key, path = spec.split("=", 1)
        name, mode = key.split(":")
        rows = json.loads(Path(path).read_text("utf-8"))["rows"]
        s = summarize(rows)
        res["sets"][f"{name}:{mode}"] = {"summary": s, "rows": [{k: v for k, v in r.items() if k not in ("devices",)} for r in rows]}
        md.append(f"### {name}, {mode}\n\n" + md_table(name, s) + "\n")
    if vj:
        ans = [an for r in vj["results"] for an in r["analyses"]]
        sm = vj["summary"]
        tt = res["sets"].get("verify:tight")
        lt_rep = [r["runs"]["lt"].get("reported_s") for r in tt["rows"] if r["runs"]["lt"]["ran"]] if tt else []
        res["verify_own"] = {"circuits": sm["circuits"], "circuits_pass": sm["circuits_pass"], "analyses": sm["analyses"], "analyses_pass": sm["analyses_pass"], "signals": sm["signals"], "signals_pass": sm["signals_pass"], "threads": vj.get("threads")}
        res["timing_verify_suite"] = {
            "analyses": len(ans),
            "bs_in_process_ms_total": sum(x["ours_ms"] for x in ans), "bs_in_process_ms_median": med([x["ours_ms"] for x in ans]),
            "ngspice_in_process_ms_total": sum(x["ng_ms"] for x in ans), "ngspice_in_process_ms_median": med([x["ng_ms"] for x in ans]),
            "ltspice_log_elapsed_s_total": sum(v for v in lt_rep if v is not None), "ltspice_log_elapsed_ms_median": 1000 * med(lt_rep) if lt_rep else None,
            "note": "in-process times of bspice verify (note: with refinement reruns excluded) and LTspice's own `Total elapsed time` line; process wall times are in each set's summary"}
    if a.vendor:
        v = json.loads(Path(a.vendor).read_text("utf-8"))["rows"]
        res["vendor"] = {"rows": v}
        for var in ("ours", "direct"):
            vv = [x for x in v if x["variant"] == var]
            res["vendor"][var] = {"decks": len(vv), "ngspice_ran": sum(x["runs"]["ng"]["ran"] for x in vv), "ltspice_ran": sum(x["runs"]["lt"]["ran"] for x in vv),
                                  "lt_vs_ng_compared": sum(1 for x in vv if x["compare"]), "lt_vs_ng_within_tolerance": sum(1 for x in vv if x["compare"].get("analysis_pass")),
                                  "signals": sum(x["compare"].get("signals", 0) for x in vv), "signals_within_tolerance": sum(x["compare"].get("pass", 0) for x in vv)}
    if a.determinism:
        res["determinism"] = json.loads(Path(a.determinism).read_text("utf-8"))
    if a.spotcheck:
        res["spotcheck"] = Path(a.spotcheck).read_text("utf-8", errors="replace")
    Path(a.out).write_text(json.dumps(res, indent=1), encoding="utf-8")
    if a.md:
        Path(a.md).write_text("\n".join(md), encoding="utf-8")
    print("\n".join(md))


if __name__ == "__main__":
    main()
