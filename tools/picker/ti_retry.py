"""Retry of the ti.com product pages for the op-amp rows that have no rating (0.8.1, agent W).

E's ti_fetch.py asked for the base part name of each catalog entry once; many names carry a grade, package, gain or test suffix that
the TI product page does not (INA241A2 -> INA241A, OPA27MB -> OPA27, LM6261N -> LM6261, TLC2272-102 -> TLC2272, TLV2342I-5 -> TLV2342).
This asks for the shorter candidates in turn (each name once, <cache>/<NAME>.html or .none, ~1 request per second, plain urllib with a
descriptive User-Agent), and writes <cache>/alias.json: base part -> the page that answered. A page that answers for a shorter name is the
family page; ratings (supply range, rail-to-rail) are family facts. A 403 / 429 stops the run.

usage: python ti_retry.py [--cache DIR] [--delay 1.0] [--limit N]
"""
import argparse, collections, json, os, re, socket, sys, time, urllib.error, urllib.request

socket.setdefaulttimeout(30)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from switching import base_part
CAT = os.path.join(HERE, '..', '..', 'ui', 'public', 'catalog')
UA = 'BetterSPICE-catalog-builder/0.8 (personal use)'
ECACHE = 'D:/BetterSPICE-temp/agents/E/ti-cache-opamp/'


def candidates(b):
    out = []

    def add(x):
        if x and x not in out and len(x) >= 4:
            out.append(x)
    add(b)
    x = b.split('-')[0]
    add(x)
    for _ in range(3):
        m = re.match(r'^(.*\d)([A-Z]{1,3}|\d)?$', x)
        # drop a trailing grade / package letter group, then a trailing digit after a letter (gain code A1 -> A)
        y = re.sub(r'[A-Z]{1,3}$', '', x) if re.search(r'\d[A-Z]{1,3}$', x) else (x[:-1] if re.search(r'[A-Z]\d$', x) else x)
        if y == x:
            break
        add(y)
        x = y
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', default='D:/BetterSPICE-temp/agents/W/cache/ti')
    ap.add_argument('--delay', type=float, default=1.0)
    ap.add_argument('--limit', type=int, default=0)
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)
    rows = json.load(open(os.path.join(CAT, 'picker', 'opamps.json'), encoding='utf-8'))['rows']
    bases = collections.OrderedDict()
    for r in rows:
        if (r['vendor'] or '').startswith('Texas') and not r.get('rating'):
            b = base_part(r['mpn'])
            if re.match(r'^[A-Z]{2,6}\d[A-Z0-9-]{1,}$', b):
                bases[b] = candidates(b)
    af = os.path.join(a.cache, 'alias.json')
    alias = json.load(open(af)) if os.path.exists(af) else {}
    todo = list(bases.items())
    if a.limit:
        todo = todo[:a.limit]
    print(len(todo), 'bases', flush=True)
    n = 0
    last = 0.0
    for i, (b, cands) in enumerate(todo):
        if b in alias:
            continue
        for c in cands:
            f, g = os.path.join(a.cache, c + '.html'), os.path.join(a.cache, c + '.none')
            if os.path.exists(os.path.join(ECACHE, c + '.html')):
                alias[b] = ('E', c)
                break
            if os.path.exists(f):
                alias[b] = ('W', c)
                break
            if os.path.exists(g) or os.path.exists(os.path.join(ECACHE, c + '.none')):
                continue
            time.sleep(max(0, a.delay - (time.time() - last)))
            last = time.time()
            req = urllib.request.Request('https://www.ti.com/product/' + c, headers={'User-Agent': UA})
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    body, url = r.read(), r.geturl()
                if b'ti-multicolumn-list-row' in body and '/product/' in url:
                    open(f, 'wb').write(body)
                    alias[b] = ('W', c)
                    n += 1
                    break
                open(g, 'w').write('no parametric table ' + url)
            except urllib.error.HTTPError as e:
                if e.code in (403, 429):
                    print('BLOCKED', e.code, c, flush=True)
                    json.dump(alias, open(af, 'w'))
                    sys.exit(3)
                open(g, 'w').write(str(e.code))
            except Exception as e:
                print('err', c, e, flush=True)
                time.sleep(5)
        if (i + 1) % 50 == 0:
            json.dump(alias, open(af, 'w'))
            print('%d/%d pages %d aliased %d' % (i + 1, len(todo), n, len(alias)), flush=True)
    json.dump(alias, open(af, 'w'))
    print('done pages', n, 'aliased', len(alias), flush=True)


if __name__ == '__main__':
    main()
