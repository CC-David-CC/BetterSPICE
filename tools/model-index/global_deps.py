"""Generate the dependency resolver's global index (crates/bs-models/data/global-deps.tsv).

Vendor files sometimes use a part they do not ship: TI regulator benches instantiate `MBR340`, LTspice-forum files
use `level.2` from an old LTspice library, Philips digital transistors use `TC223Y`. When the resolver's own steps
(includes, the file's folder and parents, the collection, its standard libraries, data/generic.lib) find nothing,
it looks the name up here. Each name maps to the catalog entry of that part number that runs in ngspice
(model-status `works` / `converted`, not encrypted, no check issue), best-ranked source first (vendor downloads,
then LTspice / KiCad / Micro-Cap, then community mirrors, then GitHub copies), so the provenance of every borrowed
definition is a catalog file.

Only part-number-like names qualify: placeholders that vendors reuse with different parameters in every part
(`DX`, `D1`, `DMOD`, `DR`, `QN`, `NMOS`, ...; the same list as `resolve::placeholder`) never do, and neither do names
without a digit (`opamp`, `not`, `gain`).

Usage (after `bspice models check --out tools/model-index/check-report.json` and validation):
    python -I tools/model-index/global_deps.py [--catalog ui/public/catalog] [--check tools/model-index/check-report.json]
"""
import argparse
import glob
import json
import os
import re
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(REPO, "crates", "bs-models", "data", "global-deps.tsv")

WORDS = {
    "diode", "dmod", "dmodel", "dmodl", "dsub", "dbody", "dzen", "dzener", "zener", "qmod", "qmodel", "qn", "qp", "npn", "pnp", "nmos", "pmos", "mmod", "mosmod", "nmod", "pmod",
    "jmod", "njf", "pjf", "nfet", "pfet", "nch", "pch", "mn", "mp", "mosn", "mosp", "dlim", "dclamp", "dideal", "ideal", "dbreak", "dbrk", "dvdc", "dsw", "dx", "dy", "dz", "dl",
    "dr", "df", "dd", "ds", "dc", "dg", "dbd", "dgd", "dgs", "dds", "dbk", "dpl", "desd", "dmos", "nbjt", "pbjt", "bjt", "tran", "nmosfet", "pmosfet", "dclmp", "dlimit",
}


def placeholder(name):
    """Same rule as bs_models::resolve::placeholder."""
    core = name.lower().rstrip("0123456789_")
    return len(core) <= 2 or core in WORDS


def part_like(name):
    return not placeholder(name) and re.search(r"[a-z]", name, re.I) and re.search(r"\d", name) and len(name) >= 4 and re.fullmatch(r"[\w.+\-/#]+", name) \
        and not BLOCK.search(name)


