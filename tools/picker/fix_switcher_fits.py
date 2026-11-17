"""0.8.1: no switching regulator or controller may have the live-view fit of a linear regulator (type reg, variant ldo).

The validator (bs-models ic.rs) now gives a switching part no fit (the same switching_part rule as switching.py). This
script applies the rule to the stored catalog until the next full `bspice models validate` run: every switcher whose
model-params record is a reg/ldo fit becomes `accurate-only` (Simulate runs the vendor model, the live view has no stand-in
that computes its function), in model-params and in the class of its model-status record.

usage: python fix_switcher_fits.py [--catalog DIR] [--dry]
"""
import argparse, glob, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from switching import switching_part

NOTE = 'No live view: a switching regulator needs its inductor, output capacitor and feedback network, and a linear-regulator fit would give the wrong output. Simulate runs the vendor model.'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--catalog', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui', 'public', 'catalog'))
    ap.add_argument('--dry', action='store_true')
    a = ap.parse_args()
    ents = {x['id']: x for x in json.load(open(os.path.join(a.catalog, 'models-regulator.json'), encoding='utf-8'))}
    changed = []
    for sub in ('model-params', 'model-status'):
        for f in sorted(glob.glob(os.path.join(a.catalog, sub, 'regulator*.json'))):
            d = json.load(open(f, encoding='utf-8'))
            n = 0
            for i, rec in d['models'].items():
                e = ents.get(i)
                if not e or not switching_part(e['mpn'], e['mpn'], e['pins']):
                    continue
                if sub == 'model-params':
                    if rec.get('type') == 'reg' and rec.get('variant') == 'ldo':
                        d['models'][i] = {'class': 'accurate-only', 'note': NOTE, 'params': {}, 'type': ''}
                        changed.append(e['mpn'])
                        n += 1
                elif rec.get('class') == 'approx' and i in {k for k in ents if k} and rec.get('fit_err') is not None and e['mpn'] in changed:
                    rec['class'] = 'accurate-only'
                    rec.pop('fit_err', None)
                    n += 1
            if n and not a.dry:
                if sub == 'model-params' and 'classes' in d:
                    c = {}
                    for rec in d['models'].values():
                        c[rec.get('class')] = c.get(rec.get('class'), 0) + 1
                    d['classes'] = c
                if sub == 'model-status' and 'counts' in d:
                    c = d['counts']
                    c['class:approx'] = sum(1 for r in d['models'].values() if r.get('class') == 'approx')
                    c['class:accurate-only'] = sum(1 for r in d['models'].values() if r.get('class') == 'accurate-only')
                    c['fit'] = c['class:approx']
                json.dump(d, open(f, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
            print(sub, os.path.basename(f), n)
    print(sorted(set(changed)))


if __name__ == '__main__':
    main()
