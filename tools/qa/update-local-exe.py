#!/usr/bin/env python3
"""V5 (1.0.0): a real update cycle of the desktop app against a local test update server, with a patch signed by a key
made for the run. Never the real signing key, the real update token, GitHub or the project's site.

  python tools/qa/update-local-exe.py --old <harness exe, version X> --new <harness exe, version Y> --bs-patch <bs-patch.exe>
                                      --from-version X --to-version Y --work D:/BetterSPICE-temp/agents/v5/upd
                                      [--only full,fail,cut,untrusted]

Both exes are harness builds (tools/qa/harness-build.sh, cargo feature test-dialogs) of the same commit, the second with
HARNESS_VERSION=Y (a newer version number): the app reads its version from its own build. The test-dialogs feature makes
the app trust the run's key (BSPICE_TEST_UPDATE_KEY), beside the release key, and nothing else.

What it does:
  * keygen: a fresh Ed25519 key in <work>/key (bs-patch keygen), the public half to the app
  * two install trees: old (betterspice.exe X, data/notes.txt, data/old-only.txt) and new (betterspice.exe Y, a changed
    notes.txt, a new data/new-file.txt, old-only.txt gone); bs-patch make signs the patch, bs-patch sign the latest.json
  * a local server on 127.0.0.1: /update/latest.json(.sig) as the project's site serves them (BS_UPDATE_SITE), the patch
    under /dl/, and a GitHub stand-in (BS_UPDATE_API) that has no releases, so a fallback never leaves the PC
  * scenarios, each on a fresh copy of the old tree (the app runs from that copy, on a hidden desktop):
      full       the Update pill appears by itself, Update downloads and installs while the old app runs, Restart brings
                 up version Y from the same folder, it says it was updated, the files are the new tree's, the working
                 folder is gone, a new check finds nothing newer, the Updates dialog names X as the version to go back to
      fail       the install fails half way (BS_PATCH_TEST_FAIL_AT=1): the app says why, every file is as before, still X
      cut        the app is killed half way through the install (BS_PATCH_TEST_EXIT_AT=1, the process ends with 99); the
                 next start puts every file back and says so (when that start is the new exe itself, it says to start
                 again), and the start after runs X. cut0, cut1, ... cut it before that step instead
      untrusted  the same patch and latest.json, but the app is not given the run's key: no update is offered, nothing
                 is downloaded
Prints PASS / FAIL lines (tools/qa/update-local-exe.mjs drives the window), ends with ALL PASS or "n FAILED"; exit code 1
on a failure. Screenshots in <work>/<scenario>/shots.
"""
import argparse, hashlib, http.server, json, os, re, shutil, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
from real_exe_lib import RealExe  # noqa: E402

fails = 0


def check(ok, what, extra=''):
    global fails
    if not ok:
        fails += 1
    print(('PASS ' if ok else 'FAIL ') + what + (('  ' + extra) if extra else ''), flush=True)


def sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def tree_hashes(root):
    out = {}
    for dp, dn, fn in os.walk(root):
        dn[:] = [d for d in dn if d != '.bs-update']
        for f in fn:
            p = os.path.join(dp, f)
            out[os.path.relpath(p, root).replace('\\', '/')] = sha(p)
    return out


class Server:
    """127.0.0.1, a free port: /update/* from one folder, /dl/* from another, /gh/* a GitHub with no releases."""

    def __init__(self, site, dl):
        self.seen = []
        srv = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                srv.seen.append(self.path)
                if self.path.startswith('/gh/'):
                    body, ct = b'[]', 'application/json'
                else:
                    base, rel = (site, self.path[len('/update/'):]) if self.path.startswith('/update/') else (dl, self.path[len('/dl/'):]) if self.path.startswith('/dl/') else (None, None)
                    f = os.path.join(base, rel) if base and rel and '..' not in rel and '/' not in rel else None
                    if not f or not os.path.isfile(f):
                        self.send_response(404)
                        self.end_headers()
                        return
                    body, ct = open(f, 'rb').read(), 'application/octet-stream'
                self.send_response(200)
                self.send_header('Content-Type', ct)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def url(self, p):
        return f'http://127.0.0.1:{self.port}{p}'

    def close(self):
        self.httpd.shutdown()


