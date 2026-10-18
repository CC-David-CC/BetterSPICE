"""Record ngspice operating points of the semi circuits into golden.json (AG18).

Needs vendor/ngspice/bin/ngspice.dll and a release bspice:
    python crates/bs-engine/tests/circuits/semi/golden.py
tests/semi_models.rs checks the engine against these numbers without ngspice.
"""
import json
import os
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", "..", "..", ".."))
exe = os.path.join(ROOT, "target", "release", "bspice.exe" if os.name == "nt" else "bspice")
tmp = os.path.join(tempfile.gettempdir(), "bs_semi_golden.json")
subprocess.run([exe, "verify", HERE, "--json", tmp], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
d = json.load(open(tmp))
out = {}
for r in d["results"]:
    name = os.path.splitext(os.path.basename(r["file"]))[0]
    for a in r["analyses"]:
        if a["kind"] != "op":
            continue
        out[name] = {s["name"][2:-1]: s["ref_at"] for s in a["signals"] if s["name"].startswith("V(")}
with open(os.path.join(HERE, "golden.json"), "w", newline="\n") as f:
    json.dump(out, f, indent=1, sort_keys=True)
    f.write("\n")
print(f"{len(out)} operating points")