# building blocks of vendor macromodels (TI `AND2_BASIC_GEN`, `OPA683_F5`, package pin models `TSSOP48_02`, logic
# input stages `74HC_IN_1`): every vendor file has its own, so they are never borrowed from another file
BLOCK = re.compile(r"_basic|_gen\b|_in_\d|^(tssop|bga|ssop|soic|qfn|pdip|sot)\d|_f\d+$|^(n?and|n?or|x?or|inv|buf|sum|mul|mux|delay|switch|d_d)\d*(_|$)|^d_d\d", re.I)
# reviewed out: internal models of one vendor library that the generator matched by name (TI ABT corner libraries'
# MHS4XNEN/MHS4XPEN differ per corner, Motorola ECL AN1598D transistor internals, Burr-Brown A3_105E blocks)
EXCLUDE = {"mhs4xnen", "mhs4xpen", "t04i3", "grs009", "dsubs009", "dsubs106", "nnmod1", "db3002an", "a3_105e"}
# reviewed in: LTspice's old UniversalOpamp2 library (`level.1` ... `level.3b`, renamed `level1` ... in current
# LTspice releases); forum and LTspice-library files instantiate the old names
MANUAL = [(n, "s", "raw", "bordodynov/lib/lib/sub/UniversalOpamps2.sub", "") for n in ("level.1", "level.2", "level.3a", "level.3b")]
# reviewed in: TI PSpice helper blocks that many TI switcher / regulator downloads instantiate without shipping (the
# TI export leaves them out of some files and keeps them in others). Only borrowed by TI files (7th column `ti`:
# resolve.rs), and only with the pin order every TI download shares (`delay in out params: t=`, `osc fault ramp clk
# params: freq= tclk=`, `op_amp p m out`, `one_shot in out params: t=`, `srlatchrhp_basic_gen s r q qb`,
# `rising_oneshot in out`, `drivefet3 in fault rtn sw vin`, `d_d1 1 2`, the PLD gates `and2 i0 i1 o [dpwr dgnd]`).
# The files named are the ones the largest family of cleartext downloads copies.
_TI40042 = "ti-pspice/SLIM046/TPS40042_PSPICE_TRANS_28MAY2009/tps40042.lib"
_TI62122 = "ti-pspice/SLIM217/TPS62122_PSPICE_TRANS/TPS62122_TRANS.lib"
_TI3050 = "ti-pspice/SLVMDL0/r1p07/tpsi3050.lib"
MANUAL += [(n, "s", "raw", _TI40042, "ti") for n in ("delay", "osc", "op_amp", "one_shot")]
MANUAL += [(n, "s", "raw", _TI62122, "ti") for n in ("srlatchrhp_basic_gen", "srlatchshp_basic_gen")]
MANUAL += [
    ("d_d1", "s", "raw", "ti-pspice/SBVM619/TPS74401_TRANS.lib", "ti"),
    ("rising_oneshot", "s", "raw", "ti-pspice/SBVM654/TPS75100_TRANS.LIB", "ti"),
    ("drivefet3", "s", "raw", "ti-pspice/SLIM091/SLIM091/TPS63011_PSPICE_TRANS/TPS63011_TRANS.lib", "ti"),
    # SWHYSTE: the VH default differs per download (.2 in the TPS6240x family, 2 in TPS51113); the TPS6240x callers rely on .2
    ("swhyste", "s", "raw", "ti-pspice/SLIM132/TPS62410_PSPICE_TRANS/tps62410_trans.lib", "ti"),
    ("and2", "s", "raw", _TI3050, "ti"),
    ("xor", "s", "raw", _TI3050, "ti"),
    # round 6 (agent AA): the helpers the remaining TI downloads leave out; the pin order is the one of the 1,400+ clear-text
    # copies (`comp_basic_gen inp inm y params: vdd= vss= vthresh=`, `and2_basic_gen a b y params: ...`, `and3 a b c out`,
    # `i_vss vss gnd`, `delay_sw_s1d1 in vdd gnd out`)
    ("comp_basic_gen", "s", "raw", "ti-pspice/SNOM459/LM3017.lib", "ti"),
    ("and2_basic_gen", "s", "raw", "ti-pspice/SNOM459/LM3017.lib", "ti"),
    ("and3", "s", "raw", "ti-pspice/SLUM395/TPS51216.lib", "ti"),
    ("i_vss", "s", "raw", "ti-pspice/SCDM297/TMUX7308F.lib", "ti"),
    ("delay_sw_s1d1", "s", "raw", "ti-pspice/SCDM273/TMUX7211/TMUX7211.lib", "ti"),
    ("i_vdd", "s", "raw", "ti-pspice/SCDM273/TMUX7211/TMUX7211.lib", "ti"),
    # agent X: TPS748A calls `comphys_basic_gen inp inm hys out params: vdd= vss= vthresh=` (800+ clear-text copies share it);
    # TPS51285A's `DFF` is the PSpice digital primitive (four signals + dpwr / dgnd), unlike the four-pin TI DFFs, so it gets no row
    ("comphys_basic_gen", "s", "raw", "ti-pspice/SBVM270/SBVM919/SBVM919/TPS3703D4120-Q1_trans.lib", "ti"),
]
# a borrowed definition must be a catalogued device of one of these kinds (a discrete part or an IC macromodel)
DEVICE_KINDS = {"diode", "zener", "schottky", "led", "npn", "pnp", "nmos", "pmos", "jfet", "opamp", "comparator", "regulator", "reference", "timer"}


