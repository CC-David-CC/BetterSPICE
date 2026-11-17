"""TDK Electronics (EPCOS) B824xx power inductor series datasheets -> Isat, rated current, Rmax per ordering code.

The series PDFs come from www.tdk-electronics.tdk.com/inf/30/db/ind_2008/<series>.pdf (TDK's own server for the EPCOS parts, no block; the
product.tdk.com pages refuse scripts and were not touched). One table per series: LR, tolerance, fL, then IR (or Itemp) / Isat /
Rmax / Rtyp columns and the ordering code. Definitions in the same PDF: Isat = max DC with L/L0 decrease of approx. 10 %, IR / Itemp =
max DC with 40 K temperature rise (read from the text of each document, not assumed).

Checks before a row is accepted (a failed row stays null):
  - the document's own series name is the part's (first 8 characters of the ordering code), its date is recorded;
  - the column count of the row matches the header (a split or garbled table is left out, never guessed);
  - L of the row agrees with the picker row's L (3 %);
  - Rmax (or Rtyp) agrees with the model's rs11, the second source (TDK's Micro-Cap file): Rtyp within 15 %, Rmax between 0.85 and 2.2 x.

usage: python parse_tdk.py [--cache DIR]      (writes <cache>/parsed-tdk.json)
"""
import argparse, collections, json, os, re, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
CAT = os.path.join(HERE, '..', '..', 'ui', 'public', 'catalog')
CACHE = 'D:/BetterSPICE-temp/agents/W/cache'
CODE = re.compile(r'B82\d{3}[A-Z]\d{4}[A-Z]\d{3}')


def text(path):
    out = subprocess.run(['pdftotext', '-raw', path, '-'], capture_output=True, timeout=60).stdout
    return out.decode('utf-8', 'replace')


def doc_info(t):
    d = {}
    m = re.search(r'Series/Type:\s*(\S+)', t)
    d['series'] = m.group(1) if m else None
    m = re.search(r'Date:\s*([A-Za-z]+ \d{4})', t)
    d['date'] = m.group(1) if m else None
    m = re.search(r'inductance decrease\s*\S{0,3}\s*L/L0 of approx\.\s*(\d+)\s*%', t.replace('\n', ' '), re.S) or re.search(r'L/L0\s+of approx\.\s*(\d+)\s*%', t)
    d['isat_drop'] = int(m.group(1)) if m else None
    m = re.search(r'temperature increase of\s*(?:\S{0,3}\s+)?(\d+)\s*K', t)
    d['dt'] = int(m.group(1)) if m else None
    return d


def columns(lines, i):
    """column names after fL, from the lines around the 'Ordering code' header line i"""
    k = max([j for j in range(max(0, i - 16), i) if re.search(r'Tolerance', lines[j])] or [max(0, i - 16)])
    region = ' '.join(lines[max(0, k - 3):i + 1])
    typ = bool(re.search(r'Isat,\s*typ', region))
    names = []
    if typ:
        for n in ('Isat,typ', 'Isat,min', 'Itemp,typ', 'Rmax', 'Rtyp'):
            if re.search(n.replace(',', r',\s*'), region):
                names.append(n)
    else:
        for n, pat in (('IR', r'\bIR\b'), ('Isat', r'\bIsat\b'), ('Rmax', r'\bRmax\b|\bR\s*max\b'), ('Rtyp', r'\bRtyp\b')):
            if re.search(pat, region):
                names.append(n)
    return names


def table(t):
    """{ordering code: {col: value, 'L': uH}} for the rows whose numbers fit the header"""
    lines = t.splitlines()
    res = {}
    cols = None
    for i, ln in enumerate(lines):
        if re.match(r'^\s*Ordering code', ln) and re.search(r'Tolerance', ' '.join(lines[max(0, i - 16):i + 1])):
            cols = columns(lines, i)
            continue
        m = CODE.search(ln)
        if not m or cols is None:
            continue
        head = ln[:m.start()]
        head = re.sub(r'[\u00b1\ufffd]?\s*\d+\s*%\s*(\^\s*[A-Z])?(\s*[A-Z]\b)?', ' ', head)
        nums = re.findall(r'(?<![\w.])\d+(?:[.,]\d+)?(?![\w])', head)
        if len(nums) != 2 + len(cols):
            continue
        v = [float(x.replace(',', '.')) for x in nums]
        row = {'L': v[0] * 1e-6, 'fL': v[1]}
        row.update(dict(zip(cols, v[2:])))
        res[m.group(0)] = row
    return res


def check(row, tr, rs, doc):
    if doc['series'] != row['mpn'][:8]:
        return 'series:%s' % doc['series']
    if not tr:
        return 'no-row'
    if abs(tr['L'] / row['L'] - 1) > 0.03:
        return 'L:%s/%s' % (tr['L'], row['L'])
    if not rs:
        return 'no-model-rs'
    if 'Rtyp' in tr:
        if abs(tr['Rtyp'] / rs - 1) > 0.15:
            return 'rtyp:%s/%s' % (tr['Rtyp'], rs)
    elif 'Rmax' in tr:
        if not (0.85 <= tr['Rmax'] / rs <= 2.2):
            return 'rmax:%s/%s' % (tr['Rmax'], rs)
    else:
        return 'no-r'
    if 'Isat' not in tr and 'Isat,typ' not in tr:
        return 'no-isat'
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', default=CACHE)
    ap.add_argument('--picker', default=os.path.join(CAT, 'picker', 'inductors.json'))
    a = ap.parse_args()
    rows = [r for r in json.load(open(a.picker, encoding='utf-8'))['rows'] if r['vendor'].startswith('TDK')]
    tabs, docs = {}, {}
    d = os.path.join(a.cache, 'pdf', 'tdk')
    for f in sorted(os.listdir(d)):
        if f.endswith('.pdf'):
            t = text(os.path.join(d, f))
            tabs[f[:-4]] = table(t)
            docs[f[:-4]] = doc_info(t)
    out, stat = {}, collections.Counter()
    for r in rows:
        s = r['mpn'][:8]
        if s not in tabs:
            stat['no-pdf'] += 1
            continue
        tr = tabs[s].get(r['mpn'])
        why = check(r, tr, (r['dcr'] or {}).get('typ'), docs[s])
        stat['ok' if not why else 'mismatch:' + why.split(':')[0]] += 1
        if tr:
            out[r['mpn']] = {'row': tr, 'doc': docs[s], 'status': 'ok' if not why else 'mismatch:' + why,
                             'src': {'url': 'https://www.tdk-electronics.tdk.com/inf/30/db/ind_2008/%s.pdf' % s.lower(), 'host': 'tdk-electronics.tdk.com'}}
    json.dump(out, open(os.path.join(a.cache, 'parsed-tdk.json'), 'w', encoding='utf-8'), indent=0)
    print(dict(stat))
    print({s: (len(tabs[s]), docs[s]) for s in tabs})


if __name__ == '__main__':
    main()
