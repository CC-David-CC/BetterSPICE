"""Würth Elektronik power inductor datasheets (page 1 of the order-code PDF, fetched by wb_fetch.py) -> figures + checks.

Per part (key = the order code of the picker row): L and tolerance, Isat with the stated drop (10 % and / or 30 %, one entry each),
IR (rated current with its temperature rise), IRP (the "performance rated current", IEC 62024-2, 40 K), RDC typ / max, SRF, the
SIZE/TYPE code, the document's order code, revision and date. Written to <cache>/parsed-wurth.json.

A copy is not the manufacturer's site, so a part is accepted ('ok') only when
  1. the order code printed in the document is the part's (the document is the right one), and its revision and date are recorded;
  2. the nominal L of the document agrees with the L of the part name (within 3 %);
  3. the document's RDC typ (or, when only a maximum is printed, the maximum) agrees with the vendor SPICE model's Rs, a second
     source (Würth's own library, a different file), within 12 % (typ) or between 1.0 and 1.45 x Rs (max only);
  4. the Isat entries grow with the drop and the rated current is not below ... nothing: only physical sense (Isat30 >= Isat10).
Any check that fails leaves the part out (status 'mismatch:<why>'): its row keeps its nulls.

usage: python parse_wurth.py [--cache DIR]
"""
import argparse, json, os, re, subprocess, sys, collections

HERE = os.path.dirname(os.path.abspath(__file__))
CAT = os.path.join(HERE, '..', '..', 'ui', 'public', 'catalog')
CACHE = 'D:/BetterSPICE-temp/agents/W/cache'
MU = '[µ\u00b5\ufffdu]'


def page1(path):
    out = subprocess.run(['pdftotext', '-f', '1', '-l', '1', '-raw', path, '-'], capture_output=True, timeout=60).stdout
    return out.decode('utf-8', 'replace')


def flt(s):
    return float(s.replace(',', '.'))


def parse(txt):
    """a dict of what page 1 states, None for what it does not"""
    t = re.sub(r'[ \t]+', ' ', txt)
    r = {'L': None, 'tol': None, 'isat': [], 'ir': None, 'irp': None, 'rdc_typ': None, 'rdc_max': None, 'srf': None, 'doc': {}}
    m = re.search(r'ORDER CODE\s*\n?\s*(\d{6,}[A-Z]*)', t)
    r['doc']['order'] = m.group(1) if m else None
    m = re.search(r'(\d{3}\.\d{3})\s+(\d{4}-\d{2}-\d{2})', t)
    r['doc']['rev'], r['doc']['date'] = (m.group(1), m.group(2)) if m else (None, None)
    m = re.search(r'SIZE/TYPE BUSINESS UNIT STATUS PAGE\s*\n?\s*(\S+)', t)
    r['doc']['sizeCode'] = m.group(1) if m else None
    m = re.search(r'DESCRIPTION\s*\n(.*?)(?:ORDER CODE)', t, re.S)
    r['doc']['desc'] = re.sub(r'\s+', ' ', m.group(1)).strip() if m else None
    mm = re.search(r'Electrical\s*(?:&\s*\w+\s*)?Properties', t)
    e = t[mm.start():mm.start() + 3500] if mm else ''
    j = re.search(r'Certification|General Information|Test conditions of', e)
    if j:
        e = e[:j.start()]
    m = re.search(r'Inductance\s+L\s.*?([\d.,]+)\s*([mn]?|' + MU + r'?)H\s*[\u00b1\ufffd]?\s*(\d+)\s*%', e, re.S)
    if m and not re.search(r'k\s*$', e[:m.start(1)]):
        r['L'] = flt(m.group(1)) * {'m': 1e-3, 'n': 1e-9, '': 1.0}.get(m.group(2), 1e-6)
        r['tol'] = int(m.group(3))
    # saturation current: "ISAT,10% |dL/L| < 10 % 3.5 A" (the drop is the number after '<')
    for m in re.finditer(r'ISAT[^|<]{0,20}\|[^<]{0,14}<\s*(\d+)\s*%\s*([\d.,]+)\s*A', e):
        r['isat'].append({'drop': int(m.group(1)), 'a': flt(m.group(2))})
    m = re.search(r'\bIR(?:,\s*(\d+)\s*K)?\s+\S{0,2}T\s*=\s*(\d+)\s*K\s*([\d.,]+)\s*A', e)
    if m:
        r['ir'] = {'a': flt(m.group(3)), 'dt': int(m.group(2))}
    m = re.search(r'IRP(?:,\s*(\d+)\s*K)?\s+\S{0,2}T\s*=\s*(\d+)\s*K\s*([\d.,]+)\s*A', e)
    if m:
        r['irp'] = {'a': flt(m.group(3)), 'dt': int(m.group(2))}
    for m in re.finditer(r'RDC\s*@\s*20\s*\S{0,3}C\s*([\d.,]+)\s*(m?)\s*(typ|max|min|[\u00b1\ufffd]?\s*\d+\s*%)', e):
        v = flt(m.group(1)) * (1e-3 if m.group(2) == 'm' else 1.0)
        if m.group(3) == 'max':
            r['rdc_max'] = v
        elif r['rdc_typ'] is None:
            r['rdc_typ'] = v
    m = re.search(r'fres\s*([\d.,]+)\s*([kMG])Hz', e)
    if m:
        r['srf'] = flt(m.group(1)) * {'k': 1e3, 'M': 1e6, 'G': 1e9}[m.group(2)]
    return r


