"""Op-amp bench for the library picker (0.8.1): the figures the error budget needs and the catalog does not hold.

For every runnable op-amp model of the catalog (model-params gives the pin map of the engine's 5 pins into the
subcircuit) this builds the ngspice deck with `bspice models convert` (the library's own conversion and include
closure), puts the bench around it and runs it with `bspice ngspice` (BSPICE_PORT=1, headless). Per model, six runs:

  dc      : follower, DC sweep of Vcm rail to rail (0.3 V past each rail): Vos, Ib, Ios, CMRR, input range, Iq
  ps      : the same follower, V+ +-10 %                      -> PSRR
  tp      : TEMP -40 .. 125 C                                 -> Vos drift, Ib at 125 C
  nz      : .noise at 10 Hz, 100 Hz, 1 kHz (follower)         -> en
  ni      : 1 Mohm at the + input, 1 kHz                      -> in (excess over en and the 1 Mohm thermal noise)
  sc      : output shorted to ground, +1 V differential       -> short-circuit current

Results go to <out>/<catalog id>.json (resumable), one file per model. Each figure is the vendor model's typical value,
measured. A figure a model does not hold is not invented here: build_picker_opamps.py marks near-zero offsets, noise
and PSRR as not modelled.

usage: python opamp_bench.py [--jobs 6] [--limit N] [--ids FILE] [--out DIR] [--catalog DIR]
"""
import argparse, json, math, os, subprocess, time, concurrent.futures as cf, tempfile

BSPICE = os.environ.get('BSPICE_EXE', 'D:/BetterSPICETest/bspice.exe')
MODELS = os.environ.get('BSPICE_MODELS', 'D:/BetterSPICETest/models')
# the source roots of categories.json (entry["source"])
ROOTS = {'raw': MODELS + '/library/raw/', 'rawfix': MODELS + '/library/raw-fix/', 'kicad': MODELS + '/sources/models/KiCad-Spice-Library/Models/',
         'ltspice': os.path.join(os.environ.get('LOCALAPPDATA', ''), 'LTspice', 'lib').replace(chr(92), '/') + '/'}


def path_of(entry):
    return ROOTS[entry.get('source', 'raw')] + entry['file']
ENV = dict(os.environ, BSPICE_PORT='1')
KB = 1.380649e-23
EN_HINT = ('EN', 'ENABLE', 'CE', 'SHDN', 'SD', 'NSHDN', 'STBY', 'NSD', 'ON', 'SHUTDOWN', 'DISABLE')


def run(args, timeout):
    return subprocess.run(args, env=ENV, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, errors='replace')


def ngspice(cir, analysis, tmp, tag, timeout=40):
    path = os.path.join(tmp, tag + '.cir')
    outp = os.path.join(tmp, tag + '.json')
    if os.path.exists(outp):
        os.remove(outp)
    open(path, 'w').write(cir)
    p = run([BSPICE, 'ngspice', path, '--analysis', analysis, '--out', outp, '--timeout', str(timeout - 5)], timeout)
    if not os.path.exists(outp):
        raise RuntimeError(tag + ': ' + (p.stdout + p.stderr)[-200:].replace('\n', ' '))
    d = json.load(open(outp))
    return {s['name'].upper(): s['values'] for s in d['series']}


def deck_of(entry):
    lines = open(path_of(entry), encoding='latin-1').read().splitlines()
    name = lines[entry['line'] - 1].split()[1]
    p = run([BSPICE, 'models', 'convert', path_of(entry), name], 40)
    txt = p.stdout
    i = txt.rfind('\nrules:')
    if i >= 0:
        txt = txt[:i]
    if '.subckt' not in txt.lower():
        raise RuntimeError('no deck: ' + (p.stdout + p.stderr)[-200:].replace('\n', ' '))
    return name, txt


