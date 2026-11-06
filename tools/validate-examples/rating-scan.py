#!/usr/bin/env python3
"""CK: peak device currents per example (full-length run with the file's sim settings): BJT collector, MOSFET/JFET drain,
diode forward current, with the part's parameter fingerprint, to compare with the real part's rating.
Usage: rating-scan.py OUT.json [--jobs 3] [--list file]"""
import sys, os, json, subprocess, numpy as np
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
EXE = os.environ.get('BSPICE_EXE', os.path.join(ROOT, 'target/release/bspice.exe'))
env = dict(os.environ, BSPICE_PORT='1', BSPICE_PSPICE='off', BSPICE_MODELS=ROOT)
out = sys.argv[1]; jobs = 3
files = [e['file'] for e in json.load(open(os.path.join(ROOT, 'examples/index.json'), encoding='utf8'))]
if '--list' in sys.argv: files = open(sys.argv[sys.argv.index('--list') + 1]).read().split()
def one(f):
    path = os.path.join(ROOT, 'examples', f); d = json.load(open(path, encoding='utf8'))
    s = d['sim'].get('simulate') or {}
    if not s: return f, None
    parts = {p['id']: p for p in d['parts'] if p['type'] in ('npn', 'pnp', 'nmos', 'pmos', 'njf', 'pjf', 'diode')}
    if not parts: return f, None
    try:
        o = subprocess.run([EXE, 'tran', path, '--stop', repr(s.get('stop', 1e-3)), '--max-step', repr(s.get('maxStep', 1e-6)), '--out', 'json'], capture_output=True, env=env, timeout=500).stdout
        r = json.loads(o)
    except Exception as e:
        return f, {'err': str(e)}
    res = {}
    for sr in r['series']:
        n = sr['name']
        if not n.startswith('I('): continue
        inner = n[2:-1]; pid = inner.split('.')[0]; pin = inner.split('.')[1] if '.' in inner else ''
        p = parts.get(pid)
        if not p: continue
        if p['type'] in ('npn', 'pnp') and pin != 'c': continue
        if p['type'] in ('nmos', 'pmos', 'njf', 'pjf') and pin != 'd': continue
        if p['type'] == 'diode' and pin: continue
        v = np.abs(np.array(sr['values']))
        res[pid] = dict(type=p['type'], params=p.get('p'), variant=p.get('variant'), peak=float(v.max()), p999=float(np.percentile(v, 99.9)), mean=float(v.mean()))
    return f, res
with ThreadPoolExecutor(jobs) as ex:
    allr = dict(ex.map(one, files))
json.dump(allr, open(out, 'w'))
print('done', len(allr))
