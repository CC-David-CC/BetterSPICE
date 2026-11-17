"""Fetch the ti.com product pages of the switching regulators of the catalog (about one request per second), cached.

Not the fetch tool of an agent: a plain HTTP client, one GET of https://www.ti.com/product/<part> per base part number, the
page kept in <cache>/<PART>.html (a missing page as <PART>.none). Resumable, polite (1 s between requests, one connection).
The parametric table of the page (topology, Iout, Vin, Vout, control mode, Iq, features) and the feature bullets (switching
frequency, Rds(on), switch current) are read by build_regulators.py.

usage: python ti_fetch.py [--cache DIR] [--delay 1.0] [--limit N]
"""
import argparse, json, os, re, socket, sys, time, urllib.request, urllib.error

socket.setdefaulttimeout(30)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from switching import switching_part, base_part

CAT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui', 'public', 'catalog')


def parts(cat=CAT, kind='regulator'):
    ents = json.load(open(os.path.join(cat, 'models-%s.json' % kind), encoding='utf-8'))
    out = {}
    for e in ents:
        if not (e.get('manufacturer') or '').startswith('Texas'):
            continue
        if kind == 'regulator' and not switching_part(e['mpn'], e['mpn'], e['pins']):
            continue
        b = base_part(e['mpn'])
        if kind == 'opamp' and not re.match(r'^[A-Z]{2,6}\d[A-Z0-9-]{1,}$', b):
            continue
        out.setdefault(b, []).append(e['id'])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', default=None)
    ap.add_argument('--delay', type=float, default=1.0)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--kind', default='regulator', help='regulator (switchers) or opamp')
    a = ap.parse_args()
    a.cache = a.cache or ('D:/BetterSPICE-temp/agents/E/ti-cache' if a.kind == 'regulator' else 'D:/BetterSPICE-temp/agents/E/ti-cache-opamp')
    os.makedirs(a.cache, exist_ok=True)
    todo = sorted(parts(kind=a.kind))
    if a.limit:
        todo = todo[:a.limit]
    print(len(todo), 'parts', flush=True)
    n = 0
    for i, p in enumerate(todo):
        f = os.path.join(a.cache, p + '.html')
        g = os.path.join(a.cache, p + '.none')
        if os.path.exists(f) or os.path.exists(g):
            continue
        req = urllib.request.Request('https://www.ti.com/product/' + p, headers={'User-Agent': 'Mozilla/5.0 (compatible; model-library-builder)'})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read()
                url = r.geturl()
            # a redirect to a search or error page is no product page
            if b'ti-multicolumn-list-row' in body and '/product/' in url:
                open(f, 'wb').write(body)
            else:
                open(g, 'w').write('no parametric table ' + url)
        except urllib.error.HTTPError as e:
            if e.code in (403, 429):
                print('blocked', e.code, p, flush=True)
                time.sleep(60)
                continue
            open(g, 'w').write(str(e.code))
        except Exception as e:
            print('err', p, e, flush=True)
            time.sleep(5)
            continue
        n += 1
        if n % 25 == 0:
            print(f'{i + 1}/{len(todo)} fetched {n}', flush=True)
        time.sleep(a.delay)
    print('done', n, flush=True)


if __name__ == '__main__':
    main()
