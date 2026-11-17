"""Library picker data: switching regulators -> ui/public/catalog/picker/regulators.json (0.8.1).

One row per catalog id (format in .claude/agent-reports/calc-081-build-brief.md). Switchers only: the catalog's regulator kind
holds about 890 linear regulators as well, they are not listed. Sources:
  model header (TI WEBENCH files): Part, Model Type (TRANSIENT / AVERAGE), EVM, Datasheet id, Topologies Supported   -> src h
  catalog pin list: COMP (external compensation), RT / FREQ (resistor-set fs), SS / TR (soft-start pin), ILIM, drivers (controller) -> src h
  ti.com product page (fetched by ti_fetch.py): topology, Vin, Vout, Iout, switch current limit, control mode, Rds(on) and
         switching frequency from the feature bullets, reference voltage, package                                     -> src d
A figure no source holds is null (the picker shows "not in catalog"), never a guess.

usage: python build_regulators.py [--cache DIR] [--out FILE]
"""
import argparse, glob, html, json, os, re, sys, time, collections

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from switching import switching_part, base_part

CAT = os.path.join(HERE, '..', '..', 'ui', 'public', 'catalog')
MODELS = os.environ.get('BSPICE_MODELS', 'D:/BetterSPICETest/models')
ROOTS = {'raw': MODELS + '/library/raw/', 'rawfix': MODELS + '/library/raw-fix/', 'kicad': MODELS + '/sources/models/KiCad-Spice-Library/Models/',
         'ltspice': os.path.join(os.environ.get('LOCALAPPDATA', ''), 'LTspice', 'lib').replace(chr(92), '/') + '/'}
DRIVER_PINS = {'ho', 'lo', 'gate', 'hdrv', 'ldrv', 'drvh', 'drvl', 'gd', 'hg', 'lg', 'dh', 'dl', 'tg', 'bg', 'drv', 'dr', 'hdr', 'ldr', 'gh', 'gl', 'outh', 'outl', 'hside', 'lside', 'out1h'}


def norm(p):
    return re.sub(r'[^a-z0-9]', '', p.lower())


def sig(x, n=5):
    return None if x is None else (0 if x == 0 else float(f'{x:.{n}g}'))


def hz(v, u):
    return float(v) * (1e3 if u.lower() == 'k' else 1e6)


def load_shards(sub, pre):
    out = {}
    for f in sorted(glob.glob(os.path.join(CAT, sub, pre + '*.json'))):
        out.update(json.load(open(f, encoding='utf-8'))['models'])
    return out


# ---------------------------------------------------------------- the ti.com page
def page_rows(h):
    rows = re.findall(r'<ti-multicolumn-list-row\s*>(.*?)</ti-multicolumn-list-row>', h, re.S)
    d = {}
    for r in rows:
        sp = [html.unescape(re.sub(r'\s+', ' ', s)).strip() for s in re.findall(r'<span>(.*?)</span>', r, re.S)]
        if len(sp) == 2 and sp[0] not in d:
            d[sp[0]] = sp[1]
    return d


