#!/usr/bin/env python3
"""The identity check: the engine of one commit gives bit-identical results to the engine of a reference commit.

  python tools/test/identity.py --ref betterspice-v0.9.0 --list quick       [--new HEAD|WORKTREE] [--configs fma,nofma]
  python tools/test/identity.py --list quick,long

A list row is `kind <TAB> path <TAB> stop <TAB> max_step` (kind tran = Simulate path, live = live path with `max_step` chunks;
path relative to the repo). EVERY row carries an explicit stop (D41): a row without one is an error, so the check never
depends on a harness default. Two builds of the small harness (identity/harness: hcore + hnative around bs-engine) are cached by
commit in BS_IDENTITY_CACHE (default D:/BetterSPICE-temp/identity-cache). Each build runs the list with the FMA path and with
BSPICE_NO_FMA=1; ref and new must hash equal for every row and configuration. Prints one JSON line per run (runner contract).
A difference listed in identity/intended.tsv with both its ref and new hash (a documented 0.8.0 change) passes and says why;
`--strict` ignores that list.
"""
import argparse, concurrent.futures, json, os, re, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
CACHE = os.environ.get('BS_IDENTITY_CACHE', 'D:/BetterSPICE-temp/identity-cache')
ENGINE_CRATES = ['bs-cols', 'pxfm-fma', 'bs-engine']


def sh(cmd, **kw):
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, **kw)


def fix_manifest(path):
    t = open(path, encoding='utf-8').read()
    for a, b in [(r'^version\.workspace = true', 'version = "0.7.1"'), (r'^edition\.workspace = true', 'edition = "2021"'),
                 (r'^license-file\.workspace = true', ''), (r'^serde\.workspace = true', 'serde = { version = "1", features = ["derive"] }'),
                 (r'^serde_json\.workspace = true', 'serde_json = "1"'), (r'^thiserror\.workspace = true', 'thiserror = "1"')]:
        t = re.sub(a, b, t, flags=re.M)
    # the workspace lint table (3.5) has no meaning in the standalone snapshot (the reference commits have none)
    t = re.sub(r'^\[lints\]\s*\nworkspace\s*=\s*true[ \t]*$', '', t, flags=re.M)
    # the workspace-hack crate (3.4, cargo hakari) only unifies features of the workspace build; the snapshot does not have it
    t = re.sub(r'^workspace-hack\s*=.*$', '', t, flags=re.M)
    if re.search(r'workspace\s*=', t):
        raise SystemExit(f'identity: a workspace key is left in {path}: extend fix_manifest')
    open(path, 'w', encoding='utf-8').write(t)


def build(commit, label):
    """-> path of hnative-<key>.exe; cached by the commit sha (WORKTREE is never cached)."""
    os.makedirs(CACHE, exist_ok=True)
    if commit == 'WORKTREE':
        key = 'worktree'
    else:
        key = sh(['git', '-C', REPO, 'rev-parse', commit]).stdout.strip()
        if not key:
            raise SystemExit(f'identity: unknown commit {commit}')
    exe = os.path.join(CACHE, f'hn-{key}.exe')
    if os.path.exists(exe) and commit != 'WORKTREE':
        print(f'identity: {label} {commit} cached build {exe}', file=sys.stderr)
        return exe, key
    w = os.path.join(CACHE, f'w-{key}')
    shutil.rmtree(w, ignore_errors=True)
    snap = os.path.join(w, 'snap')
    os.makedirs(os.path.join(snap, 'crates'))
    if commit == 'WORKTREE':
        for c in ENGINE_CRATES:
            shutil.copytree(os.path.join(REPO, 'crates', c), os.path.join(snap, 'crates', c), ignore=shutil.ignore_patterns('target'))
    else:
        r = subprocess.run(f'git -C "{REPO}" archive {key} ' + ' '.join('crates/' + c for c in ENGINE_CRATES) + f' | tar -x -C "{snap}"', shell=True,
                           stdin=subprocess.DEVNULL, capture_output=True, text=True)
        if r.returncode:
            raise SystemExit('identity: git archive failed ' + r.stderr)
    for c in ENGINE_CRATES:
        fix_manifest(os.path.join(snap, 'crates', c, 'Cargo.toml'))
    h = os.path.join(w, 'h')
    shutil.copytree(os.path.join(HERE, 'identity', 'harness'), h)
    p = os.path.join(h, 'hcore', 'Cargo.toml')
    t = open(p, encoding='utf-8').read().replace('{ENGINE}', os.path.join(snap, 'crates', 'bs-engine').replace('\\', '/'))
    open(p, 'w', encoding='utf-8').write(t)
    env = dict(os.environ, CARGO_TARGET_DIR=os.path.join(CACHE, 'target-hn'), CARGO_BUILD_JOBS=os.environ.get('CARGO_BUILD_JOBS', '3'))
    print(f'identity: building {label} {commit} ({key[:9]})', file=sys.stderr, flush=True)
    r = subprocess.run(['cargo', 'build', '--release', '-p', 'hnative'], cwd=h, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=3000)
    if r.returncode:
        raise SystemExit('identity: harness build failed:\n' + r.stderr[-3000:])
    shutil.copy(os.path.join(CACHE, 'target-hn', 'release', 'hnative.exe' if os.name == 'nt' else 'hnative'), exe)
    shutil.rmtree(w, ignore_errors=True)
    return exe, key


