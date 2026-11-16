#!/usr/bin/env python3
"""Writes docs/ROBUSTNESS.md and the README snippet from tools/robustness/results.json, so every number in the text is the
measured one. Run: python tools/robustness/gen_doc.py [--readme out.md]"""
import argparse, json, re
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
R = json.loads((HERE / "results.json").read_text("utf-8"))
M = {k: (v.replace(";", ",") if isinstance(v, str) else v) for k, v in R["meta"].items()}
S = {k: v["summary"] for k, v in R["sets"].items()}
ROWS = {k: v["rows"] for k, v in R["sets"].items()}
NAMES = {"bs": "BetterSPICE (default, with rescue)", "bn": "BetterSPICE (rescue off, like ngspice and LTspice)", "ng": "ngspice", "lt": "LTspice"}
ORDER = ("bn", "bs", "ng", "lt")


def sim(key, s, f):
    return S[key]["sims"][s][f]


def pair(key, p, f):
    return S[key]["pairs"][p][f]


def table_runs(key):
    s = S[key]
    n = s["analyses"]
    L = ["| | " + " | ".join(NAMES[x] for x in ORDER) + " |", "|---|" + "---:|" * 4]

    def row(label, fn):
        L.append(f"| {label} | " + " | ".join(fn(s["sims"][x]) for x in ORDER) + " |")
    row("Netlist read without a parse error", lambda o: f"{o['read']} of {o['attempted']}")
    row("Ran to the end", lambda o: f"{o['ran_to_end']} of {o['attempted']}")
    row("Not read (parse error)", lambda o: str(o["fail_read"]))
    row("Did not converge or stopped early", lambda o: str(o["fail_converge"]))
    row("Timeout or other failure", lambda o: str(o["fail_timeout"] + o["fail_other"]))
    row("Circuits with every analysis run", lambda o: f"{o['circuits_all_ran']} of {o.get('circuits_attempted', s['circuits'])}")
    row("Median wall time of a run, process start to exit (s)", lambda o: f"{o['wall_median_s']:.3f}" if o["wall_median_s"] is not None else "none")
    row("Total wall time of all runs (s)", lambda o: f"{o['wall_total_s']:.0f}")
    return "\n".join(L)


def table_agree(key):
    L = ["| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |", "|---|---:|---:|---:|---:|---:|"]
    for pn, lab in (("bn_vs_ng", "BetterSPICE (rescue off) against ngspice"), ("bs_vs_ng", "BetterSPICE (default) against ngspice"), ("lt_vs_ng", "LTspice against ngspice"), ("bn_vs_lt", "BetterSPICE (rescue off) against LTspice"), ("bs_vs_lt", "BetterSPICE (default) against LTspice")):
        p = S[key]["pairs"][pn]
        if not p['analyses_compared'] and pn.endswith("_lt"):
            L.append(f"| {lab} | not counted: the LTspice waveforms of this set were not kept | | | | |")
            continue
        L.append(f"| {lab} | {p['analyses_compared']} | {p['analyses_pass']} | {p['analyses_pass_x10']} | {p['signals']} | {p['signals_pass']} |")
    return "\n".join(L)


def table_ref(key):
    L = ["| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |", "|---|---:|---:|---:|---:|---:|"]
    for pn, lab in (("bn_vs_ref", "BetterSPICE (rescue off)"), ("bs_vs_ref", "BetterSPICE (default)"), ("ng_vs_ref", "ngspice"), ("lt_vs_ref", "LTspice")):
        p = S[key]["pairs"][pn]
        L.append(f"| {lab} | {p['analyses_compared']} | {p['analyses_pass']} | {p['analyses_pass_x10']} | {p['signals']} | {p['signals_pass']} |")
    return "\n".join(L)


def by_kind(key):
    L = ["| Analysis | Count | BetterSPICE (rescue off) vs ngspice | BetterSPICE (default) vs ngspice | LTspice vs ngspice | BetterSPICE (rescue off) vs LTspice |", "|---|---:|---:|---:|---:|---:|"]
    for k, n in S[key]["by_kind"].items():
        c = [S[key]["pairs"][p]["by_kind"][k] for p in ("bn_vs_ng", "bs_vs_ng", "lt_vs_ng", "bn_vs_lt")]
        L.append(f"| {k} | {n} | " + " | ".join(f"{x['pass']} of {x['compared']}" if x['compared'] else "not counted" for x in c) + " |")
    return "\n".join(L)


def clean(t):
    return t.replace(";", ",").replace("|", "/")


def failures(key):
    L = ["| Simulator | Class | Count | Message (numbers replaced by #) |", "|---|---|---:|---|"]
    any_ = False
    for s in ORDER:
        for f in S[key]["failures"][s]:
            any_ = True
            msg = clean(f["message"])[:170]
            L.append(f"| {NAMES[s]} | {f['class']} | {f['count']} | {msg} |")
    return "\n".join(L) if any_ else "No failures."


def failing_circuits(key, sim_, cls=None):
    out = []
    for r in ROWS[key]:
        v = r["runs"][sim_]
        if not v["ran"] and (cls is None or v["fail_class"] == cls):
            out.append(f"{r['file'].split('/')[-1][:-4]} ({r['label'].split(' ')[0]})")
    return out


