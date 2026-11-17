"""Datasheet fetch for the picker data (0.8.1, agent W): the manufacturer datasheet from the Internet Archive's copy.

The manufacturers' own sites refuse scripted requests (we-online.com 403 on everything, product.tdk.com 403, murata.com resets the
connection) and Octopart blocked this machine's address; none of that is worked around. web.archive.org serves archived copies of the
very same PDFs. A copy is accepted only after the reader (parse_wurth.py ...) has checked it: the document's own order code, its
revision, and a second source for the figures (the vendor's SPICE model, the other archived copy, a distributor page).

Plain urllib, a descriptive User-Agent, one request per 3.5 s, everything cached (a rerun fetches nothing twice):
  <cache>/pdf/<vendor>/<key>.pdf, <cache>/index-<vendor>.jsonl one line per part: key, url asked, final url (snapshot), status
A 403 / 429 stops the run (exit 3); it is reported, never retried around.

usage: python wb_fetch.py --vendor wurth [--limit N] [--only A,B] [--delay 1.5]
"""
import argparse, json, os, re, socket, sys, time, urllib.error, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from octo_fetch import mpns, CACHE, UA, Blocked

socket.setdefaulttimeout(60)
_last = [0.0]


def fetch(url, delay):
    t = time.time() - _last[0]
    if t < delay:
        time.sleep(delay - t)
    _last[0] = time.time()
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read(), r.geturl()
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            raise Blocked('%s %s' % (e.code, url))
        return e.code, b'', url


def url_of(vendor, key):
    if vendor == 'wurth':
        return 'https://web.archive.org/web/2025id_/https://www.we-online.com/components/products/datasheet/%s.pdf' % key
    raise SystemExit('no archive url rule for ' + vendor)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--vendor', required=True)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--only', default='')
    ap.add_argument('--delay', type=float, default=3.5)
    ap.add_argument('--cache', default=CACHE)
    ap.add_argument('--reverse', action='store_true', help='walk the list from its end (a second worker; the two meet in the middle, files are checked before every request)')
    a = ap.parse_args()
    todo = mpns(a.vendor)
    if a.vendor == 'wurth':
        # the families the calculators most likely pick from first, then the rest
        pri = ['WE-XHMI', 'WE-MAPI', 'WE-PD', 'WE-LHMI', 'WE-HCI', 'WE-XHMA', 'WE-MAIA', 'WE-HCC', 'WE-PD2', 'WE-PD3', 'WE-PD4', 'WE-LQS', 'WE-TPC', 'WE-MXGI', 'WE-PMI', 'WE-HCM', 'WE-HCF', 'WE-CHSA']
        todo.sort(key=lambda t: (pri.index(t[2]) if len(t) > 2 and t[2] in pri else 99, t[0]))
    if a.only:
        want = set(a.only.split(','))
        todo = [t for t in todo if t[0] in want]
    if a.limit:
        todo = todo[:a.limit]
    if a.reverse:
        todo.reverse()
    os.makedirs(os.path.join(a.cache, 'pdf', a.vendor), exist_ok=True)
    idx = open(os.path.join(a.cache, 'index-%s%s.jsonl' % (a.vendor, '-r' if a.reverse else '')), 'a', encoding='utf-8')
    print(len(todo), 'parts', flush=True)
    n = miss = bad = 0
    for i, (key, *_m) in enumerate(todo):
        f = os.path.join(a.cache, 'pdf', a.vendor, re.sub(r'[^A-Za-z0-9._+-]', '_', key) + '.pdf')
        if os.path.exists(f) or os.path.exists(f + '.none'):
            continue
        u = url_of(a.vendor, key)
        try:
            st, body, final = fetch(u, a.delay)
        except Blocked as e:
            print('BLOCKED', e, flush=True)
            sys.exit(3)
        except Exception as e:
            bad += 1
            print('err', key, e, flush=True)
            if bad >= 6:
                print('too many refused connections in a row: stop (a rate limit, not worked around)', flush=True)
                sys.exit(4)
            time.sleep(60 * bad)
            continue
        bad = 0
        if st == 200 and body.startswith(b'%PDF'):
            open(f, 'wb').write(body)
            n += 1
        else:
            open(f + '.none', 'w').write(str(st))
            miss += 1
        idx.write(json.dumps({'key': key, 'ask': u, 'final': final, 'status': st, 'bytes': len(body)}) + '\n')
        if (i + 1) % 25 == 0:
            idx.flush()
            print('%d/%d ok %d none %d' % (i + 1, len(todo), n, miss), flush=True)
    print('done ok', n, 'none', miss, flush=True)


if __name__ == '__main__':
    main()
