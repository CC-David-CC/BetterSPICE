"""Merge freshly measured model-equiv records (a `bspice models equiv --ids FILE --out DIR` run) into the catalog's
model-equiv/<kind>-N.json shards, replacing only the records of those ids (0.8.1: the Vishay inductors with their `lisat`).

usage: python merge_equiv.py <equiv out dir> [--catalog DIR] [--kind other]
"""
import argparse, glob, json, os, sys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('--catalog', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui', 'public', 'catalog'))
    ap.add_argument('--kind', default='other')
    a = ap.parse_args()
    new = {}
    for f in glob.glob(os.path.join(a.src, a.kind + '*.json')):
        new.update(json.load(open(f, encoding='utf-8'))['models'])
    done = 0
    for f in sorted(glob.glob(os.path.join(a.catalog, 'model-equiv', a.kind + '*.json'))):
        d = json.load(open(f, encoding='utf-8'))
        hit = [i for i in d['models'] if i in new]
        for i in hit:
            d['models'][i] = new[i]
        if hit:
            json.dump(d, open(f, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        done += len(hit)
        print(os.path.basename(f), len(hit))
    print('replaced', done, 'of', len(new))


if __name__ == '__main__':
    main()