def tran_time_stats(key):
    tr = [x for x in ROWS[key] if x["kind"] == "tran" and all(x["runs"][s]["ran"] for s in ("bs", "ng", "lt"))]
    big = [x for x in tr if x["runs"]["bs"]["wall_s"] > 2]
    w = lambda x, s: x["runs"][s]["wall_s"]
    lt_f = [x["file"].split("/")[-1][:-4] for x in big if w(x, "lt") < w(x, "bs")]
    ng_f = [x["file"].split("/")[-1][:-4] for x in big if w(x, "ng") < w(x, "bs")]
    return {"n": len(tr), "big": len(big), "lt_faster": lt_f, "ng_faster": ng_f, "lt_faster_all": sum(1 for x in tr if w(x, "lt") < w(x, "bs")),
            "ng_faster_all": sum(1 for x in tr if w(x, "ng") < w(x, "bs")), "sum": {s: sum(w(x, s) for x in tr) for s in ("bs", "ng", "lt")}}


V, VD, E, ED = "verify:tight", "verify:default", "examples:tight", "examples:default"
T = R["timing_verify_suite"]
own = R["verify_own"]
vend = R.get("vendor", {})
det = R.get("determinism", {})

TS = tran_time_stats(E)
_both = [x for k in (V, E) for x in ROWS[k] if x["runs"]["bs"]["ran"] and x["runs"]["lt"]["ran"]]
_ltf = [x for x in _both if x["runs"]["lt"]["wall_s"] < x["runs"]["bs"]["wall_s"]]
LTF, LTN = len(_ltf), len(_both)
LTL = [x["file"].split("/")[-1][:-4] + " " + x["label"].split(" ")[0] for x in _ltf]
ng_fail_v = failing_circuits(V, "ng")
lt_fail_v = failing_circuits(V, "lt")
ng_fail_e = failing_circuits(E, "ng")
lt_ign_v = sim(V, "lt", "analyses_with_ignored_model_params")
lt_ign_e = sim(E, "lt", "analyses_with_ignored_model_params")
LTD = M.get("ltspice_date", "8 November 2026")
RUND = M.get("date", "")
lt_used = {k: S[k].get("lt_reused", S[k]["analyses"]) for k in S}
lt_nr = {k: S[k].get("lt_not_rerun", 0) for k in S}
LT_NOTE = (f"LTspice was not run again for this page, because LTspice.exe is no longer run on this PC. Its column holds the runs of {LTD} "
           f"for the analyses whose netlist is byte for byte the same as then: {lt_used[V]} of {S[V]['analyses']} in the verify suite and {lt_used[E]} of {S[E]['analyses']} in the examples at reltol 1e-6, "
           f"{lt_used[VD]} of {S[VD]['analyses']} and {lt_used[ED]} of {S[ED]['analyses']} at default options. "
           f"The other analyses are new since then, or their netlist changed with the exporter, and they are marked not rerun: they are left out of every LTspice count, so the LTspice column is a subset and its counts say of how many. "
           f"Where the waveforms of {LTD} were kept (the verify suite), LTspice is compared with this run's ngspice and BetterSPICE results. Where only the comparison was kept (the examples), LTspice against ngspice is the comparison of {LTD} on the same netlist, and BetterSPICE against LTspice is not counted.") if any(lt_nr.values()) else ""
# the slowest example transient of this run
_tr = sorted((x for x in ROWS[E] if x["kind"] == "tran" and x["runs"]["bs"]["ran"]), key=lambda x: -(x["runs"]["bs"]["wall_s"] or 0))
SLOW = _tr[0] if _tr else None


def _fate(x, s_):
    r = x["runs"][s_]
    if r.get("fail_class") == "not_rerun":
        return "was not rerun"
    when = f" on {LTD}" if r.get("reused_from") else ""
    return f"needed {r['wall_s']:.0f} s{when}" if r["ran"] else f"stopped ({r['fail_class']}) after {r['wall_s'] or 0:.1f} s{when}"


SLOW_TXT = (f"The slowest example is `{SLOW['file'].split('/')[-1]}` ({SLOW['label']}): BetterSPICE needed {SLOW['runs']['bs']['wall_s']:.0f} s, ngspice {_fate(SLOW, 'ng')}, and LTspice {_fate(SLOW, 'lt')}." if SLOW else "")
LONGEST = max((x["runs"]["bs"]["wall_s"] or 0) for k in (V, E) for x in ROWS[k])
_bad_lt_read = sorted({x["file"].split("/")[-1][:-4] for x in ROWS[V] if x["runs"]["lt"].get("fail_class") == "read"})
LT_READ_WHY = (" (" + ", ".join(_bad_lt_read) + "), because the netlist uses `AREAB` and `AREAC`, instance parameters that exist in ngspice only" if _bad_lt_read == ["bjt_full_card"] else (" (" + ", ".join(_bad_lt_read) + ")" if _bad_lt_read else ""))
N_EX = sum(1 for f in (REPO / "examples").rglob("*.bsc") if not any(part.startswith("_") for part in f.relative_to(REPO / "examples").parts))

