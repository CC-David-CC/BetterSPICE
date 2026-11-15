#!/usr/bin/env python3
"""FZ1 slice and FZ6 slice: mutated example documents through the CLI (validate, op) and the UI's normalizeDoc.

  python tools/test/edge/fuzz_doc.py [--n 500] [--ops 40] [--seed N] [--found DIR] [--ui-n 2000] [--no-ui]

Seeded by the ISO week number (--seed overrides). FZ1: `n` mutated .bsc files (the 715 examples and the 178 verification circuits
as seeds, 1 to 3 mutations each) go through one `bspice validate <folder>` and `ops` of them through `bspice op` one by one.
Oracle: no panic, no hang (30 s a file), exit 0 or 1, no message over 4 KB or with a number of more than 20 digits, no NaN in the
output of op. Differential: a file the Rust loader refuses with E_PARSE but the UI accepts, or the reverse, is listed (the UI
refuses a `bsc` other than 1; the CLI should as well, D31). FZ6: `ui-n` mutated documents through normalizeDoc and applyOp
(ui_doc.mjs fuzz): only deliberate Errors may be thrown.
"""
import datetime, json, os, random, shutil, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edge_lib import *  # noqa

JUNK = [None, 0, -1, 1e300, 'x', '', True, [], {}, [[]], {'a': 1}, '1e999', 3.5, [1, 2], 'null', -1e300, 2 ** 63]


def seeds():
    out = []
    for root in (os.path.join(REPO, 'examples'), os.path.join(REPO, 'verification', 'circuits')):
        for dp, _, fs in os.walk(root):
            for f in fs:
                if f.endswith('.bsc'):
                    out.append(os.path.join(dp, f))
    return sorted(out)


def mutate(rng, doc):
    d = json.loads(json.dumps(doc))
    for _ in range(rng.randint(1, 3)):
        k = rng.randrange(9)
        keys = list(d) if isinstance(d, dict) else []
        parts = d.get('parts') if isinstance(d, dict) and isinstance(d.get('parts'), list) else []
        if k == 0 and keys:
            d[rng.choice(keys)] = rng.choice(JUNK)
        elif k == 1 and parts:
            p = rng.choice(parts)
            if isinstance(p, dict):
                p[rng.choice(['id', 'type', 'pins', 'p', 'rot', 'variant'])] = rng.choice(JUNK)
        elif k == 2 and parts:
            p = rng.choice(parts)
            if isinstance(p, dict):
                p['pins'] = rng.choice([[[1.5, 2]], [[1e300, 0]], [['a', 'b']], [[0]], [None], [[0, 0]] * 40])
        elif k == 3 and parts:
            p = rng.choice(parts)
            if isinstance(p, dict) and isinstance(p.get('p'), dict) and p['p']:
                p['p'][rng.choice(list(p['p']))] = rng.choice([0, -1, 1e-300, 1e300, 1e15, 'nan', 'inf', -1e-15, 2 ** 40])
        elif k == 4 and isinstance(d.get('wires'), list) and d['wires']:
            d['wires'][rng.randrange(len(d['wires']))] = rng.choice([[1, 2, 3], [0, 0, 'x', 1], None, [0, 0, 0, 0], [10 ** 12, 0, 0, 0]])
        elif k == 5 and parts:
            parts.pop(rng.randrange(len(parts)))
        elif k == 6 and parts:
            p = rng.choice(parts)
            parts.append(json.loads(json.dumps(p)))
        elif k == 7 and keys:
            d.pop(rng.choice(keys), None)
        elif k == 8:
            d['labels'] = rng.choice([[{'name': 5, 'at': [0, 0]}], [{'name': 'a'}], [None], 'x', [{'name': 'a', 'at': [1.5, 1]}]])
    return d


def week_seed():
    y, w, _ = datetime.date.today().isocalendar()
    return y * 100 + w


def arg(a, name, default):
    return type(default)(a[a.index(name) + 1]) if name in a else default


