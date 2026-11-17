"""Library picker data: op-amps -> ui/public/catalog/picker/opamps.json (0.8.1).

One row per catalog id (format in .claude/agent-reports/calc-081-build-brief.md). Joins
  fig     : model-figures/opamp.json (GBW, slew, Aol, Vos, Iq, swing, supply of the bench, PM, Zout: measured by `bspice models validate`)
  bench   : opamp_bench.py results (Ib, Ios, CMRR, PSRR, Vos drift, en, in, input range, Isc: measured on the vendor model with ngspice)
  rating  : TI product pages (ti_fetch.py --kind opamp): supply range, rail-to-rail; `ds` = the datasheet figures of the same page
            (Vos max, Ib max, drift, noise, CMRR typ...) next to the model's
  sim/live: model-status, model-params (live view class)
A missing figure is null, never invented. A figure that cannot be physical (LT6231 slew 20 GV/s, noise of 30 uV/rtHz, OPAx189 PSRR
0.02 dB) is set to null and named in `flags`, with the raw value in `raw`. `nm:<fig>` flags mark figures the model does not
hold (a macromodel with no offset, no temperature drift, no noise, no PSRR).

usage: python build_opamps.py [--bench DIR] [--pages DIR] [--out FILE]
"""
import argparse, glob, html, json, math, os, re, sys, time, collections

HERE = os.path.dirname(os.path.abspath(__file__))
CAT = os.path.join(HERE, '..', '..', 'ui', 'public', 'catalog')
sys.path.insert(0, HERE)
from switching import base_part

UNIT = {'V': 1, 'mV': 1e-3, 'µV': 1e-6, 'uV': 1e-6, 'nV': 1e-9, 'A': 1, 'mA': 1e-3, 'µA': 1e-6, 'uA': 1e-6, 'nA': 1e-9, 'pA': 1e-12, 'fA': 1e-15,
        'Hz': 1, 'kHz': 1e3, 'MHz': 1e6, 'GHz': 1e9, 'V/µs': 1e6, 'V/us': 1e6, 'V/ms': 1e3, 'V/ns': 1e9, 'dB': 1, 'µV/°C': 1e-6, 'uV/°C': 1e-6, 'nV√Hz': 1e-9, 'nV/√Hz': 1e-9}


def sig(x, n=5):
    if x is None or (isinstance(x, float) and not math.isfinite(x)):
        return None
    return 0 if x == 0 else float(f'{x:.{n}g}')


def shards(sub):
    out = {}
    for f in sorted(glob.glob(os.path.join(CAT, sub, 'opamp*.json'))):
        out.update(json.load(open(f, encoding='utf-8'))['models'])
    return out


def page_rows(h):
    rows = re.findall(r'<ti-multicolumn-list-row\s*>(.*?)</ti-multicolumn-list-row>', h, re.S)
    d = {}
    for r in rows:
        sp = [html.unescape(re.sub(r'\s+', ' ', s)).strip() for s in re.findall(r'<span>(.*?)</span>', r, re.S)]
        if len(sp) == 2 and sp[0] not in d:
            d[sp[0]] = sp[1]
    return d


def pick(rows, pat):
    for k, v in rows.items():
        if re.search(pat, k, re.I):
            m = re.match(r'^[-+]?\d*\.?\d+(?:e[-+]?\d+)?', v or '')
            if not m:
                continue
            u = re.findall(r'\(([^()]*)\)\s*$', k)
            return float(m.group(0)) * UNIT.get(u[-1].strip() if u else '', 1.0)
    return None


def parse_ti(h):
    r = page_rows(h)
    if not r:
        return None
    d = {}
    d['vsmax'] = pick(r, r'^Total supply voltage .*\(max\)')
    d['vsmin'] = pick(r, r'^Total supply voltage .*\(min\)')
    d['vosMax'] = pick(r, r'^Vos .*\(max\)')
    d['driftTyp'] = pick(r, r'^Offset drift')
    d['ibMax'] = pick(r, r'^Input bias current .*\(max\)')
    d['gbwTyp'] = pick(r, r'^GBW')
    d['slewTyp'] = pick(r, r'^Slew rate')
    d['iqCh'] = pick(r, r'^Iq per channel')
    d['en1k'] = pick(r, r'^Vn at 1 kHz')
    d['cmrrTyp'] = pick(r, r'^CMRR')
    rr = (r.get('Rail-to-rail') or '').lower()
    rri = rro = None
    if rr:
        rri = 'in' in rr.replace('out', '')
        rro = 'out' in rr
        if rr.strip() in ('no', 'none'):
            rri = rro = False
    return {k: sig(v, 4) for k, v in d.items() if v is not None}, rri, rro