def page_text(h):
    t = re.sub(r'<script.*?</script>|<style.*?</style>', '', h, flags=re.S)
    return html.unescape(re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', t)))


def bullets(t):
    """the feature bullets: the text after the package area line, up to the WEBENCH line"""
    m = re.search(r'mm²\s*\([^)]*\)', t)
    if not m:
        return ''
    s = t[m.end():m.end() + 2500]
    e = re.search(r'Create a custom design|WEBENCH', s)
    return s[:e.start()] if e else s[:1500]


def topo_of(s):
    """topology words -> the calculator's topologies, first one primary"""
    s = (s or '').lower()
    out = []
    for m in re.finditer(r'buck-boost|buck/boost|buck boost|4-switch|inverting|sepic|boost|buck|step-down|step-up', s):
        w = m.group(0)
        t = {'buck-boost': 'buckboost', 'buck/boost': 'buckboost', 'buck boost': 'buckboost', '4-switch': 'buckboost', 'inverting': 'inv', 'sepic': 'sepic',
             'boost': 'boost', 'buck': 'buck', 'step-down': 'buck', 'step-up': 'boost'}[w]
        if t not in out:
            out.append(t)
    if 'inverting' in s and 'buckboost' in out and 'inv' not in out:
        out.append('inv')
    return out


def ctl_of(s):
    s = (s or '').lower()
    if re.search(r'on-time|cot|d-cap|emulated|hysteretic|ripple', s):
        return 'hyst' if 'hysteretic' in s else 'cot'
    if 'current' in s:
        return 'pcm'
    if 'voltage' in s:
        return 'vm'
    return ''


def parse_page(h):
    rows = page_rows(h)
    t = page_text(h)
    b = bullets(t)
    f = {}

    def num(k):
        m = re.match(r'^[-+]?\d*\.?\d+', rows.get(k, '') or '')
        return float(m.group(0)) if m else None
    f['topos'] = topo_of(rows.get('Topology'))
    f['iout'] = num('Iout (max) (A)')
    f['vin'] = [num('Vin (min) (V)'), num('Vin (max) (V)')]
    f['vout'] = [num('Vout (min) (V)'), num('Vout (max) (V)')]
    f['ilim'] = num('Switch current limit (typ) (A)')
    f['ctl'] = ctl_of(rows.get('Control mode'))
    feat = (rows.get('Features') or '').lower()
    f['sync'] = bool(re.search(r'(?<!non)(?<!non-)synchronous', feat + ' ' + (rows.get('Topology') or '').lower()))
    f['ssPin'] = 'adjustable soft' in feat or 'soft-start pin' in feat
    f['iq'] = num('Iq (typ) (A)')
    # Rds(on): "Integrated 26 mΩ and 19 mΩ MOSFETs", "7-mΩ high-side and 4.3-mΩ low-side FET switches", "32-mΩ Integrated FET Switches"
    rds = None
    M = r'm(?:Ω||(?=\s))'
    par = r'(?:\s*\([^)]{0,30}\))?'
    m = re.search(r'(\d+(?:\.\d+)?)\s*-?\s*' + M + par + r'(?:\s*(?:high-side|HS|high side|top))?\s*(?:and|/|,|&)\s*(\d+(?:\.\d+)?)\s*-?\s*' + M, b, re.I)
    if m:
        rds = [float(m.group(1)) * 1e-3, float(m.group(2)) * 1e-3]
    else:
        m = re.search(r'(\d+(?:\.\d+)?)\s*-?\s*' + M + par + r'\s*(?:[\w-]+\s+){0,3}?(FET|MOSFET|switch|power switch)', b, re.I)
        if m:
            v = float(m.group(1)) * 1e-3
            rds = [v, v] if re.search(r'switches|MOSFETs|FETs|Two', b[max(0, m.start() - 6):m.end() + 12], re.I) else [v, None]
    f['rds'] = rds
    # switching frequency: a range "(500 kHz to 1.5 MHz)" / "200-kHz to 1.6-MHz Switching Frequency", or one fixed value
    fs = fx = None
    for m in re.finditer(r'(\d+(?:\.\d+)?)\s*-?\s*(k|M)Hz\s*(?:to|-|–|and)\s*(\d+(?:\.\d+)?)\s*-?\s*(k|M)Hz', b, re.I):
        ctx = b[max(0, m.start() - 70):m.end() + 70].lower()
        if 'frequen' in ctx or 'switch' in ctx or 'oscillat' in ctx or 'sync' in ctx:
            fs = [hz(m.group(1), m.group(2)), hz(m.group(3), m.group(4))]
            break
    if fs is None:
        cands = []
        for m in re.finditer(r'(\d+(?:\.\d+)?)\s*-?\s*(k|M)Hz', b, re.I):
            ctx = b[max(0, m.start() - 40):m.end() + 40].lower()
            if re.search(r'switching|fixed|frequency|oscillator|operation', ctx) and 'sync' not in ctx[:40]:
                cands.append(hz(m.group(1), m.group(2)))
        # one value only: a page of a family with several fixed frequencies (TPS54283 300 kHz, TPS54286 600 kHz) gives none
        family = re.search(r'[A-Z]{2,}\d{3,}[A-Z]*\s*:\s*\d+(?:\.\d+)?\s*-?\s*[kM]Hz', b)
        if cands and len(set(cands)) == 1 and not family:
            fx = cands[0]
            fs = [fx, fx]
    # a switcher above 10 MHz or below 1 kHz is a misread (units): no value, flagged
    f['fsSuspect'] = bool(fs and (fs[1] > 1e7 or fs[0] < 1e3))
    if f['fsSuspect']:
        fs, fx = None, None
    f['fs'], f['fsFixed'] = fs, fx
    # a switch current figure in the bullets, when the table has none ("6-A Switch", "5-A MOSFET")
    if f['ilim'] is None:
        m = re.search(r'(\d+(?:\.\d+)?)\s*-?\s*A\s*(?:peak\s*)?(?:switch|FET|MOSFET|power switch|current limit)', b, re.I)
        if m:
            f['ilim'] = float(m.group(1))
            f['ilimFrom'] = 'bullet'
    m = re.search(r'minimum on-?time[^0-9]{0,25}(\d+(?:\.\d+)?)\s*ns', t, re.I)
    f['ton'] = float(m.group(1)) * 1e-9 if m else None
    # reference / feedback voltage: "0.8 V ±1% Voltage Reference", "1.5% voltage reference ... 0.6-V", "Feedback voltage of 0.6 V", "VFB = 0.8 V"
    f['vref'] = None
    f['vrefSrc'] = None
    pats = [r'(\d+(?:\.\d+)?)\s*-?\s*V\s*(?:±\s*\d+(?:\.\d+)?\s*%\s*)?(?:(?:internal|precision|feedback|voltage|system|bandgap|accurate)\s+)*(?:reference|feedback)(?!\s+design)',
            r'(?:reference|feedback)\s+voltage[^0-9.]{0,40}(\d+(?:\.\d+)?)\s*-?\s*V',
            r'V\s?FB[^0-9.]{0,20}(\d+(?:\.\d+)?)\s*-?\s*V',
            r'(?:reference|feedback)[^.]{0,30}?(\d+(?:\.\d+)?)\s*-?\s*V\s*(?:±|\+/-)']
    for src, txt in (('d', b), ('d', t)):
        for pt in pats:
            for m in re.finditer(pt, txt, re.I):
                v = float(m.group(1))
                if 0.3 <= v <= 5.0:
                    f['vref'], f['vrefSrc'] = v, src
                    break
            if f['vref'] is not None:
                break
        if f['vref'] is not None:
            break
    # an adjustable buck regulates its feedback pin at the reference: the lowest output voltage of the table is that reference
    if f['vref'] is None and 'buck' in (f['topos'] or [''])[:1] and f['vout'][0] is not None and 0.3 <= f['vout'][0] <= 1.5:
        f['vref'], f['vrefSrc'] = f['vout'][0], 'a'
    m = re.search(r'([A-Z]{2,8}[A-Z0-9 -]{0,10}\([A-Z0-9]+\)\s*\d+)', t[:t.find('mm²')] if 'mm²' in t else t)
    f['pkg'] = m.group(1).strip()[-40:] if m else None
    f['_title'] = (re.search(r'<title>(.*?)</title>', h, re.S).group(1).strip() if re.search(r'<title>', h) else '')
    return f


# ---------------------------------------------------------------- the model header
def header_of(e):
    try:
        L = open(ROOTS[e.get('source', 'raw')] + e['file'], encoding='latin-1').read().splitlines()[:60]
    except OSError:
        return {}
    h = {}
    for ln in L:
        m = re.match(r'\s*\**\s*(Part|Model Type|EVM Order Number|Datasheet|Topologies Supported)\s*:\s*(.*)', ln)
        if m:
            h.setdefault(m.group(1), m.group(2).strip())
    return h


def sim_of(st):
    if not st:
        return 'broken'
    if st.get('sim') == 'pspice' or st.get('engine') == 'pspice':
        return 'pspice'
    return {'works': 'runs', 'converted': 'converted'}.get(st.get('s'), 'broken')


def main():
    global CAT
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', default='D:/BetterSPICE-temp/agents/E/ti-cache')
    ap.add_argument('--catalog', default=CAT)
    ap.add_argument('--out')
    a = ap.parse_args()
    CAT = a.catalog
    out = a.out or os.path.join(CAT, 'picker', 'regulators.json')
    ents = json.load(open(os.path.join(CAT, 'models-regulator.json'), encoding='utf-8'))
    S = load_shards('model-status', 'regulator')
    pages = {}
    rows = []
    stat = collections.Counter()
    for e in ents:
        if not (e.get('manufacturer') or '').startswith('Texas'):
            continue
        if not switching_part(e['mpn'], e['mpn'], e['pins']):
            continue
        bp = base_part(e['mpn'])
        if bp not in pages:
            fp = os.path.join(a.cache, bp + '.html')
            pages[bp] = parse_page(open(fp, encoding='utf-8', errors='replace').read()) if os.path.exists(fp) else None
        pg = pages[bp]
        hd = header_of(e)
        pins = [norm(p).rstrip('0123456789') for p in e['pins']]
        has = lambda *k: any(x in pins for x in k)
        topos = (pg or {}).get('topos') or topo_of(hd.get('Topologies Supported'))
        tsrc = 'd' if (pg or {}).get('topos') else 'h'
        if not topos:
            stat['skip_no_topology'] += 1
            continue
        if re.search(r'SEPIC', e['mpn'], re.I) and 'sepic' in topos or re.search(r'SEPIC', e['mpn'], re.I):
            topos = ['sepic'] + [t for t in topos if t != 'sepic']
        kind = 'ctrl' if any(p in DRIVER_PINS for p in pins) and not (pg and pg.get('rds')) else 'conv'
        if pg and re.search(r'controller', pg.get('_title', ''), re.I):
            kind = 'ctrl'
        r = {'id': e['id'], 'mpn': e['mpn'], 'vendor': 'Texas Instruments', 'kind': kind, 'topo': topos[0]}
        src = {'topo': tsrc}
        if len(topos) > 1:
            r['topos'] = topos
        g = pg or {}
        r['sync'] = g.get('sync') if pg else None
        r['vin'] = g.get('vin') if g.get('vin') and g['vin'][0] is not None and g['vin'][1] is not None else None
        r['vout'] = g.get('vout') if g.get('vout') and g['vout'][0] is not None and g['vout'][1] is not None else None
        r['iout'] = g.get('iout')
        r['ilim'] = g.get('ilim')
        r['ilimProg'] = has('ilim', 'ilimit', 'rilim', 'ilimadj')
        r['fs'] = g.get('fs')
        r['fsFixed'] = g.get('fsFixed')
        r['ctl'] = g.get('ctl', '')
        r['rds'] = g.get('rds')
        r['ton'] = g.get('ton')
        r['toff'] = None
        r['comp'] = 'ext' if has('comp', 'vc', 'compensation') else 'int'
        r['ss'] = 'pin' if has('ss', 'sstr', 'tr', 'sstrk', 'css', 'cssoft', 'soft') else ('fixed' if pg else None)
        r['vref'] = g.get('vref')
        r['pkg'] = g.get('pkg')
        if g.get('fsSuspect'):
            r['flags'] = ['fs-suspect']
        r['rtPin'] = has('rt', 'rtclk', 'freq', 'fsw', 'rton', 'ron', 'fsel')
        for k in ('sync', 'vin', 'vout', 'iout', 'ilim', 'fs', 'fsFixed', 'ctl', 'rds', 'ton', 'vref', 'pkg'):
            if r.get(k) not in (None, '') and pg:
                src[k] = 'd'
        if r.get('vref') is not None and pg and g.get('vrefSrc') == 'a':
            src['vref'] = 'a'
        src['comp'] = 'h'
        src['ss'] = 'h'
        src['ilimProg'] = 'h'
        r['src'] = src
        r['sim'] = sim_of(S.get(e['id']))
        r['live'] = 'none'
        r['modelType'] = hd.get('Model Type', '').upper() or None
        r['ds'] = (re.search(r'([A-Z]{4}\d{3}[A-Z]?)', hd.get('Datasheet', '')) or [None, None])[1]
        r['evm'] = hd.get('EVM Order Number') or None
        r['model'] = e['mpn']
        r['lib'] = e['file']
        r['pins'] = e['pins']
        r['page'] = bool(pg)
        rows.append(r)
        stat['row'] += 1
        stat['page' if pg else 'nopage'] += 1
    rows.sort(key=lambda r: (r['topo'], r['mpn']))
    doc = {'generated': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'about': 'Switching regulators of the model library for the calculators (tools/picker/build_regulators.py). One row per catalog id. '
           'src: d = ti.com product page, h = model header or pin list, m = model, a = estimate. A figure no source holds is null.', 'count': len(rows), 'rows': rows}
    os.makedirs(os.path.dirname(out), exist_ok=True)
    json.dump(doc, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(len(rows), 'rows', dict(stat), os.path.getsize(out), 'bytes')
    print(collections.Counter((r['topo'], r['kind']) for r in rows))
    print('with vin', sum(1 for r in rows if r['vin']), 'fs', sum(1 for r in rows if r['fs']), 'rds', sum(1 for r in rows if r['rds']), 'ilim', sum(1 for r in rows if r['ilim']), 'iout', sum(1 for r in rows if r['iout']))


if __name__ == '__main__':
    main()
