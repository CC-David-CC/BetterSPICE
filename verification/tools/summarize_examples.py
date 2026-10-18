"""Summarize examples_batches.sh output: python verification/tools/summarize_examples.py <out dir>"""
import json, os, sys

d = sys.argv[1]
tot = dict(circ=0, cpass=0, skip=0, sig=0, spass=0, edge=0, star=0)
fails = []
for f in sorted(os.listdir(d)):
    if not f.endswith('.json'):
        continue
    try:
        j = json.load(open(os.path.join(d, f), encoding='utf8'))
    except Exception as e:
        print(f, 'unreadable', e)
        continue
    for r in j['results']:
        name = os.path.basename(r['file'])
        if r.get('skipped'):
            tot['skip'] += 1
            continue
        tot['circ'] += 1
        tot['cpass'] += r['pass']
        if r.get('error'):
            fails.append((name, '-', '-', r['error'][:160]))
        for a in r['analyses']:
            if a.get('error'):
                fails.append((name, a['kind'], '-', a['error'][:160]))
            for s in a['signals']:
                tot['sig'] += 1
                tot['spass'] += s['pass']
                tot['edge'] += s.get('reference') == 'edge'
                tot['star'] += s.get('reference') == 'converged'
                if not s['pass']:
                    fails.append((name, a['kind'], s['name'], s['detail'][:160]))
print(f"{tot['cpass']} / {tot['circ']} circuits pass ({tot['skip']} skipped: approximate-class parts); "
      f"{tot['spass']} / {tot['sig']} signals pass, of which {tot['edge']} PASS~ and {tot['star']} PASS*")
for x in fails:
    print('FAIL', *x)