def main():
    global CAT
    ap = argparse.ArgumentParser()
    ap.add_argument('--catalog', default=CAT)
    ap.add_argument('--bench', default='D:/BetterSPICE-temp/agents/E/opbench')
    ap.add_argument('--pages', default='D:/BetterSPICE-temp/agents/E/ti-cache-opamp')
    ap.add_argument('--out')
    ap.add_argument('--retry', default='D:/BetterSPICE-temp/agents/W/cache/ti', help='ti_retry.py cache: pages of the shorter names (alias.json: base part -> [E|W, page name])')
    a = ap.parse_args()
    CAT = a.catalog
    out = a.out or os.path.join(CAT, 'picker', 'opamps.json')
    ents = json.load(open(os.path.join(CAT, 'models-opamp.json'), encoding='utf-8'))
    figs = json.load(open(os.path.join(CAT, 'model-figures', 'opamp.json'), encoding='utf-8'))['models']
    S, P = shards('model-status'), shards('model-params')
    pages = {}
    via = {}
    af = os.path.join(a.retry, 'alias.json')
    alias = json.load(open(af)) if os.path.exists(af) else {}
    dp = os.path.join(os.path.dirname(a.retry.rstrip('/')), 'parsed-opamp-ds.json')
    dsx = json.load(open(dp)) if os.path.exists(dp) else {}
    rows = []
    stat = collections.Counter()
    for e in ents:
        i = e['id']
        fg = figs.get(i) or {}
        fig = {k: sig(fg.get(k)) for k in ('gbw', 'slew', 'a0_db', 'vos', 'iq', 'vout_max', 'vout_min', 'vs', 'pm', 'zout')}
        st = S.get(i) or {}
        pr = P.get(i) or {}
        sim = 'pspice' if (st.get('sim') == 'pspice' or st.get('engine') == 'pspice') else {'works': 'runs', 'converted': 'converted'}.get(st.get('s'), 'broken')
        live = {'approx': 'approx', 'exact': 'exact'}.get(pr.get('class'), 'none')
        fe = st.get('fit_err')
        r = {'id': i, 'mpn': e['mpn'], 'vendor': e.get('manufacturer'), 'fig': fig, 'bench': None, 'rating': None, 'sim': sim, 'live': live, 'fitErr': sig(fe) if isinstance(fe, (int, float)) else None, 'flags': []}
        flags, raw = r['flags'], {}
        # the bench
        bp = os.path.join(a.bench, i + '.json')
        if os.path.exists(bp):
            b = json.load(open(bp))
            if b.get('ok'):
                bn = {k: sig(b.get(k), 4) for k in ('ib', 'ios', 'cmrr', 'psrr', 'drift', 'en1k', 'en10', 'in1k', 'vcmLo', 'vcmHi', 'isc', 'ib125')}
                bn['noiseSrc'] = b.get('noiseSrc')
                # figures that cannot be physical go out as null with a flag ("not physical in the model"), the raw value in `raw`
                def drop(keys, flag):
                    for k in keys:
                        if bn.get(k) is not None:
                            raw[k] = bn[k]
                            bn[k] = None
                    flags.append(flag)
                en = bn['en1k']
                linear = re.search(r'(^|/)(linear\.lib|lt\.lib|ltc[^/]*\.lib|opltc[^/]*\.lib|ltc_[^/]*|lt\d+\.boyle)$', e['file'], re.I) is not None
                if en is not None and (en > 1e-6 or en < 0.3e-9):
                    drop(['en1k', 'en10', 'in1k'], 'noise')
                elif en is not None and linear:
                    # the Linear Technology macromodels of this library carry a generic noise source (one value for dozens of parts:
                    # LT1028 and LT1124 both 40.7 nV, LT1126 61.9 nV against a datasheet 2.7 nV)
                    drop(['en1k', 'en10', 'in1k'], 'noise-generic')
                elif bn['en10'] is not None and bn['en10'] > 1e-5:
                    drop(['en10'], 'noise10')
                if bn['in1k'] is not None and not (1e-15 <= bn['in1k'] <= 1e-10):
                    drop(['in1k'], 'in')
                if bn['psrr'] is not None and (bn['psrr'] < 20 or bn['psrr'] > 160):
                    drop(['psrr'], 'psrr')
                if bn['cmrr'] is not None and (bn['cmrr'] < 20 or bn['cmrr'] > 160):
                    drop(['cmrr'], 'cmrr')
                if bn['ib'] is not None and bn['ib'] > 50e-6:
                    drop(['ib', 'ios', 'ib125'], 'ib')
                # figures the model does not hold (macromodels without them)
                v = fig.get('vos')
                if v is not None and abs(v) < 20e-6:
                    flags.append('nm:vos')
                if bn['drift'] is not None and bn['drift'] < 0.05e-6:
                    flags.append('nm:drift')
                if bn['psrr'] is None and 'psrr' not in flags:
                    flags.append('nm:psrr')
                r['bench'] = bn
                stat['bench'] += 1
            else:
                stat['bench_err'] += 1
                flags.append('bench-not-run' if 'not retried' in b.get('err', '') else ('ngspice-internal-check' if 'internal check' in b.get('err', '') else 'bench-failed'))
        sl = fig.get('slew')
        if sl is not None and sl >= 1e10:
            raw['slew'] = sl
            fig['slew'] = None
            flags.append('slew')
        # the datasheet side: TI product pages
        if (e.get('manufacturer') or '').startswith('Texas'):
            bp2 = base_part(e['mpn'])
            if bp2 not in pages:
                fp = os.path.join(a.pages, bp2 + '.html')
                pages[bp2] = parse_ti(open(fp, encoding='utf-8', errors='replace').read()) if os.path.exists(fp) else None
                if pages[bp2] is None and alias.get(bp2):
                    # agent W: the page of the shorter name (INA241A2 -> INA241A, OPA27MB -> OPA27): the family page, ratings are family facts
                    who, nm = alias[bp2]
                    fp = os.path.join(a.pages if who == 'E' else a.retry, nm + '.html')
                    if os.path.exists(fp):
                        pages[bp2] = parse_ti(open(fp, encoding='utf-8', errors='replace').read())
                        via[bp2] = nm
            pg = pages[bp2]
            if pg:
                ds, rri, rro = pg
                if ds and (ds.get('vsmax') is not None or rri is not None):
                    r['ds'] = ds
                    r['rating'] = {'vsmax': ds.get('vsmax'), 'rri': rri, 'rro': rro, 'src': 'd'}
                    if bp2 in via and via[bp2] != bp2:
                        r['rating']['via'] = via[bp2]
                    if ds.get('vsmin') is not None:
                        r['rating']['vsmin'] = ds['vsmin']
                    stat['rating'] += 1
        if r['rating'] is None and e['mpn'] in dsx:
            # ADI / Linear / Maxim: the archived copy of the official datasheet (parse_opamp_ds.py: the PDF names the part; its document id and revision are kept)
            x = dsx[e['mpn']]
            if x.get('vsmax') is not None or x.get('rri') is not None or x.get('rro') is not None:
                r['rating'] = {'vsmax': x.get('vsmax'), 'rri': x.get('rri'), 'rro': x.get('rro'), 'src': 'd', 'vsKind': x.get('vsKind'),
                               'doc': x.get('doc'), 'rev': x.get('rev'), 'url': x.get('url'), 'via': 'archive.org copy of the official datasheet'}
                stat['rating-adi'] += 1
        if e['mpn'] in ('MCP6292', 'TSV912'):
            # TI's pin-compatible replacement files: 26 lines differ from tlv9062.lib, the bench gives the TLV9062's Vos and en to 4 digits
            flags.append('tlv9062-core')
        if raw:
            r['raw'] = raw
        r['flags'] = sorted(set(flags))
        if not r['flags']:
            r.pop('flags')
        rows.append(r)
    # models filed under another part number: the catalog entries of TI's pin-compatible replacement files hold the TLV9062 model
    rows.sort(key=lambda r: ((r['vendor'] or ''), r['mpn']))
    doc = {'generated': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
           'about': 'Op-amps of the model library for the calculators (tools/picker/build_opamps.py). fig: model-figures, bench: measured on the vendor model with ngspice at +-fig.vs '
                    '(ib, ios in A, cmrr, psrr in dB, drift in V/degC, en in V/rtHz, in in A/rtHz, vcmLo / vcmHi = headroom of the input range to the rails in V, negative = beyond the rail, isc in A), '
                    'rating: ti.com product page (vsmax is the total supply voltage), ds: datasheet figures of the same page. A missing figure is null.',
           'count': len(rows), 'rows': rows}
    os.makedirs(os.path.dirname(out), exist_ok=True)
    json.dump(doc, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(len(rows), 'rows', dict(stat), os.path.getsize(out), 'bytes')
    print(collections.Counter(f for r in rows for f in r.get('flags', [])))


if __name__ == '__main__':
    main()