COMMUNITY = {"community-reg", "ltspice-yahoo-group", "bordodynov", "kraus-spice-model-cd", "funet-spice", "cordell-audio", "duncanamps-tubes", "koren-tubes"}


def priority(e):
    top = e["file"].split("/")[0].lower() if e["source"] == "raw" else ""
    if e["source"] == "ltspice":
        return 0
    if e["source"] == "kicad" or top.startswith("microcap"):
        return 1
    if top.startswith(("gh-", "gl-", "cb-")):
        return 3
    if top in COMMUNITY:
        return 2
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--check", default=os.path.join(HERE, "check-report.json"))
    ap.add_argument("--out", default=OUT)
    a = ap.parse_args()
    with open(a.check, encoding="utf-8") as fh:
        rep = json.load(fh)
    need = Counter()
    for f in rep.get("findings", []):
        if f.get("class") != "closure_incomplete":
            continue
        d = f.get("detail", "").split("undefined: ", 1)[-1]
        for part in re.split(r",\s*(?![^()]*\))", d):
            n = part.split(" (")[0].strip()
            if n and part_like(n):
                need[n.lower()] += 1
    with open(os.path.join(a.catalog, "categories.json"), encoding="utf-8") as fh:
        cats = json.load(fh)
    by_name = {}
    for kind, files in cats["files"].items():
        for fn in files:
            with open(os.path.join(a.catalog, fn), encoding="utf-8") as fh:
                for e in json.load(fh):
                    n = e["mpn"].lower()
                    if n in need and kind in DEVICE_KINDS and e.get("st") in ("w", "c") and not e.get("encrypted") and not e.get("issue"):
                        by_name.setdefault(n, []).append(e)
    rows = [(n, k, s, f, "manual", "", sc) for n, k, s, f, sc in MANUAL]
    # rows of the current file stay (once resolved, a name no longer shows up as undefined in the check report)
    have = {(r[0].lower(), r[1]) for r in rows}
    if os.path.isfile(a.out):
        with open(a.out, encoding="utf-8") as fh:
            for line in fh:
                p = line.rstrip("\n").split("\t")
                if line.startswith("#") or len(p) < 4 or p[0].lower() in EXCLUDE or (p[0].lower(), p[1]) in have:
                    continue
                rows.append(tuple(p + [""] * (7 - len(p))))
                have.add((p[0].lower(), p[1]))
    for n, cnt in need.most_common():
        if any(h[0] == n for h in have):
            continue
        if n in EXCLUDE:
            continue
        cands = by_name.get(n)
        if not cands:
            continue
        for kind in ("s", "m"):
            cs = [e for e in cands if (e["type"] == "subckt") == (kind == "s")]
            if not cs:
                continue
            cs.sort(key=lambda e: (priority(e), -(e.get("copies") or 1), len(e["file"]), e["file"]))
            b = cs[0]
            rows.append((b["mpn"], kind, b["source"], b["file"], cnt, b["id"], ""))
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("# name\tm|s\tcatalog source\tfile (relative to the source root)\tentries that need it\tcatalog id\tscope (ti = only for TI files): generated by tools/model-index/global_deps.py\n")
        for r in rows:
            fh.write("\t".join(str(x) for x in r) + "\n")
    print(f"{len(rows)} names ({sum(r[4] for r in rows if isinstance(r[4], int))} uses) of {len(need)} part-like undefined names -> {a.out}")


if __name__ == "__main__":
    main()