def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=120, **kw)
    if r.returncode != 0:
        raise SystemExit(f'update-local: {" ".join(map(str, cmd))} failed ({r.returncode}): {r.stdout}{r.stderr}')
    return r.stdout


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--old', required=True)
    ap.add_argument('--new', default=os.environ.get('BS_HARNESS_NEXT', ''), help='default: BS_HARNESS_NEXT')
    ap.add_argument('--bs-patch', default=os.environ.get('BS_PATCH_BIN', ''), help='default: BS_PATCH_BIN')
    ap.add_argument('--identifier', help='default: read from the exe')
    ap.add_argument('--port', type=int, help='default: read from the exe')
    ap.add_argument('--work', required=True)
    ap.add_argument('--from-version', required=True, help='the version of --old (the workspace version of that commit)')
    ap.add_argument('--to-version', required=True, help='HARNESS_VERSION of --new')
    ap.add_argument('--only', default='full,fail,cut,untrusted')
    ap.add_argument('--timeout', type=int, default=400)
    a = ap.parse_args()
    for what, p in (('the next-version harness exe (HARNESS_VERSION build, --new or BS_HARNESS_NEXT)', a.new), ('bs-patch (--bs-patch or BS_PATCH_BIN)', a.bs_patch)):
        if not p or not os.path.isfile(p):
            print(f'no {what}: skipped')
            return 0
    data = open(a.old, 'rb').read()
    if b'BSPICE_TEST_UPDATE_KEY' not in data:
        print('the exe has no update test key hook (build it with the test-dialogs feature): skipped')
        return 0
    if not a.identifier:
        a.identifier = re.search(rb'app\.betterspice\.[a-z0-9]+', data).group(0).decode()
    if not a.port:
        a.port = int(re.search(rb'--remote-debugging-port=(\d{4,5})', data).group(1))
    work = os.path.abspath(a.work)
    assert work.lower().startswith('d:'), 'the work folder goes on D:'
    if os.path.exists(work):
        shutil.rmtree(work)
    os.makedirs(work)
    # the key of this run only
    key = os.path.join(work, 'key', 'test.key')
    os.makedirs(os.path.dirname(key))
    out = run([a.bs_patch, 'keygen', key])
    public = next((w for w in out.split() if len(w) == 64 and all(c in '0123456789abcdef' for c in w)), None)
    check(bool(public), 'a key made for this run', out.strip()[:120])
    # the two trees
    old, new = os.path.join(work, 'tree-old'), os.path.join(work, 'tree-new')
    for d, exe, notes in ((old, a.old, 'notes of the old version\n'), (new, a.new, 'notes of the new version\n')):
        os.makedirs(os.path.join(d, 'data'))
        shutil.copy2(exe, os.path.join(d, 'betterspice.exe'))
        open(os.path.join(d, 'data', 'notes.txt'), 'w', newline='\n').write(notes)
    open(os.path.join(old, 'data', 'old-only.txt'), 'w', newline='\n').write('only in the old version\n')
    open(os.path.join(new, 'data', 'new-file.txt'), 'w', newline='\n').write('new in the new version\n')
    check(sha(os.path.join(old, 'betterspice.exe')) != sha(os.path.join(new, 'betterspice.exe')), 'the two exes differ')
    site, dl = os.path.join(work, 'site'), os.path.join(work, 'dl')
    os.makedirs(site)
    os.makedirs(dl)
    asset = f'BetterSPICE-{a.to_version}-Windows-Patch.bspatch'
    notes = os.path.join(work, 'notes.txt')
    open(notes, 'w', newline='\n').write('The update test of V5.\n')
    run([a.bs_patch, 'make', '--base', old, '--new', new, '--version', a.to_version, '--from', a.from_version, '--platform', 'windows-x64',
         '--commit', 'test', '--date', time.strftime('%Y-%m-%d'), '--key', key, '--notes-file', notes, '--out', os.path.join(dl, asset)])
    # bs-patch info trusts the release key only (as it should): read the signed list from the zip here
    import zipfile
    man = json.loads(zipfile.ZipFile(os.path.join(dl, asset)).read('patch.json'))
    check(sorted(f['path'] for f in man['files']) == ['betterspice.exe', 'data/new-file.txt', 'data/notes.txt'] and man['remove'] == ['data/old-only.txt'],
          'the patch holds the changed files and removes the old one', json.dumps({'files': [f['path'] for f in man['files']], 'remove': man['remove']}))
    srv = Server(site, dl)
    latest = {'format': 1, 'app': 'betterspice', 'version': a.to_version, 'commit': 'test', 'date': time.strftime('%Y-%m-%d'),
              'notes': 'The update test of V5.', 'download_base': srv.url('/dl'),
              'packages': [{'asset': asset, 'platform': 'windows-x64', 'kind': 'patch', 'min_from': a.from_version,
                            'size': os.path.getsize(os.path.join(dl, asset)), 'sha256': sha(os.path.join(dl, asset))}]}
    lj = os.path.join(site, 'latest.json')
    open(lj, 'w', newline='\n').write(json.dumps(latest, indent=1))
    sig = run([a.bs_patch, 'sign', '--key', key, lj]).strip().split()[-1]
    open(os.path.join(site, 'latest.json.sig'), 'w', newline='\n').write(sig)
    old_hashes, new_hashes = tree_hashes(old), tree_hashes(new)
    try:
        for sc in a.only.split(','):
            scenario(a, sc, work, old, srv, public, old_hashes, new_hashes)
    finally:
        srv.close()
    print('ALL PASS' if not fails else f'{fails} FAILED', flush=True)
    return 1 if fails else 0


