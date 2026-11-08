"""Compact stored bench figures for the Key figures section: ui/public/catalog/model-figures/<kind>.json.

Reads ui/public/catalog/model-status/<kind>[-n].json (written by `bspice models validate`) and keeps, per catalog id, only the
bench results `m` (6 significant digits) and `sim` (the simulator when it was not ngspice). A kind's file is one fetch of
about 0.1 to 1.5 MB, where the status shards are 2 to 70 MB. The catalog folder is generated and not committed: run this after
every validate run (rebuild.py calls it with the other generated files).
Usage: python tools/model-index/figures.py [--catalog ui/public/catalog] [--kinds opamp,diode,...]
"""
import glob
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
KINDS = ['opamp', 'comparator', 'regulator', 'reference', 'nmos', 'pmos', 'npn', 'pnp', 'diode', 'zener', 'schottky', 'led', 'jfet', 'timer', 'logic']


def r6(x):
    return float(f'{x:.6g}') if isinstance(x, float) else x


def build(cat, kinds):
    out_dir = os.path.join(cat, 'model-figures')
    os.makedirs(out_dir, exist_ok=True)
    stats = {}
    for kind in kinds:
        files = sorted(glob.glob(os.path.join(cat, 'model-status', f'{kind}.json')) + glob.glob(os.path.join(cat, 'model-status', f'{kind}-[0-9]*.json')))
        models, total = {}, 0
        for f in files:
            d = json.load(open(f, encoding='utf-8'))
            for i, v in d['models'].items():
                total += 1
                m = v.get('m')
                if not m:
                    continue
                rec = {k: r6(x) for k, x in m.items() if isinstance(x, (int, float))}
                if v.get('sim'):
                    rec['_sim'] = v['sim']
                models[i] = rec
        doc = {'kind': kind, 'generated': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'total': total, 'models': models}
        with open(os.path.join(out_dir, f'{kind}.json'), 'w', encoding='utf-8', newline='\n') as fh:
            json.dump(doc, fh, separators=(',', ':'), sort_keys=True)
        stats[kind] = (total, len(models))
    return stats


if __name__ == '__main__':
    a = sys.argv[1:]
    cat = a[a.index('--catalog') + 1] if '--catalog' in a else os.path.normpath(os.path.join(HERE, '..', '..', 'ui', 'public', 'catalog'))
    kinds = a[a.index('--kinds') + 1].split(',') if '--kinds' in a else KINDS
    t0 = time.time()
    st = build(cat, kinds)
    for k, (t, n) in st.items():
        print(f'{k:12s} {n:6d} of {t:6d} with stored figures ({100 * n / max(t, 1):.1f} %)')
    print(f'{time.time() - t0:.1f} s')
