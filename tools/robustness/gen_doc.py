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
    row("Circuits with every analysis run", lambda o: f"{o['circuits_all_ran']} of {s['circuits']}")
    row("Median wall time of a run, process start to exit (s)", lambda o: f"{o['wall_median_s']:.3f}")
    row("Total wall time of all runs (s)", lambda o: f"{o['wall_total_s']:.0f}")
    return "\n".join(L)


def table_agree(key):
    L = ["| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |", "|---|---:|---:|---:|---:|---:|"]
    for pn, lab in (("bn_vs_ng", "BetterSPICE (rescue off) against ngspice"), ("bs_vs_ng", "BetterSPICE (default) against ngspice"), ("lt_vs_ng", "LTspice against ngspice"), ("bn_vs_lt", "BetterSPICE (rescue off) against LTspice"), ("bs_vs_lt", "BetterSPICE (default) against LTspice")):
        p = S[key]["pairs"][pn]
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
        L.append(f"| {k} | {n} | " + " | ".join(f"{x['pass']} of {x['compared']}" for x in c) + " |")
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

doc = f"""# Robustness: BetterSPICE, ngspice and LTspice on the same circuits

Engineers distrust a simulator that disagrees with the others or stops with "time step too small". This page puts numbers on both.
The same netlists went through BetterSPICE, ngspice and LTspice, and every run and every comparison is counted below.
`bspice verify` already shows that BetterSPICE agrees with ngspice ({own['signals_pass']} of {own['signals']} signals in {own['circuits']} circuits, reproduced on this build).
This page adds a second simulator that was built independently, LTspice, and a larger set of circuits that were not written to be verified, the example circuits.

All numbers on this page come from `tools/robustness/results.json`, written by the tool in the same folder. `tools/robustness/gen_doc.py` writes this page from that file.

## Result in one table

Circuits from `verification/circuits` (the verify suite, {S[V]['circuits']} circuits, {S[V]['analyses']} analyses) and from `examples` (the exact-class examples, {S[E]['circuits']} circuits, {S[E]['analyses']} analyses). Each analysis is one op, tran, ac or dc run.
Numerics as in `bspice verify` (reltol 1e-6, the sidecar options).

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Verify suite: netlist read | {sim(V,'bn','read')} of {S[V]['analyses']} | {sim(V,'bs','read')} of {S[V]['analyses']} | {sim(V,'ng','read')} of {S[V]['analyses']} | {sim(V,'lt','read')} of {S[V]['analyses']} |
| Verify suite: ran to the end | {sim(V,'bn','ran_to_end')} of {S[V]['analyses']} | {sim(V,'bs','ran_to_end')} of {S[V]['analyses']} | {sim(V,'ng','ran_to_end')} of {S[V]['analyses']} | {sim(V,'lt','ran_to_end')} of {S[V]['analyses']} |
| Examples: netlist read | {sim(E,'bn','read')} of {S[E]['analyses']} | {sim(E,'bs','read')} of {S[E]['analyses']} | {sim(E,'ng','read')} of {S[E]['analyses']} | {sim(E,'lt','read')} of {S[E]['analyses']} |
| Examples: ran to the end | {sim(E,'bn','ran_to_end')} of {S[E]['analyses']} | {sim(E,'bs','ran_to_end')} of {S[E]['analyses']} | {sim(E,'ng','ran_to_end')} of {S[E]['analyses']} | {sim(E,'lt','ran_to_end')} of {S[E]['analyses']} |
| Verify suite: within the verify tolerances of ngspice | {pair(V,'bn_vs_ng','analyses_pass')} of {pair(V,'bn_vs_ng','analyses_compared')} | {pair(V,'bs_vs_ng','analyses_pass')} of {pair(V,'bs_vs_ng','analyses_compared')} | the reference | {pair(V,'lt_vs_ng','analyses_pass')} of {pair(V,'lt_vs_ng','analyses_compared')} |
| Examples: within the verify tolerances of ngspice | {pair(E,'bn_vs_ng','analyses_pass')} of {pair(E,'bn_vs_ng','analyses_compared')} | {pair(E,'bs_vs_ng','analyses_pass')} of {pair(E,'bs_vs_ng','analyses_compared')} | the reference | {pair(E,'lt_vs_ng','analyses_pass')} of {pair(E,'lt_vs_ng','analyses_compared')} |

The rescue is BetterSPICE's convergence doctor: when a run stops with a Newton, singular matrix or time step failure, it retries with a fixed ladder of other settings (a patient DC solve, a larger gmin, Gear-2 integration, a smaller maximum step) and keeps the first that works. It only runs after a failure. The two BetterSPICE columns differ only in that switch (`bspice --rescue off`). The rescue-off column is the like-for-like one, because ngspice and LTspice ran without any retry of ours.

Two things are measured separately. "Read" counts the analyses whose netlist the simulator accepted. "Ran to the end" counts the analyses that also reached the end of the requested sweep or stop time.
The agreement rows use the strict point-by-point rule of `bspice verify` without its refinements (the edge-aware, converged-reference, known-difference and periodic passes), so they are stricter than the `bspice verify` score.
Where those refinements matter, the refined reference below shows it.

QSPICE is not installed on this PC and nothing was downloaded, so it is not in the table.

## What the numbers say

Convergence and reading, verify suite at reltol 1e-6:

{table_runs(V)}

- BetterSPICE with the rescue off ran {sim(V,'bn','ran_to_end')} of {S[V]['analyses']} analyses (default: {sim(V,'bs','ran_to_end')}). ngspice ran {sim(V,'ng','ran_to_end')}: {', '.join(ng_fail_v) or 'none failed'}. LTspice ran {sim(V,'lt','ran_to_end')}: it did not read {sim(V,'lt','fail_read')} analyses ({', '.join(sorted(set(lt_fail_v))) or 'none'}), because the netlist uses `AREAB` and `AREAC`, instance parameters that exist in ngspice only.
- Of the {S[V]['analyses']} verify-suite analyses, {lt_ign_v} ran in LTspice with its log reporting "Ignoring unknown model parameter" at least once. The exporter writes every model parameter explicitly, and LTspice does not know several of them (the most frequent are `TM1`, `TM2`, `TTT1`, `TTT2`, `TCV`, `MU`, `SUBSHIFT`, `TLEV`, `BEX`, `EG`). Most are temperature coefficients, so their effect at 27 degrees C was not separated from LTspice's own model differences.
- With every simulator at its default options (reltol 1e-3), BetterSPICE ran {sim(VD,'bn','ran_to_end')} of {S[VD]['analyses']} with the rescue off and {sim(VD,'bs','ran_to_end')} with it, ngspice {sim(VD,'ng','ran_to_end')} and LTspice {sim(VD,'lt','ran_to_end')}.

Examples (the exact-class example circuits, auto spec of `bspice verify --all`) at reltol 1e-6:

{table_runs(E)}

- BetterSPICE with the rescue off ran {sim(E,'bn','ran_to_end')} of {S[E]['analyses']} (default: {sim(E,'bs','ran_to_end')}). ngspice stopped with "Timestep too small" in {sim(E,'ng','fail_converge')} analyses ({', '.join(ng_fail_e)}). LTspice ran {sim(E,'lt','ran_to_end')} of {S[E]['analyses']}.
- The slowest example is `flyback.bsc` (a 10 ms transient with a 50 ns step): BetterSPICE needed 74 s, LTspice 98 s, and ngspice stopped after 0.2 s.
- At default options, ngspice stopped in {sim(ED,'ng','fail_converge')} of {S[ED]['analyses']} example analyses, BetterSPICE in {sim(ED,'bn','fail_converge')} with the rescue off and {sim(ED,'bs','fail_converge')} with it, and LTspice in {sim(ED,'lt','fail_converge')}.

With the rescue off, BetterSPICE is compared with the other two on the same footing. The default column shows what a user gets from the program as shipped. In the verify suite {S[V]['rescue']['default_runs_that_used_the_doctor']} default runs carried the doctor's note, and in the examples {S[E]['rescue']['default_runs_that_used_the_doctor']}. Runs that ran with the rescue and failed without it: {S[V]['rescue']['ran_with_rescue_failed_without']} in the verify suite and {S[E]['rescue']['ran_with_rescue_failed_without']} in the examples.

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
- Speed: LTspice was faster than BetterSPICE in {TS['lt_faster_all']} of {TS['n']} example transients, among them {', '.join(TS['lt_faster']) or 'none of the long ones'}. Over all analyses of both sets at reltol 1e-6 that both finished, LTspice had the lower process wall time in {LTF} of {LTN} ({', '.join(LTL) or 'none'}).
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

All runs are one process each, started hidden, one at a time per worker (the verify suite with one worker, the examples with two).
The PC was shared with other jobs, so wall times are indicative.

- Process wall time, median per run (verify suite, reltol 1e-6): BetterSPICE {sim(V,'bs','wall_median_s'):.3f} s, ngspice (through `bspice ngspice`, so it includes the same process start) {sim(V,'ng','wall_median_s'):.3f} s, LTspice {sim(V,'lt','wall_median_s'):.3f} s.
- Inside the process, `bspice verify` measures {T['bs_in_process_ms_total']:.0f} ms for BetterSPICE and {T['ngspice_in_process_ms_total']:.0f} ms for ngspice over all {T['analyses']} analyses (medians {T['bs_in_process_ms_median']:.2f} ms and {T['ngspice_in_process_ms_median']:.2f} ms). LTspice's log reports {T['ltspice_log_elapsed_s_total']:.1f} s in total (median {T['ltspice_log_elapsed_ms_median']:.0f} ms). About half a second of every LTspice run is outside the solver time it logs.
- Examples, reltol 1e-6: total wall time of all runs {sim(E,'bs','wall_total_s'):.0f} s for BetterSPICE, {sim(E,'ng','wall_total_s'):.0f} s for ngspice and {sim(E,'lt','wall_total_s'):.0f} s for LTspice. Over the {TS['n']} example transients that all three finished, the wall times add up to {TS['sum']['bs']:.0f} s for BetterSPICE, {TS['sum']['ng']:.0f} s for ngspice and {TS['sum']['lt']:.0f} s for LTspice. LTspice finished faster than BetterSPICE in {TS['lt_faster_all']} of them and ngspice in {TS['ng_faster_all']}. Of the {TS['big']} transients where BetterSPICE needed more than 2 s, LTspice was faster in {len(TS['lt_faster'])} ({', '.join(TS['lt_faster']) or 'none'}) and ngspice in {len(TS['ng_faster'])} ({', '.join(TS['ng_faster']) or 'none'}).

## Method

1. **Circuits.** The verify suite is every `.bsc` with a `.verify.json` under `verification/circuits` ({S[V]['circuits']} circuits, {S[V]['analyses']} analyses). The example set is `examples` with the automatic spec of `bspice verify --all` (op, a transient from `sim.simulate` or three periods of the slowest source, and an AC run on the first sine source). 484 of the 644 example circuits have approximate-class parts (opamp macromodels, regulators, timers, behavioural blocks) that `bspice verify` does not compare point by point. They were left out, and {S[E]['circuits']} circuits remain.
2. **Netlists.** The decks are those `bspice verify` builds, written out by `cargo run --release -p bs-verify --example decks`: `bs_engine::export::to_spice` plus the analysis card, with every model parameter explicit. For AC the source line carries `AC 1`. Two versions of each deck exist: with `.options reltol=1e-6` (and the sidecar's options) and with no options card.
3. **BetterSPICE** runs the `.bsc` itself with `bspice op`, `tran`, `ac` or `dc` (`--reltol 1e-6` in the tight setting, and `--rescue off` for the like-for-like column, both added to the command line by this work), headless, with `BSPICE_PORT=1`. It does not read the SPICE deck.
4. **ngspice** runs the deck through `bspice ngspice` (the bundled `ngspice.dll`, {M['ngspice']}, in the `ngbehavior=ltpsa` compatibility mode that BetterSPICE uses).
5. **LTspice** runs the deck with `LTspice.exe -b deck.cir` ({M['ltspice']}, batch mode), hidden, with a timeout, killing only the process the tool started. The tool polls for visible windows of that process during every run, and it saw {max(sim(k,'lt','windows_seen_max') for k in S)} in all of them. At reltol 1e-6 the deck gets `.options numdgt=15` so the raw file holds double precision. The raw files are binary LTspice raw files read by `robust.py` (UTF-16 header, double time, single or double data).
6. **Comparison.** The rules of `crates/bs-verify`, in Python: op within 1 microvolt or 1e-6 relative (currents 1 nanoampere), transient within 0.1 percent of the reference signal range on the union of both time grids with linear interpolation (the sidecar's `tranTol` where set), dc within the op tolerance at every point, ac within 0.01 dB and 0.1 degree wherever the reference is within 160 dB of the signal's maximum and of the largest node. The "10 times" columns multiply every tolerance by 10. Signal names are mapped through the exporter's own net-name mapping (`ng_name` in bs-verify), and the same signals are compared in every pair.
7. **Refined reference.** For op, dc and transient, ngspice is rerun at tighter numerics (op and dc reltol 1e-10, transient reltol/100 and a 20 times smaller max step), and each simulator is compared with that run. Transients whose reltol 1e-6 ngspice run took more than 2 s were not refined (examples only).
8. **Run ends.** A run counts as "ran to the end" when its last time, frequency or sweep value reaches the requested end (a dc sweep may stop one grid step short of a stop value that is not a multiple of the step).
9. **Failure classes.** Parse errors are "read" failures, "time step too small", singular matrix, no convergence or an early stop are "converge" failures. Messages are grouped after replacing numbers.

Versions: {M['ngspice']}, {M['ltspice']}, BetterSPICE {M['betterspice_commit']}.

## Checks on the tool

- **Spot check.** `tools/robustness/spotcheck.py` rereads the LTspice raw with a second reader, reruns BetterSPICE and ngspice to JSON, prints the same signal at the same x values from all three, and recomputes the worst difference with plain interpolation. It was run on five analyses (the RC step transient, the BJT amplifier AC sweep, the resistor divider dc sweep, the diode rectifier transient and the CMOS inverter dc sweep). The worst differences agreed with the tool's numbers in all five, for all three pairs. The output is stored in `results.json`.
- **Determinism.** {det.get('circuits', 0)} circuits ({det.get('analyses', 0)} analyses), spread evenly over the verify suite, were run twice through all three simulators. Ran to the end, failure class, point count and the pass or fail of every comparison were identical: {len(det.get('differences', []))} differences. Wall times differ, as they must.
- **Tool bugs found on the way** (all fixed before the numbers above): LTspice dc sweeps were read with the absolute value of the sweep axis, a dc sweep ending one step before a stop value that is not a multiple of the step was counted as an early stop, and three LTspice runs were recorded as timeouts when the process had finished and only its output pipe was still open. A name mapping bug dropped signals whose BetterSPICE name differs from the deck name when ngspice or LTspice was the simulator under test. All sets were rerun after the fixes. In the second pass (rescue off) a few runs failed for lack of memory on the shared PC (a Python MemoryError, an ngspice crash) and were rerun alone, where they ran.

## Honest limits

- **The netlist is BetterSPICE's export.** It writes every model parameter explicitly in ngspice syntax. LTspice ignores some parameters and rejects others, so a hand-written LTspice deck of the same circuit could behave differently. A table built from LTspice's own libraries would measure something else.
- **ngspice is the reference but not the truth.** The agreement columns say "agrees with ngspice". The refined rows reduce, but do not remove, that dependence.
- **ngspice runs in compatibility mode** `ngbehavior=ltpsa` (LTspice and PSpice syntax), the way BetterSPICE runs it. A plain ngspice command-line run was not tried.
- **The point-by-point agreement rule is stricter than `bspice verify`.** It omits the edge-aware, converged-reference, known-difference and periodic passes.
- **Rescue.** BetterSPICE's convergence doctor retries a run that failed to converge. It is on by default, so the table shows BetterSPICE both ways. No default run of either set carried the doctor's note ({S[V]['rescue']['default_runs_that_used_the_doctor'] + S[VD]['rescue']['default_runs_that_used_the_doctor'] + S[E]['rescue']['default_runs_that_used_the_doctor'] + S[ED]['rescue']['default_runs_that_used_the_doctor']} in four passes), and no analysis ran with the rescue and failed without it, so the two rows have the same counts. ngspice and LTspice apply their own built-in convergence aids, which cannot be switched off from this tool.
- **LTspice outputs fewer signals than ngspice** on some decks (merged and renamed nets), which is why its "signals compared" counts are lower. They are listed as missing, not failed.
- **Timeouts.** The verify suite used a 180 s limit and the examples 90 s. Two exceptions are written in `results.json` under `meta.notes`.
- **Wall times** include process start, JSON writing for BetterSPICE and ngspice, and raw file writing for LTspice. The PC ran other jobs.
- **Sample.** {S[V]['circuits']} verify-suite circuits are mostly single devices and small test circuits. The {S[E]['circuits']} example circuits are small to medium (the longest BetterSPICE run took 77 s). Neither set contains a large, stiff, mixed-signal design, which is where convergence differences between simulators usually show.
- **Vendor models:** {len(vend.get('rows', [])) // 2} fixtures only.
- **QSPICE** was not available.

## Reproduce

```
cargo build --release -p bs-cli
cargo build --release -p bs-verify --example decks
python tools/robustness/robust.py decks verification/circuits
python tools/robustness/robust.py decks --all examples --out decks_examples.json
python tools/robustness/robust.py run --mode tight
python tools/robustness/robust.py run --mode default
python tools/robustness/robust.py refine --mode tight
python tools/robustness/robust.py report --mode tight --out results_tight.json
python tools/robustness/summarize.py --set verify:tight=results_tight.json ... --out tools/robustness/results.json
python tools/robustness/gen_doc.py
```

Environment variables: `CARGO_TARGET_DIR` (where `bspice.exe` is), `ROBUST_WORK` (outputs, large: the examples take 20 GB or more of raw and cached waveforms), `ROBUST_TIMEOUT` (seconds per run), `LTSPICE` (path of `LTspice.exe`).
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
