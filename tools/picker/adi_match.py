"""Match the ADI / Linear / Maxim op-amp rows of the picker to archived copies of the official datasheet PDFs (0.8.1, agent W).

analog.com is not contacted. The Internet Archive's CDX index lists the PDFs it holds under analog.com/media/en/technical-documentation/data-sheets/
(one query to archive.org, cached in <cache>/adi/cdx-analog.json); a part is matched to files by the part number inside the file name
(AD8605_8606_8608.pdf -> AD8605, AD8606, AD8608; 1028fd.pdf -> LT1028 / LTC1028; MAX4236-MAX4237.pdf). The PDF is fetched from
web.archive.org (raw form, id_) by wb_run.py; parse_opamp_ds.py accepts it only when the PDF's own text names the part.
usage: python adi_match.py   -> <cache>/adi/match.json {base part: [snapshot url, ...]}
"""
import collections, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
CAT = os.path.join(HERE, '..', '..', 'ui', 'public', 'catalog')
AD = 'D:/BetterSPICE-temp/agents/W/cache/adi'
VEND = ('Analog Devices', 'Analog Devices (Linear Technology)', 'Maxim', 'Maxim (Analog Devices)')


def keys_of(stem):
    s = stem.lower()
    ks = set()
    prev = None
    for t in re.split(r'[_\-\s,+]+', s):
        m = re.match(r'^([a-z]{1,5})(\d{2,5})([a-z]{0,2})$', t)
        if m:
            prev = m.group(1)
            ks.add(m.group(1) + m.group(2))
            if m.group(3):
                ks.add(t)
            continue
        m = re.match(r'^(\d{2,5})([a-z]{0,2})$', t)
        if m:
            if prev:
                ks.add(prev + m.group(1))
            else:
                # Linear Technology style: 1028fd.pdf
                for p in ('lt', 'ltc', 'lt', 'lth', 'ltm'):
                    ks.add(p + m.group(1))
    return ks


def row_keys(mpn):
    b = re.sub(r'[^A-Za-z0-9]', '', mpn.split('/')[0].split('_')[0]).lower()
    m = re.match(r'^([a-z]{1,5})(\d{2,5})([a-z]{0,3})', b)
    if not m:
        return []
    out = [m.group(1) + m.group(2)]
    return out


def main():
    cdx = json.load(open(os.path.join(AD, 'cdx-analog.json')))[1:]
    idx = collections.defaultdict(list)
    for orig, ts, mt, st in cdx:
        if not orig.lower().split('?')[0].endswith('.pdf'):
            continue
        u = orig.split('?')[0]
        stem = re.sub(r'\.pdf$', '', u.rsplit('/', 1)[-1], flags=re.I)
        for k in keys_of(stem):
            idx[k].append((ts, 'https://web.archive.org/web/%sid_/%s' % (ts, u.replace(':80/', '/'))))
    rows = json.load(open(os.path.join(CAT, 'picker', 'opamps.json'), encoding='utf-8'))['rows']
    match, miss = {}, []
    for r in rows:
        if r['vendor'] not in VEND or (r.get('rating') or {}).get('vsmax') is not None:
            continue
        b = r['mpn']
        for k in row_keys(b):
            c = sorted(set(idx.get(k, [])), reverse=True)[:3]
            if c:
                match[b] = {'key': k, 'urls': [u for _, u in c]}
                break
        else:
            miss.append(b)
    uniq = {m['urls'][0] for m in match.values()}
    json.dump(match, open(os.path.join(AD, 'match.json'), 'w'), indent=0)
    print('rows matched', len(match), 'unmatched', len(miss), 'unique first-choice files', len(uniq))
    print(miss[:30])


if __name__ == '__main__':
    main()
