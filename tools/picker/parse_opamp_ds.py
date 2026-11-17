"""Supply range and rail-to-rail of ADI / Linear / Maxim op-amps from the archived official datasheet PDFs (0.8.1, agent W).

Input: <cache>/adi/match.json (adi_match.py) and the PDFs wb_run.py fetched into <cache>/pdf/adi/. Output: <cache>/parsed-opamp-ds.json
{row mpn: {vsmax, vsKind, rri, rro, doc, rev, url, why}}.
Accepted for a row only when the PDF's own first pages name the part (the core part number, hyphens ignored): the document identifies itself
as the official datasheet for it. vsmax = the total supply voltage (V+ to V-) the operating range allows: the upper end of a stated supply
range ("+2.2 V to +-18 V" is 36 V; "+-5 V to +-15 V" is 30 V; "5 V to 36 V" is 36 V), vsKind 'operating'; when the pages state no range, the
absolute-maximum supply ('absmax', a larger number than the operating limit) is NOT used: vsmax stays null. rri / rro true only where the
text says rail-to-rail input / output (output alone: rri stays null); no statement is null, never false.
usage: python parse_opamp_ds.py
"""
import json, os, re, subprocess, sys, collections

CACHE = 'D:/BetterSPICE-temp/agents/W/cache'
PM = '[\u00b1\ufffd]'


def text(p, last=4):
    out = subprocess.run(['pdftotext', '-f', '1', '-l', str(last), '-raw', p, '-'], capture_output=True, timeout=90).stdout
    return out.decode('utf-8', 'replace')


def num(s):
    return float(s.replace(',', '.'))


def supply(t):
    """total supply voltage upper limit from a stated range, or None"""
    best = None
    for m in re.finditer(r'(?:supply|power[- ]supply)[^\n.]{0,50}?(?:range|operation|voltage)[^\n]{0,40}?(' + PM + r'|\+)?\s*(\d+(?:\.\d+)?)\s*V\s*(?:to|-|\u2013)\s*(' + PM + r'|\+)?\s*(\d+(?:\.\d+)?)\s*V', t, re.I):
        lo_pm, lo, hi_pm, hi = m.group(1), num(m.group(2)), m.group(3), num(m.group(4))
        if hi < lo or hi > 100:
            continue
        v = 2 * hi if (hi_pm and re.match(PM, hi_pm)) else hi
        best = max(best or 0, v)
    if best is None:
        # the specification table: POWER SUPPLY / Operating Range / Supply Voltage Range rows, numbers up to the unit V
        for ln in t.split('\n'):
            mm = re.match(r'^\s*(?:POWER SUPPLY\s*)?(Rated Performance|Operating(?: Supply)?(?: Voltage)?(?: Range)?|Supply Voltage(?: Range)?|Power Supply Range|Supply Range|Voltage Range)\b(.*)$', ln)
            if not mm or mm.group(1) == 'Rated Performance' or not re.search(r'\bV\b', mm.group(2)):
                continue
            toks = re.findall('(' + PM + r'|\+)?\s*(\d+(?:\.\d+)?)', mm.group(2).split(' V')[0] + ' ')
            vals = [(bool(pm and re.match(PM, pm)), num(n)) for pm, n in toks if 0.8 <= num(n) <= 100]
            if vals:
                dual = any(d for d, _ in vals)
                v = max(n for _, n in vals)
                best = max(best or 0, 2 * v if dual else v)
    return best


def rail(t):
    t = re.sub(r'\s+', ' ', t)
    rri = rro = None
    if re.search(r'rail[- ]to[- ]rail (?:input|inputs)(?: (?:and|/|or) (?:output|outputs))?|rail[- ]to[- ]rail input/output|rail[- ]to[- ]rail (?:i/o|inputs? and outputs?)|input and output rail[- ]to[- ]rail', t, re.I):
        rri = True
        if re.search(r'rail[- ]to[- ]rail (?:input|inputs)(?: and| /|/| or) (?:output|outputs)|input/output|i/o|inputs? and outputs?|input and output', t, re.I):
            rro = True
    if re.search(r'rail[- ]to[- ]rail (?:output|outputs)', t, re.I):
        rro = True
    if rri is None and rro is None and re.search(r'rail[- ]to[- ]rail', t, re.I):
        pass
    return rri, rro


def core(mpn):
    b = re.sub(r'[^A-Za-z0-9]', '', mpn.split('/')[0].split('_')[0]).upper()
    m = re.match(r'^([A-Z]{1,5}\d{2,5})', b)
    return m.group(1) if m else None


def main():
    match = json.load(open(os.path.join(CACHE, 'adi', 'match.json')))
    idx = {}
    p = os.path.join(CACHE, 'index-adi.jsonl')
    if os.path.exists(p):
        for ln in open(p, encoding='utf-8'):
            d = json.loads(ln)
            idx[d['key']] = d
    cache, out, stat = {}, {}, collections.Counter()
    for mpn, d in sorted(match.items()):
        fn = re.sub(r'[^A-Za-z0-9._+-]', '_', d['urls'][0].split('/')[-1])[:120]
        f = os.path.join(CACHE, 'pdf', 'adi', fn)
        if not os.path.exists(f):
            stat['no-pdf'] += 1
            continue
        if fn not in cache:
            t = text(f)
            first = re.sub(r'[^A-Za-z0-9]', '', text(f, 2)).upper()
            m = re.search(r'Rev\.\s*([A-Z0-9]+)', t)
            cache[fn] = (t, first, m.group(1) if m else None)
        t, first, rev = cache[fn]
        c = core(mpn)
        if not c or c not in first:
            stat['part-not-named'] += 1
            continue
        vs = supply(t[:20000])
        rri, rro = rail(t[:6000])
        out[mpn] = {'vsmax': vs, 'vsKind': 'operating' if vs else None, 'rri': rri, 'rro': rro, 'doc': fn[:-4], 'rev': rev, 'url': (idx.get(fn) or {}).get('final')}
        stat['ok' if vs or rri or rro else 'no-figure'] += 1
        if vs:
            stat['vsmax'] += 1
        if rri or rro:
            stat['rr'] += 1
    json.dump(out, open(os.path.join(CACHE, 'parsed-opamp-ds.json'), 'w'), indent=0)
    print(dict(stat))


if __name__ == '__main__':
    main()