def start(a, install, scratch, env):
    app = RealExe(os.path.join(install, 'betterspice.exe'), scratch, port=a.port, identifier=a.identifier, env=env)
    app.start()
    return app


def node(a, app, sc, phase, install, extra):
    e = dict(os.environ)
    e.update({'BS_CDP': app.cdp, 'BS_SCRATCH': app.scratch, 'BS_PID': str(app.pid)})
    cmd = ['node', os.path.join(HERE, 'update-local-exe.mjs'), '--scenario', sc, '--phase', phase, '--install', install,
           '--from', a.from_version, '--to', a.to_version, '--shots', os.path.join(app.scratch, 'shots'), *extra]
    try:
        r = subprocess.run(cmd, env=e, timeout=a.timeout, stdin=subprocess.DEVNULL, capture_output=True, text=True)
    except subprocess.TimeoutExpired:
        check(False, f'{sc} {phase}: the window script timed out after {a.timeout} s')
        return
    for line in r.stdout.splitlines():
        print(f'  [{sc} {phase}] {line}', flush=True)
        if line.startswith('FAIL'):
            global fails
            fails += 1
    if r.returncode not in (0, 1):
        check(False, f'{sc} {phase}: the window script ended with {r.returncode}', r.stderr[-400:])


def scenario(a, sc, work, old, srv, public, old_hashes, new_hashes):
    print(f'=== {sc}', flush=True)
    base = os.path.join(work, sc)
    install, scratch = os.path.join(base, 'install'), os.path.join(base, 'scratch')
    shutil.copytree(old, install)
    os.makedirs(scratch)
    env = {'BS_UPDATE_SITE': srv.url('/update'), 'BS_UPDATE_API': srv.url('/gh'), 'BS_UPDATE_TOKEN': '', 'BS_UPDATE_PRERELEASE': ''}
    if sc != 'untrusted':
        env['BSPICE_TEST_UPDATE_KEY'] = public
    if sc == 'fail':
        env['BS_PATCH_TEST_FAIL_AT'] = '1'
    if sc.startswith('cut'):
        # cut, cut0, cut1, ...: the process ends before step N of the install (default 1)
        env['BS_PATCH_TEST_EXIT_AT'] = sc[3:] or '1'
    n0 = len(srv.seen)
    app = start(a, install, scratch, env)
    try:
        node(a, app, sc, '1', install, [])
        if sc.startswith('cut'):
            # the install ends the process (exit 99) half way: wait for it, then start again without the cut
            for _ in range(60):
                if not app.alive():
                    break
                time.sleep(0.5)
            check(not app.alive() and app.exit_code() == 99, f'{sc}: the process ended half way through the install', f'exit {app.exit_code()}')
            check(os.path.isdir(os.path.join(install, '.bs-update')), f'{sc}: it left its journal for the next start')
    finally:
        app.stop()
    if sc.startswith('cut'):
        env.pop('BS_PATCH_TEST_EXIT_AT')
        for phase in ('2', '3'):
            app = start(a, install, scratch, env)
            try:
                node(a, app, sc, phase, install, [])
            finally:
                app.stop()
    got = tree_hashes(install)
    if sc == 'full':
        check(got == new_hashes, 'full: the install folder is now the new tree, file for file', json.dumps(sorted(set(got) ^ set(new_hashes))))
    else:
        check(got == old_hashes, f'{sc}: the install folder is the old tree, file for file', json.dumps(sorted(k for k in set(got) | set(old_hashes) if got.get(k) != old_hashes.get(k))))
    seen = srv.seen[n0:]
    dl = [p for p in seen if p.startswith('/dl/')]
    check(any(p.startswith('/update/latest.json') for p in seen), f'{sc}: the app asked the local site', json.dumps(seen[:6]))
    if sc == 'untrusted':
        check(not dl, 'untrusted: nothing was downloaded', json.dumps(dl))
    else:
        check(len(dl) >= 1, f'{sc}: the patch was downloaded from the local server', json.dumps(dl))


if __name__ == '__main__':
    sys.exit(main())
