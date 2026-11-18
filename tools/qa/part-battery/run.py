"""Part battery: one small circuit per part type, run through the live engine (headless Chrome on a served UI) and through
Simulate (the bspice CLI), each checked against a value worked out by hand or taken from a datasheet (the note of each case
says which). Exit code 1 when any check fails.

  python tools/qa/part-battery/run.py --url http://localhost:4390/ [--only REGEX] [--no-live]

The UI must be served (cd ui && npx vite build && npx vite preview --port 4390). Work files go to target/qa/part-battery.
BSPICE_EXE names the bspice command line (default target/release/bspice.exe, else D:/BetterSPICETest/bspice.exe); it runs
with BSPICE_PORT=1 so it never touches an open app window. ngst.json says which cases ngspice can also run (`bspice verify`
covers those; the rest rest on their hand calculation alone).
"""
import os, sys, subprocess, json, re
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
args = sys.argv[1:]
def opt(n, d=None): return args[args.index(n) + 1] if n in args else d
url = opt('--url', 'http://localhost:4390/'); only = opt('--only')
work = os.path.join(ROOT, 'target', 'qa', 'part-battery'); os.makedirs(os.path.join(work, 'cases'), exist_ok=True)
os.makedirs(os.path.join(work, 'cli'), exist_ok=True); os.makedirs(os.path.join(work, 'live'), exist_ok=True)
os.chdir(work); sys.path.insert(0, HERE)
import core, importlib
mods = [os.path.splitext(f)[0] for f in sorted(os.listdir(HERE)) if re.match(r'cases\d+\.py$', f)]
for m in mods: importlib.import_module(m)
core.write(); print(len(core.CASES), 'cases written to', work)
if '--no-live' not in args:
    cmd = ['node', os.path.join(HERE, 'live.mjs'), '--url', url, '--dir', work] + (['--only', only] if only else [])
    subprocess.run(cmd, check=True)
env = dict(os.environ); 
if only: env['CASE'] = only
r = subprocess.run([sys.executable, os.path.join(HERE, 'evaluate.py')] + mods, env=env, capture_output=True, text=True)
print(r.stdout); print(r.stderr[-800:])
rows = json.load(open('results.json'))
def st(x): return 'n/a' if any(c[1] is None for c in x) else ('PASS' if all(c[1] for c in x) else 'FAIL')
bad = [o['name'] for o in rows if st(o['sim']) != 'PASS' or (('--no-live' not in args) and st(o['live']) != 'PASS')]
print(f"{len(rows) - len(bad)} of {len(rows)} cases pass in Simulate and live" + (f"; failing: {', '.join(bad)}" if bad else ''))
sys.exit(1 if bad else 0)