def node_order(entry, pinmap):
    """subckt pin -> node: the engine's inp, inn, out, vcc, vee by the pin map; enable-like extra pins high, the rest 1 Mohm to ground"""
    nodes = ['inp', 'inn', 'out', 'vcc', 'vee']
    order = [None] * len(entry['pins'])
    for k, idx in enumerate(pinmap):
        order[idx] = nodes[k]
    extra = []
    for i, o in enumerate(order):
        if o is None:
            nm = entry['pins'][i].upper().replace('~', '').lstrip('/')
            if nm in EN_HINT:
                order[i] = 'vcc'
            else:
                order[i] = f'x{i}'
                extra.append(f'RX{i} x{i} 0 1e6')
    return order, extra


def bench(entry, pinmap, vs, tmp):
    name, deck = deck_of(entry)
    order, extra = node_order(entry, pinmap)
    head = f'* bench {entry["mpn"]}\n' + deck + f'\nVCC vcc 0 {vs}\nVEE vee 0 -{vs}\n' + '\n'.join(extra) + '\n'
    pins = ' '.join(order)
    fol = head + f'VCM ncm 0 0 AC 1\nVIP ncm inp 0\nVIN out inn 0\nX1 {pins} {name}\n.end\n'
    res = {}
    over = 0.3
    n = 100
    step = (2 * vs + 2 * over) / n
    s = ngspice(fol, f'.dc VCM {-vs - over} {vs + over} {step}', tmp, 'dc')
    out = s['V(OUT)']
    cnt = len(out)
    vcm = [-vs - over + i * step for i in range(cnt)]
    inp = s['V(INP)']
    vos = [out[i] - inp[i] for i in range(cnt)]
    i0 = min(range(cnt), key=lambda i: abs(vcm[i]))
    ip, inn_ = s['I(VIP)'][i0], s['I(VIN)'][i0]
    res['vos'] = vos[i0]
    res['ib'] = abs(ip + inn_) / 2
    res['ios'] = abs(ip - inn_)
    mid = [i for i in range(cnt) if abs(vcm[i]) <= 0.3 * vs]
    if len(mid) >= 2:
        slope = abs((vos[mid[-1]] - vos[mid[0]]) / (vcm[mid[-1]] - vcm[mid[0]]))
        res['cmrr'] = -20 * math.log10(slope) if slope > 0 else None
    ok = [vcm[i] for i in range(cnt) if abs(vos[i] - vos[i0]) < 1e-3]
    if ok:
        # headroom to each rail (V): negative when the input works past the rail
        res['vcmLo'] = min(ok) + vs
        res['vcmHi'] = vs - max(ok)
    res['iq'] = abs(s['I(VCC)'][i0]) if 'I(VCC)' in s else None
    s2 = ngspice(fol, f'.dc VCC {vs * 0.9} {vs * 1.1} {vs * 0.2}', tmp, 'ps')
    v2 = [s2['V(OUT)'][i] - s2['V(INP)'][i] for i in range(2)]
    d = abs((v2[1] - v2[0]) / (vs * 0.2))
    res['psrr'] = -20 * math.log10(d) if d > 0 else None
    s3 = ngspice(fol, '.dc TEMP -40 125 165', tmp, 'tp')
    vt = [s3['V(OUT)'][i] - s3['V(INP)'][i] for i in range(2)]
    res['drift'] = abs(vt[1] - vt[0]) / 165
    res['ib125'] = abs(s3['I(VIP)'][1] + s3['I(VIN)'][1]) / 2
    # noise: the vendor file as written first (the library's conversion folds a model's noiseless-resistor trick away:
    # OPA197 converted gives 0.87 uV/rtHz, as written 6.1 nV against the datasheet's 5.5), the converted deck when the raw
    # include does not run. ngspice reports only the integrated total, so each density is the total over a 1 % band
    # divided by sqrt(band).
    rs = 1e6
    raw_head = f'* bench {entry["mpn"]}\n.include "{path_of(entry)}"\nVCC vcc 0 {vs}\nVEE vee 0 -{vs}\n' + '\n'.join(extra) + '\n'

    def noise(h):
        f1 = h + f'VCM ncm 0 0 AC 1\nVIP ncm inp 0\nVIN out inn 0\nX1 {pins} {name}\n.end\n'
        f2 = h + f'VCM ncm 0 0 AC 1\nRS ncm inp {rs}\nVIN out inn 0\nX1 {pins} {name}\n.end\n'
        e = {}
        for f0 in (10, 1000):
            t = ngspice(f1, f'.noise V(out) VCM lin 3 {f0} {f0 * 1.01}', tmp, 'nz')['V(INOISE_TOTAL)'][0]
            e[f0] = t / math.sqrt(f0 * 0.01)
        t = ngspice(f2, '.noise V(out) VCM lin 3 1000 1010', tmp, 'ni')['V(INOISE_TOTAL)'][0]
        ex = t ** 2 - e[1000] ** 2 * 10 - 4 * KB * 300 * rs * 10
        return e[10], e[1000], (math.sqrt(ex / 10) / rs if ex > 0.04 * t ** 2 else None)
    try:
        res['en10'], res['en1k'], res['in1k'] = noise(raw_head)
        res['noiseSrc'] = 'raw'
    except Exception:
        res['en10'], res['en1k'], res['in1k'] = noise(head)
        res['noiseSrc'] = 'converted'
    sc = head + 'VCM inp 0 1\nVSH out 0 0\n' + f'X1 {" ".join(o if o != "inn" else "out" for o in order)} {name}\n.end\n'
    s6 = ngspice(sc, '.op', tmp, 'sc')
    res['isc'] = abs(s6['I(VSH)'][0])
    return res