def read_list(path):
    rows = []
    for n, ln in enumerate(open(path, encoding='utf-8'), 1):
        if not ln.strip() or ln.startswith('#'):
            continue
        f = ln.rstrip('\r\n').split('\t')
        if len(f) != 4 or f[0] not in ('tran', 'live') or not f[2].strip() or not f[3].strip():
            raise SystemExit(f'identity: {path}:{n}: a row needs kind, path, an explicit stop and a step: {ln!r}')
        rows.append(f)
    return rows


def read_intended(path=os.path.join(HERE, 'identity', 'intended.tsv')):
    """(kind, path) -> list of (ref hash, new hash, why): the documented intended differences."""
    out = {}
    if not os.path.exists(path):
        return out
    for n, ln in enumerate(open(path, encoding='utf-8'), 1):
        if not ln.strip() or ln.startswith('#'):
            continue
        f = ln.rstrip('\r\n').split('\t')
        if len(f) != 5 or not all(x.strip() for x in f):
            raise SystemExit(f'identity: {path}:{n}: a row needs kind, path, ref hash, new hash and why: {ln!r}')
        out.setdefault((f[0], f[1]), []).append((f[2], f[3], f[4]))
    return out


def run_list(exe, rows, nofma, work):
    os.makedirs(work, exist_ok=True)
    lp = os.path.join(work, f'rows-{"nofma" if nofma else "fma"}-{os.path.basename(exe)}.tsv')
    with open(lp, 'w', encoding='utf-8', newline='\n') as f:
        for k, p, s, m in rows:
            f.write(f'{k}\t{os.path.join(REPO, p).replace(chr(92), "/")}\t{s}\t{m}\n')
    env = dict(os.environ)
    env.pop('BSPICE_NO_FMA', None)
    if nofma:
        env['BSPICE_NO_FMA'] = '1'
    r = subprocess.run([exe, lp], env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=3000)
    out = {}
    for ln in r.stdout.splitlines():
        f = ln.split('\t')
        if len(f) >= 4:
            rel = os.path.relpath(f[1], REPO).replace('\\', '/')
            out[(f[0], rel)] = (f[2].split(' ')[0] + ' ' + ' '.join(f[2].split(' ')[1:3]), float(f[3].rstrip('ms') or 0))
    if r.returncode:
        out['_error'] = r.stderr[-500:]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ref', default=os.environ.get('BS_IDENTITY_REF', 'betterspice-v0.9.0'))
    ap.add_argument('--new', default='HEAD')
    ap.add_argument('--list', default='quick', help='quick | long | a .tsv path, comma separated lists run together')
    ap.add_argument('--configs', default='fma,nofma')
    ap.add_argument('--strict', action='store_true', help='every difference fails, the intended list too')
    ap.add_argument('--work', default=os.path.join(os.environ.get('TMP', '.'), 'identity'))
    a = ap.parse_args()
    intended = {} if a.strict else read_intended()   # read first: a bad row stops before the runs
    names = {'quick': 'quick.tsv', 'long': 'full-long.tsv'}
    lists = []
    for n in a.list.split(','):
        lists.append((n, read_list(os.path.join(HERE, 'identity', names[n]) if n in names else n)))
    # a row whose circuit is not on disk: the harness reads the list in one process and panicked on it, so every row of that
    # list and configuration read "no result" (161 rows in a checkout without projects/, T1). Such a row is taken out
    # first: a skip when the file is in a git-ignored folder of this PC only (projects/), a failure for any other path
    # (a stale list)
    missing = []
    for i, (ln, rows) in enumerate(lists):
        gone = [k for k in rows if not os.path.isfile(os.path.join(REPO, k[1]))]
        lists[i] = (ln, [k for k in rows if k not in gone])
        missing += [(ln, k) for k in gone]
    for ln, k in missing:
        local = k[1].startswith('projects/')
        for cfg in a.configs.split(','):
            ident = f'{os.path.basename(ln).replace(".tsv", "")}:{cfg}:{k[0]}:{k[1]}'
            print(json.dumps({'id': ident, 'ok': local, 'skip': local, 'ms': 0, 'msg': f'{k[1]} is not on this PC (projects/ is local only, git-ignored): skipped'
                              if local else f'{k[1]} does not exist: the list names a circuit that is gone (update {os.path.basename(ln)})'}), flush=True)
    os.makedirs(a.work, exist_ok=True)
    t0 = time.time()
    with concurrent.futures.ThreadPoolExecutor(2) as ex:
        fr, fn = ex.submit(build, a.ref, 'ref'), ex.submit(build, a.new, 'new')
        (ref_exe, ref_key), (new_exe, new_key) = fr.result(), fn.result()
    print(f'identity: {sum(len(r) for _, r in lists)} rows, ref {ref_key[:9]} new {new_key[:9]}, builds {time.time() - t0:.0f} s', file=sys.stderr, flush=True)
    jobs = {}
    with concurrent.futures.ThreadPoolExecutor(8) as ex:
        for ln, rows in lists:
            for cfg in a.configs.split(','):
                for who, exe in (('ref', ref_exe), ('new', new_exe)):
                    jobs[(ln, cfg, who)] = ex.submit(run_list, exe, rows, cfg == 'nofma', os.path.join(a.work, os.path.basename(ln)))
    res = {k: v.result() for k, v in jobs.items()}
    bad = 0
    for ln, rows in lists:
        for cfg in a.configs.split(','):
            r, n = res[(ln, cfg, 'ref')], res[(ln, cfg, 'new')]
            for k in rows:
                key = (k[0], k[1])
                ident = f'{os.path.basename(ln).replace(".tsv", "")}:{cfg}:{k[0]}:{k[1]}'
                if key not in r or key not in n:
                    print(json.dumps({'id': ident, 'ok': False, 'skip': False, 'ms': 0, 'msg': f'no result (ref {r.get("_error", "")[:80]} new {n.get("_error", "")[:80]})'}))
                    bad += 1
                    continue
                ok = r[key][0] == n[key][0]
                msg = '' if ok else f'ref {r[key][0]} new {n[key][0]}'
                why = [w for rh, nh, w in intended.get(key, []) if rh == r[key][0].split(' ')[0] and nh == n[key][0].split(' ')[0]]
                if not ok and why:
                    ok, msg = True, f'intended change: {why[0]} ({msg})'
                bad += not ok
                print(json.dumps({'id': ident, 'ok': ok, 'skip': False, 'ms': round(n[key][1], 1), 'msg': msg}))
    bad += sum(1 for _, k in missing if not k[1].startswith("projects/")) * len(a.configs.split(","))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
