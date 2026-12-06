#!/usr/bin/env python3
"""Ratchet (audit item 3.5): counts of `.unwrap()`, `let _ =` and `Result<_, String>` in non-test Rust code
may not grow. Usage: ratchet.py [--update] [--selftest]. Line counting only, light work."""
import json, os, re, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "baseline.json")
SKIP_DIRS = {"tests", "examples", "benches", "vendor", "target", "node_modules", ".git"}
PATS = {
    "unwrap": re.compile(r"\.unwrap\(\)"),
    "let_underscore": re.compile(r"\blet\s+_\s*="),
    "result_string": re.compile(r"Result<[^;{}]*,\s*String\s*>"),
}

def rust_files(root):
    for top in ("crates", "src-tauri/src"):
        for d, dirs, files in os.walk(os.path.join(root, top)):
            dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
            for f in files:
                if f.endswith(".rs") and f != "tests.rs" and not f.endswith("_tests.rs") and not f.endswith("_test.rs"):
                    yield os.path.join(d, f)

def count(root):
    tot = {k: 0 for k in PATS}
    per = {}
    for p in rust_files(root):
        try:
            lines = open(p, encoding="utf-8", errors="replace").read().splitlines()
        except OSError:
            continue
        c = {k: 0 for k in PATS}
        for ln in lines:
            s = ln.strip()
            if s.startswith("#[cfg(test)]"):
                break  # the test module closes the file
            if s.startswith("//"):
                continue
            s = ln.split("//", 1)[0]
            for k, r in PATS.items():
                c[k] += len(r.findall(s))
        if any(c.values()):
            per[os.path.relpath(p, root).replace("\\", "/")] = c
        for k in tot:
            tot[k] += c[k]
    return tot, per

def check(root, update=False):
    tot, per = count(root)
    if update or not os.path.exists(BASE):
        json.dump({"totals": tot, "files": per}, open(BASE, "w"), indent=1, sort_keys=True)
        print("baseline written", tot)
        return 0
    base = json.load(open(BASE))
    bad = False
    for k, v in tot.items():
        b = base["totals"][k]
        if v > b:
            bad = True
            print(f"FAIL {k}: {v} > baseline {b}")
            for f, c in per.items():
                if c[k] > base["files"].get(f, {}).get(k, 0):
                    print(f"  grew in {f}: {base['files'].get(f, {}).get(k, 0)} -> {c[k]}")
        elif v < b:
            print(f"note {k}: {v} < baseline {b}; lower the baseline with --update")
        else:
            print(f"ok {k}: {v}")
    return 1 if bad else 0

def selftest():
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "crates", "x", "src"))
        f = os.path.join(d, "crates", "x", "src", "lib.rs")
        open(f, "w").write("fn a() { let _ = 1; }\n#[cfg(test)]\nmod t { fn b() { Some(1).unwrap(); } }\n")
        global BASE
        old = BASE
        BASE = os.path.join(d, "b.json")
        assert check(d, update=True) == 0
        assert check(d) == 0
        open(f, "a").write("")
        open(f, "w").write("fn a() { let _ = 1; Some(1).unwrap(); }\n")
        assert check(d) == 1
        BASE = old
    print("selftest ok")
    return 0

if __name__ == "__main__":
    if "--selftest" in sys.argv:
        sys.exit(selftest())
    sys.exit(check(ROOT, "--update" in sys.argv))