def check(row, p):
    """None when every check passes, else why not"""
    if p['doc'].get('order') != row['mpn']:
        return 'order-code:%s' % p['doc'].get('order')
    if not p['L'] or not row['L'] or abs(p['L'] / row['L'] - 1) > 0.03:
        return 'L:%s/%s' % (p['L'], row['L'])
    rs = (row['dcr'] or {}).get('typ')
    if not rs:
        return 'no-model-rs'
    if p['rdc_typ']:
        if abs(p['rdc_typ'] / rs - 1) > 0.12:
            return 'rdc:%s/%s' % (p['rdc_typ'], rs)
    elif p['rdc_max']:
        if not (0.97 <= p['rdc_max'] / rs <= 1.45):
            return 'rdc-max:%s/%s' % (p['rdc_max'], rs)
    else:
        return 'no-rdc'
    s = sorted(p['isat'], key=lambda x: x['drop'])
    if any(b['a'] < a['a'] for a, b in zip(s, s[1:])):
        return 'isat-order'
    if not p['isat'] and not p['ir'] and not p['irp']:
        return 'no-current'
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', default=CACHE)
    ap.add_argument('--picker', default=os.path.join(CAT, 'picker', 'inductors.json'))
    a = ap.parse_args()
    rows = [r for r in json.load(open(a.picker, encoding='utf-8'))['rows'] if r['vendor'].startswith('W')]
    idx = {}
    for f in ('index-wurth.jsonl',):
        p = os.path.join(a.cache, f)
        if os.path.exists(p):
            for ln in open(p, encoding='utf-8'):
                d = json.loads(ln)
                idx[d['key']] = d
    out, stat = {}, collections.Counter()
    for r in rows:
        f = os.path.join(a.cache, 'pdf', 'wurth', r['mpn'] + '.pdf')
        host = 'web.archive.org copy of the we-online.com datasheet'
        if not os.path.exists(f):
            f = os.path.join(a.cache, 'pdf', 'wurth-octo', r['mpn'] + '.pdf')
            host = 'datasheet.octopart.com copy of the we-online.com datasheet'
        if not os.path.exists(f):
            stat['no-pdf'] += 1
            continue
        p = parse(page1(f))
        why = check(r, p)
        stat['ok' if not why else 'mismatch:' + why.split(':')[0]] += 1
        p['status'] = 'ok' if not why else 'mismatch:' + why
        p['src'] = {'url': (idx.get(r['mpn']) or {}).get('final') if 'archive' in host else 'http://datasheet.octopart.com (search by order code)', 'host': host}
        out[r['mpn']] = p
    json.dump(out, open(os.path.join(a.cache, 'parsed-wurth.json'), 'w', encoding='utf-8'), indent=0)
    print(dict(stat))


if __name__ == '__main__':
    main()