def one(args):
    entry, pinmap, vs, out = args
    path = os.path.join(out, entry['id'] + '.json')
    if os.path.exists(path):
        return entry['id'], 'cached', 0
    t0 = time.time()
    tmp = tempfile.mkdtemp(prefix='opb', dir=os.path.join(out, 'tmp'))
    try:
        r = {'ok': True, **bench(entry, pinmap, vs, tmp)}
    except Exception as e:
        r = {'ok': False, 'err': str(e)[:300]}
    r['mpn'] = entry['mpn']
    r['vs'] = vs
    r['s'] = round(time.time() - t0, 1)
    json.dump(r, open(path, 'w'))
    for f in os.listdir(tmp):
        try:
            os.remove(os.path.join(tmp, f))
        except OSError:
            pass
    try:
        os.rmdir(tmp)
    except OSError:
        pass
    return entry['id'], 'ok' if r['ok'] else 'err', r['s']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--jobs', type=int, default=6)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--ids')
    ap.add_argument('--out', default='D:/BetterSPICE-temp/agents/E/opbench')
    ap.add_argument('--catalog', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui', 'public', 'catalog'))
    a = ap.parse_args()
    cat = a.catalog
    os.makedirs(os.path.join(a.out, 'tmp'), exist_ok=True)
    ent = {x['id']: x for x in json.load(open(os.path.join(cat, 'models-opamp.json'), encoding='utf-8'))}
    par = json.load(open(os.path.join(cat, 'model-params', 'opamp.json'), encoding='utf-8'))['models']
    sta = json.load(open(os.path.join(cat, 'model-status', 'opamp.json'), encoding='utf-8'))['models']
    want = set(open(a.ids).read().split()) if a.ids else None
    jobs = []
    for i, p in par.items():
        e = ent.get(i)
        if not e or 'pinmap' not in p or sta.get(i, {}).get('s') not in ('works', 'converted'):
            continue
        if want is not None and i not in want:
            continue
        vs = (sta[i].get('m') or {}).get('vs') or p.get('at', {}).get('vs') or 5.0
        jobs.append((e, p['pinmap'], vs, a.out))
    if a.limit:
        jobs = jobs[:a.limit]
    print(len(jobs), 'models', flush=True)
    done = 0
    t0 = time.time()
    with cf.ThreadPoolExecutor(a.jobs) as ex:
        for i, st, s in ex.map(one, jobs):
            done += 1
            if done % 25 == 0 or done == len(jobs):
                print(f'{done}/{len(jobs)} {time.time() - t0:.0f}s last {i} {st} {s}', flush=True)


if __name__ == '__main__':
    main()