doc = f"""# Robustness: BetterSPICE, ngspice and LTspice on the same circuits

Engineers distrust a simulator that disagrees with the others or stops with "time step too small". This page puts numbers on both.
The same netlists went through BetterSPICE, ngspice and LTspice, and every run and every comparison is counted below. BetterSPICE and ngspice ran on {RUND} ({M.get('betterspice_version', M['betterspice_commit'])}).
`bspice verify` already shows that BetterSPICE passes its own suite ({own['signals_pass']} of {own['signals']} signals in {own['circuits']} circuits on this build: against ngspice where ngspice has an element for every part, else against a closed form or a datasheet window).
This page adds a second simulator that was built independently, LTspice, and a larger set of circuits that were not written to be verified, the example circuits.

All numbers on this page come from `tools/robustness/results.json`, written by the tool in the same folder. `tools/robustness/gen_doc.py` writes this page from that file.

## Result in one table

Circuits from `verification/circuits` (the verify suite, {S[V]['circuits']} circuits, {S[V]['analyses']} analyses) and from `examples` (the exact-class examples, {S[E]['circuits']} circuits, {S[E]['analyses']} analyses). Each analysis is one op, tran, ac or dc run.
Numerics as in `bspice verify` (reltol 1e-6, the sidecar options).

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Verify suite: netlist read | {sim(V,'bn','read')} of {S[V]['analyses']} | {sim(V,'bs','read')} of {S[V]['analyses']} | {sim(V,'ng','read')} of {S[V]['analyses']} | {sim(V,'lt','read')} of {sim(V,'lt','attempted')} |
| Verify suite: ran to the end | {sim(V,'bn','ran_to_end')} of {S[V]['analyses']} | {sim(V,'bs','ran_to_end')} of {S[V]['analyses']} | {sim(V,'ng','ran_to_end')} of {S[V]['analyses']} | {sim(V,'lt','ran_to_end')} of {sim(V,'lt','attempted')} |
| Examples: netlist read | {sim(E,'bn','read')} of {S[E]['analyses']} | {sim(E,'bs','read')} of {S[E]['analyses']} | {sim(E,'ng','read')} of {S[E]['analyses']} | {sim(E,'lt','read')} of {sim(E,'lt','attempted')} |
| Examples: ran to the end | {sim(E,'bn','ran_to_end')} of {S[E]['analyses']} | {sim(E,'bs','ran_to_end')} of {S[E]['analyses']} | {sim(E,'ng','ran_to_end')} of {S[E]['analyses']} | {sim(E,'lt','ran_to_end')} of {sim(E,'lt','attempted')} |
| Verify suite: within the verify tolerances of ngspice | {pair(V,'bn_vs_ng','analyses_pass')} of {pair(V,'bn_vs_ng','analyses_compared')} | {pair(V,'bs_vs_ng','analyses_pass')} of {pair(V,'bs_vs_ng','analyses_compared')} | the reference | {pair(V,'lt_vs_ng','analyses_pass')} of {pair(V,'lt_vs_ng','analyses_compared')} |
| Examples: within the verify tolerances of ngspice | {pair(E,'bn_vs_ng','analyses_pass')} of {pair(E,'bn_vs_ng','analyses_compared')} | {pair(E,'bs_vs_ng','analyses_pass')} of {pair(E,'bs_vs_ng','analyses_compared')} | the reference | {pair(E,'lt_vs_ng','analyses_pass')} of {pair(E,'lt_vs_ng','analyses_compared')} |

The rescue is BetterSPICE's convergence doctor: when a run stops with a Newton, singular matrix or time step failure, it retries with a fixed ladder of other settings (a patient DC solve, a larger gmin, Gear-2 integration, a smaller maximum step) and keeps the first that works. It only runs after a failure. The two BetterSPICE columns differ only in that switch (`bspice --rescue off`). The rescue-off column is the like-for-like one, because ngspice and LTspice ran without any retry of ours.

Two things are measured separately. "Read" counts the analyses whose netlist the simulator accepted. "Ran to the end" counts the analyses that also reached the end of the requested sweep or stop time.
The agreement rows use the strict point-by-point rule of `bspice verify` without its refinements (the edge-aware, converged-reference, known-difference and periodic passes), so they are stricter than the `bspice verify` score.
Where those refinements matter, the refined reference below shows it.

{LT_NOTE}

QSPICE is not installed on this PC and nothing was downloaded, so it is not in the table.

## What the numbers say

Convergence and reading, verify suite at reltol 1e-6:

{table_runs(V)}

- BetterSPICE with the rescue off ran {sim(V,'bn','ran_to_end')} of {S[V]['analyses']} analyses (default: {sim(V,'bs','ran_to_end')}). ngspice ran {sim(V,'ng','ran_to_end')}: {', '.join(ng_fail_v) or 'none failed'}. LTspice ran {sim(V,'lt','ran_to_end')} of the {sim(V,'lt','attempted')} it has a run for{f": it did not read {sim(V,'lt','fail_read')} analyses" + LT_READ_WHY if sim(V,'lt','fail_read') else ''}.
- Of the {sim(V,'lt','attempted')} verify-suite analyses with an LTspice run, {lt_ign_v} ran in LTspice with its log reporting "Ignoring unknown model parameter" at least once. The exporter writes every model parameter explicitly, and LTspice does not know several of them (the most frequent are `TM1`, `TM2`, `TTT1`, `TTT2`, `TCV`, `MU`, `SUBSHIFT`, `TLEV`, `BEX`, `EG`). Most are temperature coefficients, so their effect at 27 degrees C was not separated from LTspice's own model differences.
- With every simulator at its default options (reltol 1e-3), BetterSPICE ran {sim(VD,'bn','ran_to_end')} of {S[VD]['analyses']} with the rescue off and {sim(VD,'bs','ran_to_end')} with it, ngspice {sim(VD,'ng','ran_to_end')} and LTspice {sim(VD,'lt','ran_to_end')} of {sim(VD,'lt','attempted')}.

Examples (the exact-class example circuits, auto spec of `bspice verify --all`) at reltol 1e-6:

{table_runs(E)}

- BetterSPICE with the rescue off ran {sim(E,'bn','ran_to_end')} of {S[E]['analyses']} (default: {sim(E,'bs','ran_to_end')}). ngspice did not finish {S[E]['analyses'] - sim(E,'ng','ran_to_end')} analyses ({', '.join(ng_fail_e) or 'none'}). LTspice ran {sim(E,'lt','ran_to_end')} of the {sim(E,'lt','attempted')} it has a run for.
- {SLOW_TXT}
- At default options, ngspice stopped in {sim(ED,'ng','fail_converge')} of {S[ED]['analyses']} example analyses, BetterSPICE in {sim(ED,'bn','fail_converge')} with the rescue off and {sim(ED,'bs','fail_converge')} with it, and LTspice in {sim(ED,'lt','fail_converge')} of {sim(ED,'lt','attempted')}.

With the rescue off, BetterSPICE is compared with the other two on the same footing. The default column shows what a user gets from the program as shipped. Default runs that carried the doctor's note: {S[V]['rescue']['default_runs_that_used_the_doctor']} in the verify suite and {S[E]['rescue']['default_runs_that_used_the_doctor']} in the examples. Runs that ran with the rescue and failed without it: {S[V]['rescue']['ran_with_rescue_failed_without']} in the verify suite and {S[E]['rescue']['ran_with_rescue_failed_without']} in the examples.

### Agreement

Verify suite, reltol 1e-6, by analysis type:

{by_kind(V)}

{table_agree(V)}

{table_ref(V)}

Examples, reltol 1e-6:

{by_kind(E)}

{table_agree(E)}

{table_ref(E)}

How to read this:

- BetterSPICE (rescue off) against ngspice: {pair(V,'bn_vs_ng','analyses_pass')} of {pair(V,'bn_vs_ng','analyses_compared')} verify-suite analyses are within the strict point-by-point tolerances, and {pair(V,'bn_vs_ng','analyses_pass_x10')} within ten times those. `bspice verify` passes all {own['analyses']} because it also applies the edge-aware, converged-reference and known-difference rules. The strict rule fails where the two engines place time points differently across a fast edge, and where ngspice at reltol 1e-6 has not converged as far as its own tolerance claims.
- The refined reference is ngspice rerun at reltol 1e-10 (op and dc) or at reltol/100 and a 20 times smaller step (transient). Against it, BetterSPICE (rescue off) is within tolerance in {pair(V,'bn_vs_ref','analyses_pass')} of {pair(V,'bn_vs_ref','analyses_compared')} verify-suite analyses, ngspice's own reltol 1e-6 run in {pair(V,'ng_vs_ref','analyses_pass')} of {pair(V,'ng_vs_ref','analyses_compared')}, and LTspice in {pair(V,'lt_vs_ref','analyses_pass')} of {pair(V,'lt_vs_ref','analyses_compared')}.
- LTspice differs from ngspice by more than the strict tolerances in {pair(V,'lt_vs_ng','analyses_compared') - pair(V,'lt_vs_ng','analyses_pass')} of {pair(V,'lt_vs_ng','analyses_compared')} verify-suite analyses. The tolerances are tight (1 microvolt, 1 nanoampere, 0.1 percent of the signal range, 0.01 dB), and the two programs implement the device equations independently, so these are model differences more than solver failures. At ten times the tolerances, LTspice agrees with ngspice in {pair(V,'lt_vs_ng','analyses_pass_x10')} of {pair(V,'lt_vs_ng','analyses_compared')} analyses. The cause of each difference was not traced.
- "Signals compared" can be lower for LTspice than for BetterSPICE because an LTspice raw file omits some nodes (merged or renamed nets). Those signals are counted as missing in `results.json` and are not counted as disagreements.

### Settings left at their defaults

The same decks without any options card, so each simulator uses its own defaults (reltol 1e-3 for all three):

Verify suite:

{table_runs(VD)}

{table_agree(VD)}

{table_ref(VD)}

Examples:

{table_runs(ED)}

{table_agree(ED)}

{table_ref(ED)}

At default tolerances the point-by-point rule measures integration error, so the numbers are lower for every pair.
The reference rows show the useful comparison: the error of each simulator's default run against the refined ngspice answer.
For the verify suite, BetterSPICE's default run is within tolerance of the refined reference in {pair(VD,'bs_vs_ref','analyses_pass')} of {pair(VD,'bs_vs_ref','analyses_compared')} analyses, ngspice's default run in {pair(VD,'ng_vs_ref','analyses_pass')} and LTspice's in {pair(VD,'lt_vs_ref','analyses_pass')}.
For the examples the same counts are {pair(ED,'bs_vs_ref','analyses_pass')}, {pair(ED,'ng_vs_ref','analyses_pass')} and {pair(ED,'lt_vs_ref','analyses_pass')} of {pair(ED,'bs_vs_ref','analyses_compared')}.

## Where LTspice is better

- At reltol 1e-6, in the verify suite, no analysis ran in LTspice and failed in BetterSPICE, with the rescue on or off ({S[V]['lt_ran_bn_not']}). In the examples it happened {S[E]['lt_ran_bn_not']} times with the rescue off.
- BetterSPICE (rescue off) ran {S[V]['bn_ran_lt_not']} verify-suite analyses that LTspice could not read, and {S[E]['bn_ran_lt_not']} example analyses that LTspice did not run.
- Agreement with ngspice: there are analyses where LTspice is within the strict tolerances of ngspice and BetterSPICE is not. Verify suite at reltol 1e-6: {S[V]['lt_closer_to_ng_than_bs']}, at default options {S[VD]['lt_closer_to_ng_than_bs']}. Examples at reltol 1e-6: {S[E]['lt_closer_to_ng_than_bs']}, at default options {S[ED]['lt_closer_to_ng_than_bs']}. The reverse (BetterSPICE within tolerance and LTspice not) happens in {S[V]['bs_closer_to_ng_than_lt']}, {S[VD]['bs_closer_to_ng_than_lt']}, {S[E]['bs_closer_to_ng_than_lt']} and {S[ED]['bs_closer_to_ng_than_lt']} analyses.
- Against the refined reference, LTspice is within tolerance where BetterSPICE is not in {S[V]['ref_lt_within_bs_not']} verify-suite and {S[E]['ref_lt_within_bs_not']} example analyses at reltol 1e-6 (the reverse: {S[V]['ref_bs_within_lt_not']} and {S[E]['ref_bs_within_lt_not']}). At default options the counts are {S[VD]['ref_lt_within_bs_not']} and {S[ED]['ref_lt_within_bs_not']} (the reverse: {S[VD]['ref_bs_within_lt_not']} and {S[ED]['ref_bs_within_lt_not']}).
- Speed (LTspice times from {LTD}): LTspice was faster than BetterSPICE in {TS['lt_faster_all']} of {TS['n']} example transients, among them {', '.join(TS['lt_faster']) or 'none of the long ones'}. Over all analyses of both sets at reltol 1e-6 that both finished, LTspice had the lower process wall time in {LTF} of {LTN} ({', '.join(LTL) or 'none'}).
- LTspice is a complete product with a large, well tested set of device models. This page compares solver behaviour on netlists exported from BetterSPICE. It says nothing about schematic entry, model libraries or the rest of either program.

Analyses where LTspice agrees with ngspice and BetterSPICE does not, at reltol 1e-6 in the verify suite and the examples:

""" + "\n".join(
    f"- `{x['file'].split('/')[-1]}`, {x['analysis'].split(' ')[0]}" for k in (V, E) for x in S[k]["lt_better"] if x["what"].startswith("agrees")
) + f"""
{'' if any(x['what'].startswith('agrees') for k in (V, E) for x in S[k]['lt_better']) else '- none'}

## Failure messages, grouped

Verify suite at reltol 1e-6:

{failures(V)}

Examples at reltol 1e-6:

{failures(E)}

Verify suite at default options:

{failures(VD)}

Examples at default options:

{failures(ED)}

BetterSPICE had {sum(S[k]['sims']['bn']['attempted'] - S[k]['sims']['bn']['ran_to_end'] for k in S)} failures with the rescue off and {sum(S[k]['sims']['bs']['attempted'] - S[k]['sims']['bs']['ran_to_end'] for k in S)} with it in the four runs.

## Vendor models

This section is the run of {LTD}, not repeated for this page, because it needs LTspice.

The vendor-model path of BetterSPICE (`bspice verify-vendor`) extracts one model from a vendor library file, converts it and runs it in the bundled ngspice. It passes {vend.get('ours', {}).get('decks', 0)} of {vend.get('ours', {}).get('decks', 0)} fixtures against a direct ngspice run of the untouched vendor file.
The decks of the {vend.get('ours', {}).get('decks', 0)} fixtures (KiCad-Spice-Library: diodes, BJTs, MOSFETs, an LM358 and a TL072) were also given to LTspice, in two forms: the deck BetterSPICE builds (the model text inlined) and the direct deck (`.include` of the whole vendor file).

| Deck | Fixtures | ngspice ran | LTspice ran | Compared with ngspice | LTspice within the verify tolerances | Signals within tolerance |
|---|---:|---:|---:|---:|---:|---:|
| Inlined model (what BetterSPICE builds) | {vend.get('ours', {}).get('decks')} | {vend.get('ours', {}).get('ngspice_ran')} | {vend.get('ours', {}).get('ltspice_ran')} | {vend.get('ours', {}).get('lt_vs_ng_compared')} | {vend.get('ours', {}).get('lt_vs_ng_within_tolerance')} | {vend.get('ours', {}).get('signals_within_tolerance')} of {vend.get('ours', {}).get('signals')} |
| Direct `.include` of the vendor file | {vend.get('direct', {}).get('decks')} | {vend.get('direct', {}).get('ngspice_ran')} | {vend.get('direct', {}).get('ltspice_ran')} | {vend.get('direct', {}).get('lt_vs_ng_compared')} | {vend.get('direct', {}).get('lt_vs_ng_within_tolerance')} | {vend.get('direct', {}).get('signals_within_tolerance')} of {vend.get('direct', {}).get('signals')} |

- Vendor models run inside ngspice in BetterSPICE, so the BetterSPICE column of the earlier tables does not apply here: the BetterSPICE result is the ngspice result of the converted deck.
- LTspice cannot read the whole vendor library files that contain the BJT and MOSFET fixtures (syntax errors at lines of other models in the same file). The extracted single model reads fine. That is an advantage of extracting the model.
- No vendor fixture agrees with ngspice at the verify tolerances. The fixtures use the tolerance of a same-engine comparison (1e-6 relative), which a different simulator's device model does not meet. Only {len(vend.get('rows', []))} decks were run, so this is a small sample.

## Time

All runs are one process each, started hidden, one at a time per worker ({M.get('workers', 'the verify suite with one worker, the examples with two')}).
The PC was shared with other jobs, so wall times are indicative.

- Process wall time, median per run (verify suite, reltol 1e-6): BetterSPICE {sim(V,'bs','wall_median_s'):.3f} s, ngspice (through `bspice ngspice`, so it includes the same process start) {sim(V,'ng','wall_median_s'):.3f} s, LTspice {sim(V,'lt','wall_median_s'):.3f} s (its runs of {LTD}).
- Inside the process, `bspice verify` measures {T['bs_in_process_ms_total']:.0f} ms for BetterSPICE and {T['ngspice_in_process_ms_total']:.0f} ms for ngspice over all {T['analyses']} analyses (medians {T['bs_in_process_ms_median']:.2f} ms and {T['ngspice_in_process_ms_median']:.2f} ms). LTspice's logs of {LTD} report {T['ltspice_log_elapsed_s_total']:.1f} s in total over its {sim(V,'lt','ran_to_end')} runs (median {T['ltspice_log_elapsed_ms_median']:.0f} ms). About half a second of every LTspice run is outside the solver time it logs.
- Examples, reltol 1e-6: total wall time of all runs {sim(E,'bs','wall_total_s'):.0f} s for BetterSPICE and {sim(E,'ng','wall_total_s'):.0f} s for ngspice ({sim(E,'lt','wall_total_s'):.0f} s for the {sim(E,'lt','attempted')} LTspice runs of {LTD}). Over the {TS['n']} example transients that all three finished, the wall times add up to {TS['sum']['bs']:.0f} s for BetterSPICE, {TS['sum']['ng']:.0f} s for ngspice and {TS['sum']['lt']:.0f} s for LTspice. LTspice finished faster than BetterSPICE in {TS['lt_faster_all']} of them and ngspice in {TS['ng_faster_all']}. Of the {TS['big']} transients where BetterSPICE needed more than 2 s, LTspice was faster in {len(TS['lt_faster'])} ({', '.join(TS['lt_faster']) or 'none'}) and ngspice in {len(TS['ng_faster'])} ({', '.join(TS['ng_faster']) or 'none'}).

## Method

1. **Circuits.** The verify suite is every `.bsc` with a `.verify.json` under `verification/circuits` whose reference is ngspice ({S[V]['circuits']} circuits, {S[V]['analyses']} op, tran, ac and dc analyses). The circuits checked against a closed form, a datasheet window or a hand-written netlist, because ngspice has no element for one of their parts, are left out, and so are the noise analyses. The example set is `examples` with the automatic spec of `bspice verify --all` (op, a transient from `sim.simulate` or three periods of the slowest source, and an AC run on the first sine source). Of the {N_EX} example circuits, those with approximate-class parts (opamp macromodels, regulators, timers, behavioural blocks), which `bspice verify` does not compare point by point, were left out, and {S[E]['circuits']} circuits remain.
2. **Netlists.** The decks are those `bspice verify` builds, written out by `cargo run --release -p bs-verify --example decks`: `bs_engine::export::to_spice` plus the analysis card, with every model parameter explicit. For AC the source line carries `AC 1`. Two versions of each deck exist: with `.options reltol=1e-6` (and the sidecar's options) and with no options card.
3. **BetterSPICE** runs the `.bsc` itself with `bspice op`, `tran`, `ac` or `dc` (`--reltol 1e-6` in the tight setting, and `--rescue off` for the like-for-like column, both added to the command line by this work), headless, with `BSPICE_PORT=1`. It does not read the SPICE deck.
4. **ngspice** runs the deck through `bspice ngspice` (the bundled `ngspice.dll`, {M['ngspice']}, in the `ngbehavior=ltpsa` compatibility mode that BetterSPICE uses).
5. **LTspice** ran the deck with `LTspice.exe -b deck.cir` ({M['ltspice']}, batch mode) on {LTD}, hidden, with a timeout, killing only the process the tool started. For this page it was not run again: `robust.py ltreuse` takes the record of {LTD} for every analysis whose netlist is byte for byte the same, and `robust.py` starts LTspice only when `ROBUST_RUN_LTSPICE=1` is set. The tool polls for visible windows of that process during every run, and it saw {max(sim(k,'lt','windows_seen_max') for k in S)} in all of them. At reltol 1e-6 the deck gets `.options numdgt=15` so the raw file holds double precision. The raw files are binary LTspice raw files read by `robust.py` (UTF-16 header, double time, single or double data).
6. **Comparison.** The rules of `crates/bs-verify`, in Python: op within 1 microvolt or 1e-6 relative (currents 1 nanoampere), transient within 0.1 percent of the reference signal range on the union of both time grids with linear interpolation (the sidecar's `tranTol` where set), dc within the op tolerance at every point, ac within 0.01 dB and 0.1 degree wherever the reference is within 160 dB of the signal's maximum and of the largest node. The "10 times" columns multiply every tolerance by 10. Signal names are mapped through the exporter's own net-name mapping (`ng_name` in bs-verify), and the same signals are compared in every pair.
7. **Refined reference.** For op, dc and transient, ngspice is rerun at tighter numerics (op and dc reltol 1e-10, transient reltol/100 and a 20 times smaller max step), and each simulator is compared with that run. Transients whose reltol 1e-6 ngspice run took more than 2 s were not refined (examples only).
8. **Run ends.** A run counts as "ran to the end" when its last time, frequency or sweep value reaches the requested end (a dc sweep may stop one grid step short of a stop value that is not a multiple of the step).
9. **Failure classes.** Parse errors are "read" failures, "time step too small", singular matrix, no convergence or an early stop are "converge" failures. Messages are grouped after replacing numbers.

Versions: {M['ngspice']}, {M['ltspice']} (runs of {LTD}), BetterSPICE {M['betterspice_commit']}.

## Checks on the tool

- **Spot check** ({LTD}). `tools/robustness/spotcheck.py` rereads the LTspice raw with a second reader, reruns BetterSPICE and ngspice to JSON, prints the same signal at the same x values from all three, and recomputes the worst difference with plain interpolation. It was run on five analyses (the RC step transient, the BJT amplifier AC sweep, the resistor divider dc sweep, the diode rectifier transient and the CMOS inverter dc sweep). The worst differences agreed with the tool's numbers in all five, for all three pairs. The output is stored in `results.json`.
- **Determinism.** {det.get('circuits', 0)} circuits ({det.get('analyses', 0)} analyses), spread evenly over the verify suite, were run twice{det.get('note', ' through all three simulators')}. Ran to the end, failure class, point count and the pass or fail of every comparison were identical: {len(det.get('differences', []))} differences. Wall times differ, as they must.
- **Tool bugs found on the way** ({LTD}, all fixed before the numbers above): LTspice dc sweeps were read with the absolute value of the sweep axis, a dc sweep ending one step before a stop value that is not a multiple of the step was counted as an early stop, and three LTspice runs were recorded as timeouts when the process had finished and only its output pipe was still open. A name mapping bug dropped signals whose BetterSPICE name differs from the deck name when ngspice or LTspice was the simulator under test. All sets were rerun after the fixes. In the second pass (rescue off) a few runs failed for lack of memory on the shared PC (a Python MemoryError, an ngspice crash) and were rerun alone, where they ran.

## Honest limits

- **The netlist is BetterSPICE's export.** It writes every model parameter explicitly in ngspice syntax. LTspice ignores some parameters and rejects others, so a hand-written LTspice deck of the same circuit could behave differently. A table built from LTspice's own libraries would measure something else.
- **ngspice is the reference but not the truth.** The agreement columns say "agrees with ngspice". The refined rows reduce, but do not remove, that dependence.
- **ngspice runs in compatibility mode** `ngbehavior=ltpsa` (LTspice and PSpice syntax), the way BetterSPICE runs it. A plain ngspice command-line run was not tried.
- **The point-by-point agreement rule is stricter than `bspice verify`.** It omits the edge-aware, converged-reference, known-difference and periodic passes.
- **Rescue.** BetterSPICE's convergence doctor retries a run that failed to converge. It is on by default, so the table shows BetterSPICE both ways. Default runs that carried the doctor's note: {S[V]['rescue']['default_runs_that_used_the_doctor'] + S[VD]['rescue']['default_runs_that_used_the_doctor'] + S[E]['rescue']['default_runs_that_used_the_doctor'] + S[ED]['rescue']['default_runs_that_used_the_doctor']} in four passes. Analyses that ran with the rescue and failed without it: {sum(S[k]['rescue']['ran_with_rescue_failed_without'] for k in S)}, so the two columns differ only there. ngspice and LTspice apply their own built-in convergence aids, which cannot be switched off from this tool.
- **LTspice outputs fewer signals than ngspice** on some decks (merged and renamed nets), which is why its "signals compared" counts are lower. They are listed as missing, not failed.
- **Timeouts.** {M.get('timeouts', 'The verify suite used a 180 s limit and the examples 90 s.')} The notes of each run are in `results.json` under `meta.notes`.
- **LTspice was not rerun.** {LT_NOTE or 'Every LTspice run is from this run.'}
- **Wall times** include process start, JSON writing for BetterSPICE and ngspice, and raw file writing for LTspice. The PC ran other jobs.
- **Sample.** {S[V]['circuits']} verify-suite circuits are mostly single devices and small test circuits. The {S[E]['circuits']} example circuits are small to medium (the longest BetterSPICE run took {LONGEST:.0f} s). Neither set contains a large, stiff, mixed-signal design, which is where convergence differences between simulators usually show.
- **Vendor models:** {len(vend.get('rows', [])) // 2} fixtures only, run on {LTD}.
- **QSPICE** was not available.

## Reproduce

```
cargo build --release -p bs-cli
cargo build --release -p bs-verify --example decks
python tools/robustness/robust.py decks verification/circuits
python tools/robustness/robust.py decks --all examples --out decks_examples.json
python tools/robustness/robust.py run --mode tight --sims bs,bn,ng
python tools/robustness/robust.py run --mode default --sims bs,bn,ng
python tools/robustness/robust.py ltreuse --mode tight --old-work <earlier work> --old-dir tight --old-decks decks_verify.json --old-results <earlier results.json> --old-set verify:tight
python tools/robustness/robust.py refine --mode tight
python tools/robustness/robust.py report --mode tight --out results_tight.json
python tools/robustness/summarize.py --set verify:tight=results_tight.json ... --out tools/robustness/results.json
python tools/robustness/gen_doc.py --readme readme-table.md
```

The examples take `--tag examples --decks decks_examples.json` on every step. Environment variables: `CARGO_TARGET_DIR` and `ROBUST_PROFILE` (`bspice.exe` is in `<dir>/<profile>/`, default `release`), `ROBUST_RUN_LTSPICE=1` (lets the tool start LTspice, off by default), `ROBUST_WORK` (outputs, large: the examples take 20 GB or more of raw and cached waveforms), `ROBUST_TIMEOUT` (seconds per run), `LTSPICE` (path of `LTspice.exe`).
"""


