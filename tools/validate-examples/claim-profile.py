#!/usr/bin/env python3
"""CK claim audit helper: runs each example through bspice (tran with the file's own sim settings, ac when it has one)
and writes a compact measured profile per example (mean / pp / freq / duty of each named net in the last 60 % of the
run, AC gain / corner / unity frequencies), to be read next to the example's description.
Usage: claim-profile.py OUTDIR [--exe bspice.exe] [--jobs 2] [--stopx 1] [--stepx 1] [files relative to examples/...]"""
import sys, os, json, subprocess, math, time, argparse
from concurrent.futures import ThreadPoolExecutor
import numpy as np
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ap = argparse.ArgumentParser()
ap.add_argument('out')
ap.add_argument('--exe', default=os.environ.get('BSPICE_EXE', os.path.join(ROOT, 'target/release/bspice.exe')))
ap.add_argument('--jobs', type=int, default=2)
ap.add_argument('--stopx', type=float, default=1.0)
ap.add_argument('--stepx', type=float, default=1.0)
ap.add_argument('--list', default=None, help='file with one example path per line')
ap.add_argument('files', nargs='*')
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
env = dict(os.environ, BSPICE_PORT='1', BSPICE_PSPICE='off', BSPICE_MODELS=ROOT)
idx = json.load(open(os.path.join(ROOT, 'examples/index.json'), encoding='utf8'))
files = a.files or ([l.strip() for l in open(a.list) if l.strip()] if a.list else [e['file'] for e in idx])


def run(cmd, tmo=400):
    try:
        p = subprocess.run([a.exe] + cmd, capture_output=True, timeout=tmo, env=env)
        return p.stdout.decode('utf8', 'replace'), p.returncode
    except subprocess.TimeoutExpired:
        return '', 'timeout'


def stats(t, x):
    t = np.asarray(t)
    x = np.asarray(x)
    i0 = int(np.searchsorted(t, t[0] + 0.4 * (t[-1] - t[0])))
    tt, xx = t[i0:], x[i0:]
    if len(tt) < 3:
        tt, xx = t, x
    w = np.trapezoid(xx, tt) / max(tt[-1] - tt[0], 1e-300)
    lo, hi = float(xx.min()), float(xx.max())
    pp = hi - lo
    d = dict(end=float(x[-1]), start=float(x[0]), gmin=float(x.min()), gmax=float(x.max()), mean=float(w), lo=lo, hi=hi, pp=pp)
    if pp > 0.02 * abs(w) + 1e-9 and pp > 1e-6:
        l1, h1 = lo + 0.3 * pp, lo + 0.7 * pp
        st = xx[0] > (lo + hi) / 2
        up = []
        for k in range(1, len(tt)):
            if st and xx[k] < l1:
                st = False
            elif (not st) and xx[k] > h1:
                st = True
                up.append(tt[k])
        mid = (lo + hi) / 2
        above = (xx[:-1] > mid) * np.diff(tt)
        d['duty'] = float(above.sum() / (tt[-1] - tt[0]))
        if len(up) >= 2:
            d['f'] = float((len(up) - 1) / (up[-1] - up[0]))
        d['nrise'] = len(up)
    return d


def one(f):
    if os.path.exists(os.path.join(a.out, f.replace('/', '__') + '.json')):
        return f
    path = os.path.join(ROOT, 'examples', f)
    doc = json.load(open(path, encoding='utf8'))
    rec = dict(file=f, name=doc['name'], desc=doc['description'])
    sim = doc.get('sim', {})
    s = sim.get('simulate', {})
    rec['notes'] = [g.get('text') for g in doc.get('graphics', []) if g.get('kind') == 'text']
    v, _ = run(['validate', path], 120)
    ds = []
    for l in v.splitlines():
        try:
            ds.append(json.loads(l))
        except Exception:
            pass
    rec['validate'] = [(d.get('severity'), d.get('code')) for d in ds]
    t0 = time.time()
    if s:
        stop = (s.get('stop') or 1e-3) * a.stopx
        ms = (s.get('maxStep') or 1e-6) * a.stepx
        out, rc = run(['tran', path, '--stop', repr(stop), '--max-step', repr(ms), '--out', 'json'])
        try:
            r = json.loads(out)
        except Exception:
            r = None
        rec['tran_rc'] = rc
        rec['tran_s'] = round(time.time() - t0, 1)
        rec['stop'] = stop
        rec['maxStep'] = ms
        if r:
            rec['tran_diags'] = [(d.get('severity'), d.get('code'), (d.get('message') or '')[:120]) for d in r.get('diags', [])]
            names = [x['name'] for x in r['series']]
            pick = []
            for p in doc.get('probes', []):
                n = None
                if p['kind'] == 'i':
                    n = f"I({p['part']})"
                else:
                    for l in doc.get('labels', []):
                        if list(l['at']) == list(p['at']) and f"V({l['name']})" in names:
                            n = f"V({l['name']})"
                if n and n in names and n not in pick:
                    pick.append(n)
            for l in doc.get('labels', []):
                n = f"V({l['name']})"
                if n in names and n not in pick and len(pick) < 14:
                    pick.append(n)
            tt = r['t']
            rec['prof'] = {}
            for s2 in r['series']:
                if s2['name'] in pick[:16]:
                    try:
                        rec['prof'][s2['name']] = stats(tt, s2['values'])
                    except Exception as e:
                        rec['prof'][s2['name']] = {'err': str(e)}
    ac = sim.get('ac')
    if ac and ac.get('source'):
        out, rc = run(['ac', path, '--source', ac['source'], '--fstart', repr(ac['fStart']), '--fstop', repr(ac['fStop']), '--ppd', '40', '--out', 'json'])
        try:
            r = json.loads(out)
        except Exception:
            r = None
        if r:
            rec['ac'] = {}
            F = np.array(r['f'])
            for s2 in r['series']:
                nm = s2['name']
                if not nm.startswith('V(') or nm.startswith('V(N@'):
                    continue
                db = np.array(s2['mag_db'])
                ph = np.array(s2['phase_deg'])
                if not np.all(np.isfinite(db)):
                    continue
                k = int(db.argmax())
                e = dict(db0=float(db[0]), dbmax=float(db[k]), fmax=float(F[k]), dbend=float(db[-1]))

                def cross(level, start=0):
                    for j in range(start, len(db) - 1):
                        if (db[j] - level) * (db[j + 1] - level) <= 0 and db[j] != db[j + 1]:
                            u = (level - db[j]) / (db[j + 1] - db[j])
                            return float(10 ** (math.log10(F[j]) + u * (math.log10(F[j + 1]) - math.log10(F[j]))))
                    return None
                e['f0dB'] = cross(0.0)
                e['f3_below_peak'] = cross(db[k] - 3, k)
                e['f3_below_start'] = cross(db[0] - 3, 0)
                if e['f0dB']:
                    j = int(np.searchsorted(F, e['f0dB']))
                    e['ph_at_0dB'] = float(ph[min(j, len(ph) - 1)])
                rec['ac'][nm] = e
            rec['ac_src'] = ac
    json.dump(rec, open(os.path.join(a.out, f.replace('/', '__') + '.json'), 'w'))
    return f


with ThreadPoolExecutor(a.jobs) as ex:
    for f in ex.map(one, files):
        print('done', f, flush=True)
