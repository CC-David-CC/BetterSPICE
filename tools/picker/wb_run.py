"""One polite archive.org worker for everything agent W fetches there: Würth datasheets and the archived ADI / Linear / Maxim datasheets,
alternating 1:1 (a rate limit of the archive is shared by both, so one process, one request every 3.5 s, backoff on a refused connection,
exit on 403 / 429). Resumable: cached files are skipped. Progress in <log>.
usage: python wb_run.py [--delay 3.5]
"""
import argparse, json, os, re, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wb_fetch as W
from octo_fetch import mpns, CACHE, Blocked


def fname(u):
    return re.sub(r'[^A-Za-z0-9._+-]', '_', u.split('/')[-1])[:120]


def wurth_todo():
    todo = mpns('wurth')
    pri = ['WE-XHMI', 'WE-MAPI', 'WE-PD', 'WE-LHMI', 'WE-HCI', 'WE-XHMA', 'WE-MAIA', 'WE-HCC', 'WE-PD2', 'WE-PD3', 'WE-PD4', 'WE-LQS', 'WE-TPC', 'WE-MXGI', 'WE-PMI', 'WE-HCM', 'WE-HCF', 'WE-CHSA']
    todo.sort(key=lambda t: (pri.index(t[2]) if t[2] in pri else 99, t[0]))
    out = []
    for key, _m, _f in todo:
        out.append(('wurth', key, W.url_of('wurth', key), os.path.join(CACHE, 'pdf', 'wurth', re.sub(r'[^A-Za-z0-9._+-]', '_', key) + '.pdf')))
    return out


def adi_todo():
    m = json.load(open(os.path.join(CACHE, 'adi', 'match.json')))
    seen, out = set(), []
    for b, d in sorted(m.items()):
        for u in d['urls'][:1]:
            if u not in seen:
                seen.add(u)
                out.append(('adi', fname(u), u, os.path.join(CACHE, 'pdf', 'adi', fname(u))))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--delay', type=float, default=3.5)
    a = ap.parse_args()
    ws, ads = wurth_todo(), adi_todo()
    q = []
    for i in range(max(len(ws), len(ads))):
        if i < len(ads):
            q.append(ads[i])
        if i < len(ws):
            q.append(ws[i])
    os.makedirs(os.path.join(CACHE, 'pdf', 'adi'), exist_ok=True)
    idx = {v: open(os.path.join(CACHE, 'index-%s.jsonl' % v), 'a', encoding='utf-8') for v in ('wurth', 'adi')}
    print(len(ws), 'wurth', len(ads), 'adi', flush=True)
    n = {'wurth': 0, 'adi': 0}
    bad = 0
    for i, (v, key, url, f) in enumerate(q):
        if os.path.exists(f) or os.path.exists(f + '.none'):
            continue
        try:
            st, body, final = W.fetch(url, a.delay)
        except Blocked as e:
            print('BLOCKED', e, flush=True)
            sys.exit(3)
        except Exception as e:
            bad += 1
            print('err', key, e, flush=True)
            if bad >= 6:
                print('too many refused connections in a row: stop', flush=True)
                sys.exit(4)
            time.sleep(60 * bad)
            continue
        bad = 0
        if st == 200 and body.startswith(b'%PDF'):
            open(f, 'wb').write(body)
            n[v] += 1
        else:
            open(f + '.none', 'w').write(str(st))
        idx[v].write(json.dumps({'key': key, 'ask': url, 'final': final, 'status': st, 'bytes': len(body)}) + '\n')
        idx[v].flush()
        if sum(n.values()) % 10 == 0:
            print(time.strftime('%H:%M:%S'), 'fetched', n, 'queue position', i + 1, '/', len(q), flush=True)
    print('done', n, flush=True)


if __name__ == '__main__':
    main()