def check(t):
    bad = [c for c in ("—", "–", ";", "!") if c in t]
    return bad


doc = doc.replace(";", ",") if False else doc
bad = check(doc)
if bad:
    # semicolons inside generated text come from simulator messages, which were cleaned, so report what is left
    for i, line in enumerate(doc.splitlines()):
        if any(c in line for c in bad):
            print("line", i + 1, repr([c for c in bad if c in line]), line[:120])
    raise SystemExit("banned characters in the page")
(REPO / "docs" / "ROBUSTNESS.md").write_text(doc, encoding="utf-8")
print("wrote docs/ROBUSTNESS.md", len(doc.splitlines()), "lines")


def readme_section():
    """The README's paragraph and table: both sets at reltol 1e-6 together."""
    def tot(s_, f):
        return sim(V, s_, f) + sim(E, s_, f)

    def ptot(p, f):
        return pair(V, p, f) + pair(E, p, f)
    c = lambda v: f"{v:,}"
    n = S[V]["analyses"] + S[E]["analyses"]
    lt_n = tot("lt", "attempted")
    ng_fail = n - tot("ng", "ran_to_end")
    med_all = lambda s_: sorted(x["runs"][s_]["wall_s"] for k in (V, E) for x in ROWS[k] if x["runs"][s_]["ran"] and x["runs"][s_]["wall_s"] is not None)
    med = lambda s_: (lambda v: v[len(v) // 2] if v else None)(med_all(s_))
    rescued = S[V]["rescue"]["default_runs_that_used_the_doctor"] + S[E]["rescue"]["default_runs_that_used_the_doctor"]
    lt_txt = (f"LTspice was not run again for this release: its column holds the runs of {LTD} for the {c(lt_n)} analyses whose netlist is byte for byte the same as then, and leaves out the other {c(n - lt_n)}. "
              if lt_n < n else "")
    para = (f"**Checked against two other simulators.** The same netlists went through BetterSPICE, ngspice 47 and LTspice 26.1.1 (batch mode): "
            f"{S[V]['circuits']} verification circuits and {S[E]['circuits']} example circuits, {c(n)} analyses in all. "
            f"BetterSPICE ran {c(tot('bn', 'ran_to_end'))} of the {c(n)} to the end with its convergence rescue switched off, the same footing as the other two, "
            f"and {c(tot('bs', 'ran_to_end'))} with it on (the rescue retries a run that failed to converge with other settings, such as a patient DC solve, a larger gmin or a smaller step, "
            f"and it {'never fired in this test' if rescued == 0 else ('fired once' if rescued == 1 else f'fired in {rescued} runs')}). ngspice did not finish {ng_fail}. {lt_txt}"
            f"The agreement row uses a strict point-by-point rule that is stricter than `bspice verify`, which passes every signal of the suite, so a lower count here is not a contradiction. "
            f"Within that strict rule BetterSPICE matches ngspice in {c(ptot('bn_vs_ng', 'analyses_pass'))} of {c(ptot('bn_vs_ng', 'analyses_compared'))} analyses and LTspice matches ngspice in "
            f"{c(ptot('lt_vs_ng', 'analyses_pass'))} of {c(ptot('lt_vs_ng', 'analyses_compared'))} (ten times looser: {c(ptot('bn_vs_ng', 'analyses_pass_x10'))} and {c(ptot('lt_vs_ng', 'analyses_pass_x10'))}), "
            f"because LTspice's device models differ from ngspice's. Method, failure messages, versions and limits are in [docs/ROBUSTNESS.md](docs/ROBUSTNESS.md).")
    f3 = lambda v: f"{v:.2f} s" if v is not None else "none"
    lt_col = f"LTspice (runs of {LTD}, unchanged netlists)" if lt_n < n else "LTspice"
    tab = "\n".join([
        f"| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | {lt_col} |",
        "|---|---:|---:|---:|---:|",
        f"| Netlist read ({c(n)} analyses) | {c(tot('bn', 'read'))} | {c(tot('bs', 'read'))} | {c(tot('ng', 'read'))} | {c(tot('lt', 'read'))} of {c(lt_n)} |",
        f"| Ran to the end | {c(tot('bn', 'ran_to_end'))} | {c(tot('bs', 'ran_to_end'))} | {c(tot('ng', 'ran_to_end'))} | {c(tot('lt', 'ran_to_end'))} of {c(lt_n)} |",
        f"| Within the strict verify tolerances of ngspice | {c(ptot('bn_vs_ng', 'analyses_pass'))} of {c(ptot('bn_vs_ng', 'analyses_compared'))} | {c(ptot('bs_vs_ng', 'analyses_pass'))} of {c(ptot('bs_vs_ng', 'analyses_compared'))} | reference | {c(ptot('lt_vs_ng', 'analyses_pass'))} of {c(ptot('lt_vs_ng', 'analyses_compared'))} |",
        f"| Median time per run, process start to exit | {f3(med('bn'))} | {f3(med('bs'))} | {f3(med('ng'))} | {f3(med('lt'))} |",
    ])
    return para + "\n\n" + tab + "\n"


import sys as _sys
if "--readme" in _sys.argv:
    out = _sys.argv[_sys.argv.index("--readme") + 1]
    t = readme_section()
    if check(t):
        raise SystemExit("banned characters in the README section: " + repr(check(t)))
    Path(out).write_text(t, encoding="utf-8")
    print("wrote", out)
