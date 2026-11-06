#!/usr/bin/env python3
"""CK claim audit helper: reads the profiles written by claim-profile.py, pulls every number with a unit out of the
example's description and sheet notes, drops the ones that are component / source values of the file (inputs), and
lists the others with the nearest measured quantity. A claim with no measured match within tolerance is a suspicion.
Usage: claim-triage.py PROFILEDIR [--tol 0.12] [--only substr]"""
import sys, os, re, json, glob, argparse
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ap = argparse.ArgumentParser()
ap.add_argument('dir')
ap.add_argument('--tol', type=float, default=0.12)
ap.add_argument('--only', default='')
ap.add_argument('--brief', action='store_true')
a = ap.parse_args()
PRE = {'k': 1e3, 'K': 1e3, 'M': 1e6, 'G': 1e9, 'm': 1e-3, 'µ': 1e-6, 'μ': 1e-6, 'u': 1e-6, 'n': 1e-9, 'p': 1e-12, 'T': 1e12}
UN = {'V': 'V', 'A': 'A', 'Hz': 'Hz', 'W': 'W', 'Ω': 'ohm', 'ohm': 'ohm', 'F': 'F', 'H': 'H', 's': 's', '%': '%', 'dB': 'dB', '°C': 'C', 'degrees': 'deg', 'degree': 'deg'}
rx = re.compile(r'(?<![\w.])(-?\d+(?:[.,]\d+)?(?:e-?\d+)?)\s*(?:([kKMGmµμunpT])(?=(?:Hz|V|A|W|Ω|ohm|F|H|s)\b))?(Hz|V|A|W|Ω|ohm|F|H|s|%|dB|°C|degrees?)(?![\w])')


def claims(text):
    out = []
    t = text.replace('−', '-').replace('−', '-')
    for m in rx.finditer(t):
        num = m.group(1).replace(',', '.')
        try:
            v = float(num)
        except ValueError:
            continue
        pre = m.group(2)
        u = UN[m.group(3)]
        if pre and pre in PRE:
            v *= PRE[pre]
        out.append((v, u, m.group(0), t[max(0, m.start() - 25):m.end() + 15].replace('\n', ' ')))
    return out


def flat(o, acc):
    if isinstance(o, dict):
        for v in o.values():
            flat(v, acc)
    elif isinstance(o, list):
        for v in o:
            flat(v, acc)
    elif isinstance(o, (int, float)) and not isinstance(o, bool):
        acc.add(abs(float(o)))


def close(a_, b_, tol):
    return abs(a_ - b_) <= tol * max(abs(a_), abs(b_)) + 1e-12


def main():
    tot = flagged = 0
    for f in sorted(glob.glob(os.path.join(a.dir, '*.json'))):
        r = json.load(open(f, encoding='utf8'))
        if a.only and a.only not in r['file']:
            continue
        doc = json.load(open(os.path.join(ROOT, 'examples', r['file']), encoding='utf8'))
        inputs = set()
        flat([p.get('p', {}) for p in doc['parts']], inputs)
        flat(doc.get('sim', {}), inputs)
        meas = {'V': [], 'A': [], 'Hz': [], '%': [], 'dB': [], 'deg': [], 's': [], 'W': []}
        for nm, s in (r.get('prof') or {}).items():
            if 'err' in s:
                continue
            kind = 'V' if nm.startswith('V(') else 'A'
            for k in ('end', 'gmin', 'gmax', 'mean', 'lo', 'hi', 'pp'):
                meas[kind].append((abs(s[k]), f'{nm}.{k}={s[k]:.4g}'))
            if 'f' in s:
                meas['Hz'].append((s['f'], f'{nm}.f={s["f"]:.4g}'))
                meas['s'].append((1 / s['f'], f'{nm}.T={1 / s["f"]:.4g}'))
            if 'duty' in s:
                meas['%'].append((s['duty'] * 100, f'{nm}.duty={s["duty"] * 100:.3g}%'))
            if abs(s['mean']) > 1e-9:
                meas['%'].append((100 * s['pp'] / abs(s['mean']), f'{nm}.ripple%={100 * s["pp"] / abs(s["mean"]):.3g}'))
        for nm, e in (r.get('ac') or {}).items():
            for k in ('db0', 'dbmax', 'dbend'):
                meas['dB'].append((abs(e[k]), f'{nm}.{k}={e[k]:.3g}'))
            for k in ('fmax', 'f0dB', 'f3_below_peak', 'f3_below_start'):
                if e.get(k):
                    meas['Hz'].append((e[k], f'{nm}.{k}={e[k]:.4g}'))
            if e.get('ph_at_0dB') is not None:
                meas['deg'].append((abs(e['ph_at_0dB']), f'{nm}.ph@0dB={e["ph_at_0dB"]:.3g}'))
        texts = [r['desc']] + [t for t in (r.get('notes') or []) if t]
        seen = set()
        lines = []
        for t in texts:
            for v, u, raw, ctx in claims(t):
                if raw in seen:
                    continue
                seen.add(raw)
                tot += 1
                av = abs(v)
                if any(close(av, i, 0.01) for i in inputs):
                    continue
                if u in ('ohm', 'F', 'H', 'W', 'C'):
                    continue  # derived component values / not measured here
                cands = meas.get(u, [])
                tol = a.tol
                hit = [m for m in cands if close(av, m[0], tol) or (u == 'V' and abs(av - m[0]) < 0.03)]
                if hit:
                    continue
                near = sorted(cands, key=lambda m: abs(m[0] - av))[:2]
                lines.append(f'   ? "{ctx}" -> {raw}  nearest: ' + '; '.join(m[1] for m in near))
        flags = (r.get('validate') or [])
        td = [d for d in (r.get('tran_diags') or []) if d[0] == 'error']
        head = r['file']
        extra = ''
        if r.get('tran_rc') not in (0, None) or td:
            extra += f' TRAN-FAIL rc={r.get("tran_rc")} {td[:2]}'
        verr = [x for x in flags if x[0] == 'error']
        if verr:
            extra += f' VALIDATE-ERR {verr[:2]}'
        if lines or extra:
            flagged += 1
            print(head + extra)
            if not a.brief:
                print('\n'.join(lines))
    print(f'-- {tot} claims, {flagged} examples with open items', file=sys.stderr)


main()
