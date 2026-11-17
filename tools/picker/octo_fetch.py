"""[Octopart is blocked for this machine since 2026-11-17 (403 on every page after about 25 searches): kept for the record, not run; wb_fetch.py is used]
Datasheet fetch for the picker data (0.8.1, agent W): the datasheet PDF of a part from a host that serves it without a block.

The manufacturers' own sites (we-online.com, product.tdk.com, murata.com, analog.com) refuse scripted requests (403 / reset), and
this script never works around a refusal. Octopart's search page lists, per part number, the datasheet copy it keeps at
datasheet.octopart.com; that host serves the PDF. The copy is the manufacturer's document (its order code and revision are printed
in it), so every figure taken from it is checked in the reader (parse_*.py) against a second source before it is used.

Plain urllib, a descriptive User-Agent, one request per second and host, everything cached (a rerun fetches nothing twice):
  <cache>/octo/<key>.json   what the search page says about the part (mpn, manufacturer slug, datasheet url), not the 2 MB page
  <cache>/pdf/<vendor>/<key>.pdf   the datasheet
A 403 / 429 / challenge page stops the run on that host (exit code 3) and is reported, never retried around.

usage: python octo_fetch.py --vendor wurth|tdk|murata|opamp [--limit N] [--only MPN,MPN] [--delay 1.0]
"""
import argparse, glob, json, os, re, socket, sys, time, urllib.parse, urllib.request, urllib.error

socket.setdefaulttimeout(40)
HERE = os.path.dirname(os.path.abspath(__file__))
CAT = os.path.join(HERE, '..', '..', 'ui', 'public', 'catalog')
CACHE = 'D:/BetterSPICE-temp/agents/W/cache'
UA = 'BetterSPICE-catalog-builder/0.8 (personal use)'
_last = {}


class Blocked(Exception):
    pass


def polite(host, delay):
    t = time.time() - _last.get(host, 0)
    if t < delay:
        time.sleep(delay - t)
    _last[host] = time.time()


def get(url, delay=1.0, binary=True):
    host = urllib.parse.urlparse(url).netloc
    polite(host, delay)
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    try:
        with urllib.request.urlopen(req) as r:
            body = r.read()
            return r.status, body
    except urllib.error.HTTPError as e:
        if e.code in (403, 429, 503):
            raise Blocked('%s %s' % (e.code, url))
        return e.code, b''


def search(q, cache=CACHE, delay=1.0):
    """octopart search for a part number: a list of {mpn, slug, mfr, ds} (ds only a datasheet.octopart.com url)"""
    f = os.path.join(cache, 'octo', re.sub(r'[^A-Za-z0-9._+-]', '_', q) + '.json')
    if os.path.exists(f):
        return json.load(open(f, encoding='utf-8'))
    st, body = get('https://octopart.com/search?q=' + urllib.parse.quote(q), delay)
    if st != 200:
        raise Blocked('search %s %s' % (st, q))
    h = body.decode('utf-8', 'replace').replace('\\"', '"')
    if 'Challenge Validation' in h or 'Access to this page has been denied' in h:
        raise Blocked('challenge page ' + q)
    out = []
    for m in re.finditer(r'"part":\{"counts":\{[^}]*\},"id":"(\d+)","mpn":"([^"]+)","slug":"([^"]+)"', h):
        seg = h[m.end():m.end() + 6000]
        mf = re.search(r'"manufacturer":\{"name":"([^"]+)"', seg)
        ds = re.search(r'"best_datasheet":\{"url":"([^"]+)"', seg)
        d = ds.group(1) if ds and 'datasheet.octopart.com' in ds.group(1) else None
        out.append({'id': m.group(1), 'mpn': m.group(2), 'slug': m.group(3), 'mfr': mf.group(1) if mf else None, 'ds': d})
    os.makedirs(os.path.dirname(f), exist_ok=True)
    json.dump(out, open(f, 'w', encoding='utf-8'))
    return out


def pdf(url, vendor, key, cache=CACHE, delay=1.0):
    """the cached datasheet path (downloaded once); None for a document that is no PDF"""
    f = os.path.join(cache, 'pdf', vendor, re.sub(r'[^A-Za-z0-9._+-]', '_', key) + '.pdf')
    if os.path.exists(f):
        return f
    st, body = get(url, delay)
    if st != 200 or not body.startswith(b'%PDF'):
        return None
    os.makedirs(os.path.dirname(f), exist_ok=True)
    open(f, 'wb').write(body)
    return f


def mpns(vendor):
    """(key, mpn candidates) of the parts to fetch, from the picker file as it is now"""
    d = json.load(open(os.path.join(CAT, 'picker', 'inductors.json'), encoding='utf-8'))
    out = []
    for r in d['rows']:
        if vendor == 'wurth' and r['vendor'].startswith('W'):
            out.append((r['mpn'], r['model'], r['fam']))
        elif vendor == 'tdk' and r['vendor'].startswith('TDK'):
            out.append((r['mpn'], r['mpn']))
        elif vendor == 'murata' and r['vendor'] == 'Murata':
            out.append((r['mpn'], r['mpn']))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--vendor', required=True)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--only', default='')
    ap.add_argument('--delay', type=float, default=1.0)
    ap.add_argument('--cache', default=CACHE)
    a = ap.parse_args()
    todo = mpns(a.vendor)
    if a.only:
        want = set(a.only.split(','))
        todo = [t for t in todo if t[0] in want]
    if a.limit:
        todo = todo[:a.limit]
    print(len(todo), 'parts', flush=True)
    log = open(os.path.join(a.cache, '..', 'fetch-%s.log' % a.vendor), 'a', encoding='utf-8')
    n = miss = 0
    for i, (key, model) in enumerate(todo):
        f = os.path.join(a.cache, 'pdf', a.vendor, re.sub(r'[^A-Za-z0-9._+-]', '_', key) + '.pdf')
        if os.path.exists(f) or os.path.exists(f + '.none'):
            continue
        os.makedirs(os.path.dirname(f), exist_ok=True)
        try:
            res = search(key, a.cache, a.delay)
            hit = next((r for r in res if r['mpn'].upper() == key.upper() and r['ds']), None)
            if not hit:
                open(f + '.none', 'w').write('no datasheet in the search')
                os.makedirs(os.path.dirname(f), exist_ok=True)
                miss += 1
                log.write('none %s\n' % key)
                continue
            p = pdf(hit['ds'], a.vendor, key, a.cache, a.delay)
            if not p:
                open(f + '.none', 'w').write('no pdf ' + hit['ds'])
                miss += 1
                log.write('nopdf %s\n' % key)
            else:
                n += 1
                log.write('ok %s %s\n' % (key, hit['ds']))
        except Blocked as e:
            print('BLOCKED', e, flush=True)
            log.write('BLOCKED %s\n' % e)
            log.flush()
            sys.exit(3)
        except Exception as e:
            print('err', key, e, flush=True)
            time.sleep(3)
        if (i + 1) % 25 == 0:
            log.flush()
            print('%d/%d ok %d none %d' % (i + 1, len(todo), n, miss), flush=True)
    print('done ok', n, 'none', miss, flush=True)


if __name__ == '__main__':
    main()