def main():
    a = sys.argv[1:]
    n, nops, ui_n = arg(a, '--n', 500), arg(a, '--ops', 40), arg(a, '--ui-n', 2000)
    seed = arg(a, '--seed', week_seed())
    found = arg(a, '--found', os.path.join(TMP, 'fuzz-found'))
    rng = random.Random(seed)
    ss = seeds()
    d = os.path.join(TMP, 'fz1')
    os.makedirs(d, exist_ok=True)
    files = []
    for i in range(n):
        src = rng.choice(ss)
        try:
            doc = json.load(open(src, encoding='utf-8'))
        except Exception:
            continue
        f = os.path.join(d, f'm{i:04d}.bsc')
        with open(f, 'w', encoding='utf-8') as fh:
            json.dump(mutate(rng, doc), fh, allow_nan=True)
        files.append(f)
    bad = []

    # ---- FZ1: validate the whole folder in one process; on a crash find the file
    begin('FZ1-validate')
    r = run(['validate', d], timeout=300, max_rss_mb=3000, read_kb=60000)
    ok_exit = r['rc'] in (0, 1) and not r['timeout'] and 'panicked' not in r['err']
    if not ok_exit:
        for f in files:
            r1 = run(['validate', f], timeout=30, max_rss_mb=2000)
            if r1['rc'] not in (0, 1) or r1['timeout'] or 'panicked' in r1['err']:
                bad.append({'file': f, 'cmd': 'validate', 'why': f'rc {r1["rc"]} timeout {r1["timeout"]} {r1["err"][:150]}'})
    big = [x for x in diags(r) if len(x.get('message', '')) + len(x.get('fix', '')) > 4096]
    for x in big[:5]:
        bad.append({'file': x.get('file'), 'cmd': 'validate', 'why': f'message of {len(x.get("message", ""))} bytes: {x.get("message", "")[:80]}'})
    longnum = [x for x in diags(r) if longest_digits(x.get('message', '')) > 20]
    parse_err = {os.path.basename(x['file']) for x in diags(r) if x.get('code') == 'E_PARSE' and x.get('file')}
    check('FZ1-validate', not [b for b in bad if b['cmd'] == 'validate'] and not longnum,
          f'seed {seed}: {len(files)} mutated documents in one run: rc {r["rc"]}, {r["s"]} s, {len(parse_err)} refused at load' + ('; ' + '; '.join(b['why'][:90] for b in bad[:3]) if bad else '') + (f'; {len(longnum)} messages print a number of more than 20 digits (a part value such as 1e300 written out in full: {longnum[0]["message"][:60]}...)' if longnum else ''),
          bug='D32' if longnum and not bad else None)

    # ---- FZ1: op on some, one process each
    begin('FZ1-op')
    pick = rng.sample(files, min(nops, len(files)))
    nbad = 0
    for f in pick:
        r1 = run(['op', f], timeout=30, max_rss_mb=2000)
        why = []
        if r1['timeout']:
            why.append('no end within 30 s')
        if r1['rc'] not in (0, 1):
            why.append(f'rc {r1["rc"]}')
        if 'panicked' in r1['err'] or 'panicked' in r1['out']:
            why.append('panic')
        if r1['rc'] == 0 and ('NaN' in r1['out'] or 'nan' in r1['out'].lower().replace('"nan"', '') and ': nan' in r1['out'].lower()):
            why.append('NaN in an Ok result')
        why += sane(r1)
        if why:
            nbad += 1
            bad.append({'file': f, 'cmd': 'op', 'why': ', '.join(why)})
    check('FZ1-op', nbad == 0, f'{len(pick)} of them through op: {nbad} failing' + ('; ' + '; '.join(b['why'][:80] for b in bad if b['cmd'] == 'op')[:300] if nbad else ''))

    # ---- differential: the loader and the UI accept the same files
    node = shutil.which('node')
    begin('FZ1-differential')
    if a.count('--no-ui') or not node:
        check('FZ1-differential', True, 'no node', skip=True)
    else:
        lst = os.path.join(TMP, 'fz1.list')
        open(lst, 'w').write(chr(10).join(files))
        pr = subprocess.run([node, os.path.join(HERE, 'ui_doc.mjs'), 'verdict', '--list', lst], capture_output=True, text=True, timeout=300, cwd=os.path.join(REPO, 'ui'), stdin=subprocess.DEVNULL)
        ui = {}
        for ln in pr.stdout.splitlines():
            try:
                j = json.loads(ln)
                ui[os.path.basename(j['file'])] = j
            except Exception:
                pass
        # a file the UI refuses must not pass the CLI without an error: an agent would write what the app cannot open.
        # The other way round (the CLI refuses at load, the UI is more lenient) is counted and shown, not failed.
        err_files = {os.path.basename(x['file']) for x in diags(r) if x.get('severity') == 'Error' and x.get('file')}
        dis, lenient = [], 0
        for f in files:
            b = os.path.basename(f)
            if b not in ui:
                continue
            if not ui[b]['ok'] and b not in err_files:
                dis.append((b, ui[b]['error'][:70]))
            if ui[b]['ok'] and b in parse_err:
                lenient += 1
        ver = [x for x in dis if 'version' in x[1]]
        o = [x for x in dis if 'version' not in x[1]]
        check('FZ1-differential', not dis, f'{len(files)} documents: {len(dis)} the UI refuses and the CLI passes ({len(ver)} on the format version' + (f', other: {o[0][0]} "{o[0][1]}"' if o else '') + f'); {lenient} the CLI refuses at load and the UI takes',
              bug='D31')

    # ---- FZ6: the UI documents
    begin('FZ6-ui-documents')
    if a.count('--no-ui') or not node:
        check('FZ6-ui-documents', True, 'no node', skip=True)
    else:
        pr = subprocess.run([node, os.path.join(HERE, 'ui_doc.mjs'), 'fuzz', '--n', str(ui_n), '--seed', str(seed)], capture_output=True, text=True, timeout=600, cwd=os.path.join(REPO, 'ui'), stdin=subprocess.DEVNULL)
        try:
            j = json.loads(pr.stdout.strip().splitlines()[-1])
            first = '; '.join(f'{x["stage"]}: {x["error"][:60]}' for x in j['first'][:3])
            if j['bad']:
                os.makedirs(found, exist_ok=True)
                json.dump(j, open(os.path.join(found, f'fz6-{seed}.json'), 'w'), indent=1)
            check('FZ6-ui-documents', pr.returncode == 0 and not j['bad'], f'seed {seed}: {j["n"]} mutated documents, {j["accepted"]} accepted, {j["refused"]} refused with a message, {j["bad"]} threw an engine error' + (f': {first}' if j['bad'] else ''))
        except Exception as e:
            check('FZ6-ui-documents', False, f'ui_doc.mjs fuzz gave no result: rc {pr.returncode} {pr.stdout[-120:]} {pr.stderr[-200:]}')
    if bad:
        os.makedirs(found, exist_ok=True)
        json.dump(bad, open(os.path.join(found, f'fz1-{seed}.json'), 'w'), indent=1)
        for b in bad[:20]:
            try:
                shutil.copy(b['file'], os.path.join(found, f'fz1-{seed}-' + os.path.basename(b['file'])))
            except Exception:
                pass
    return finish()


if __name__ == '__main__':
    rc = main()
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(rc)
