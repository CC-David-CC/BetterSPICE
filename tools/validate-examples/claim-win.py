#!/usr/bin/env python3
"""CK helper: run an example's transient (cached) and print mean / min / max / pp / frequency of series in time windows.
Usage: claim-win.py examples/<cat>/<slug>.bsc [--stop S] [--step H] SERIES@t0:t1 [SERIES@t0:t1 ...]   (times in SI: 4m, 10u)
       claim-win.py FILE --list    prints the series names
       SERIES may be V(X), I(R1) or an expression 'V(A)-V(B)'."""
import sys, os, json, subprocess, re, hashlib
import numpy as np
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
EXE = os.environ.get('BSPICE_EXE', os.path.join(ROOT, 'target/release/bspice.exe'))
CACHE = os.environ.get('CLAIM_CACHE', 'D:/BetterSPICE-temp/agents/CK/cache')
os.makedirs(CACHE, exist_ok=True)
env = dict(os.environ, BSPICE_PORT='1', BSPICE_PSPICE='off', BSPICE_MODELS=ROOT)
SI = {'k': 1e3, 'M': 1e6, 'm': 1e-3, 'u': 1e-6, 'n': 1e-9, 'p': 1e-12}


def num(s):
    m = re.fullmatch(r'(-?[\d.]+(?:e-?\d+)?)([kMmunp]?)', s)
    return float(m.group(1)) * SI.get(m.group(2), 1)


args = sys.argv[1:]
file = args.pop(0)
stop = step = None
rest = []
while args:
    x = args.pop(0)
    if x == '--stop':
        stop = num(args.pop(0))
    elif x == '--step':
        step = num(args.pop(0))
    else:
        rest.append(x)
path = file if os.path.isabs(file) or os.path.exists(file) else os.path.join(ROOT, 'examples', file)
doc = json.load(open(path, encoding='utf8'))
sim = doc['sim'].get('simulate', {})
stop = stop or sim.get('stop', 1e-3)
step = step or sim.get('maxStep', 1e-6)
key = hashlib.md5(f'{path}{os.path.getmtime(path)}{stop}{step}{EXE}'.encode()).hexdigest()
cf = os.path.join(CACHE, key + '.json')
if not os.path.exists(cf):
    p = subprocess.run([EXE, 'tran', path, '--stop', repr(stop), '--max-step', repr(step), '--out', 'json'], capture_output=True, env=env, timeout=900)
    open(cf, 'wb').write(p.stdout)
r = json.load(open(cf))
t = np.array(r['t'])
S = {s['name']: np.array(s['values']) for s in r['series']}
for d in r.get('diags', []):
    if d.get('severity') in ('error', 'warning'):
        print('diag', d.get('severity'), d.get('code'), (d.get('message') or '')[:100])
if '--list' in rest:
    print([n for n in S if not n.startswith('V(N@')])
    sys.exit()


def ev(expr):
    e = re.sub(r'([VI]\([^)]*\))', lambda m: f'S[{m.group(1)!r}]', expr)
    return eval(e, {'S': S, 'np': np})


for a in rest:
    ex, w = a.rsplit('@', 1)
    t0, t1 = (num(x) for x in w.split(':'))
    y = ev(ex)
    m = (t >= t0) & (t <= t1)
    tt, yy = t[m], y[m]
    if len(tt) < 2:
        print(a, 'no points')
        continue
    mean = np.trapezoid(yy, tt) / (tt[-1] - tt[0])
    pp = yy.max() - yy.min()
    if os.environ.get('FUND'):
        fq = float(os.environ['FUND']); n = 4096; tg = np.linspace(tt[0], tt[-1], n); yg = np.interp(tg, tt, yy)
        z = np.trapezoid(yg * np.exp(-2j * np.pi * fq * tg), tg) * 2 / (tg[-1] - tg[0])
        print(f'{ex}@{w}: fundamental {fq} Hz amp {abs(z):.5g} phase {np.degrees(np.angle(z)):.1f} deg')
    s = f'{ex}@{w}: mean {mean:.5g} min {yy.min():.5g} max {yy.max():.5g} pp {pp:.4g}'
    if pp > 1e-9:
        mid = (yy.max() + yy.min()) / 2
        up = [tt[k] for k in range(1, len(yy)) if yy[k - 1] < mid <= yy[k]]
        if len(up) >= 2:
            s += f' f {(len(up) - 1) / (up[-1] - up[0]):.5g} Hz ({len(up)} rises)'
        s += f' duty {float(np.sum((yy[:-1] > mid) * np.diff(tt)) / (tt[-1] - tt[0])):.3f}'
    print(s)
