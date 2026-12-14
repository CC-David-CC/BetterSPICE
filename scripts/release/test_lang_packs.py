#!/usr/bin/env python3
"""Tests for the language packs release (lang_packs.py build, install-pack.ps1, install-pack.sh).

  python scripts/release/test_lang_packs.py [--scripts DIR] [--no-wsl] [--exe cg-app.exe --scratch DIR [--identifier ID --port N]]

Everything runs in D:/BetterSPICE-temp/agents/lp1/test. The installers write into a temp APPDATA (Windows) or temp HOME
(WSL), never into the real settings folder. With --exe the real app (hidden desktop, tools/qa/real-exe.py) must list a
pack installed while it runs. `--scripts EMPTYDIR` shows the "before" state: no install scripts, the tests fail.
"""
import argparse, functools, http.server, json, os, shutil, subprocess, sys, threading

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
import lang_packs as lp

W = os.environ.get('LP_TEST_DIR', 'D:/BetterSPICE-temp/agents/lp1/test')
results = []


def check(name, ok, note=''):
    results.append(ok)
    print(('ok   ' if ok else 'FAIL ') + name + (' - ' + note if note and not ok else ''), flush=True)


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(obj, f, ensure_ascii=False)


def serve(directory):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=directory))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def run(cmd, env=None, timeout=60):
    e = dict(os.environ)
    e.update(env or {})
    r = subprocess.run(cmd, env=e, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, encoding='utf-8', errors='replace')
    return r.returncode, (r.stdout + r.stderr)


def make_src(name):
    """A source folder: the real en.json plus the test pack xt (a made-up language) and optional extra packs."""
    src = os.path.join(W, name)
    shutil.rmtree(src, ignore_errors=True)
    os.makedirs(src)
    shutil.copyfile(os.path.join(lp.DEFAULT_SRC, 'en.json'), os.path.join(src, 'en.json'))
    write(os.path.join(src, 'xt.json'), {
        '_language_native': 'Testlang', '_language_english': 'Test language', '_code': 'xt', '_author': 'Test', '_version': '1.0.0',
        'Languages': 'XT-Jezyki', 'File': 'XT-Plik',
        '{x} of {x}': '{2} z {1}',
    })
    return src


# ---- build ------------------------------------------------------------------------------------------------------

def test_build(scripts):
    src = make_src('src-good')
    out = os.path.join(W, 'out-good')
    rc = lp.build(src, out, scripts=scripts)
    check('build: a good pack builds', rc == 0)
    if rc != 0:
        return None
    idx = json.load(open(os.path.join(out, 'packs.json'), encoding='utf-8'))
    p = idx['packs'][0]
    check('build: packs.json holds id, names, author, version, coverage, size, sha256',
          p['id'] == 'xt' and p['native'] == 'Testlang' and p['author'] == 'Test' and p['version'] == '1.0.0' and p['done'] > 0 and p['coverage'] < 1
          and p['size'] == os.path.getsize(os.path.join(out, 'xt.json')) and p['sha256'] == lp.sha256(os.path.join(out, 'xt.json')))
    check('build: packs.tsv and both install scripts are in the output',
          open(os.path.join(out, 'packs.tsv'), encoding='utf-8').read().startswith('xt\t') and all(os.path.isfile(os.path.join(out, s)) for s in lp.SCRIPTS))
    # planted bad packs
    for name, body, why in [
        ('placeholder', {'{x} of {x}': '{x}'}, 'a placeholder dropped'),
        ('numbered', {'{x} of {x}': '{1} z {3}'}, 'numbers not 1..n'),
        ('twice', {'{x} of {x}': '{1} z {1}'}, 'a number used twice'),
        ('mixed', {'{x} of {x}': '{x} z {1}'}, 'mixed placeholders'),
        ('notstr', {'File': 5}, 'a value that is not a string'),
    ]:
        s = make_src('src-bad-' + name)
        write(os.path.join(s, 'xt.json'), body)
        rc = lp.build(s, os.path.join(W, 'out-bad-' + name))
        check(f'build: refuses {why}', rc == 1 and not os.path.exists(os.path.join(W, 'out-bad-' + name)))
    # numbered fills may leave one out (a plural ending), as the app and pack-check.mjs read them
    s = make_src('src-drop')
    write(os.path.join(s, 'xt.json'), {'{x} of {x}': 'z {2}'})
    check('build: a numbered fill left out builds', lp.build(s, os.path.join(W, 'out-drop')) == 0)
    s = make_src('src-bad-id')
    write(os.path.join(s, 'bad name.json'), {'File': 'x'})
    check('build: refuses a pack id with a space', lp.build(s, os.path.join(W, 'out-bad-id')) == 1)
    s = make_src('src-bad-json')
    open(os.path.join(s, 'xt.json'), 'w').write('{nope')
    check('build: refuses a file that is not JSON', lp.build(s, os.path.join(W, 'out-bad-json')) == 1)
    return out


def test_publish_dry(out):
    rc, txt = run([sys.executable, os.path.join(HERE, 'lang_packs.py'), 'publish', '--out', out, '--dry-run'])
    check('publish --dry-run prints the gh commands and runs nothing',
          rc == 0 and 'gh release upload language-packs' in txt and '--clobber' in txt and 'xt.json' in txt and 'packs.json' in txt and 'install-pack.sh' in txt, txt[-300:])


def test_site(out):
    src = os.path.join(ROOT, 'ui-mockups', 'website-v4', 'contact.html')
    if not os.path.isfile(src):
        print('skip site test (site source not in this checkout)')
        return
    d = os.path.join(W, 'site')
    shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d)
    shutil.copyfile(src, os.path.join(d, 'contact.html'))
    rc = lp.site(d, out)
    t = open(os.path.join(d, 'languages.html'), encoding='utf-8').read()
    check('site: languages.html lists each pack with its download link and the install lines',
          rc == 0 and 'Testlang' in t and f'{lp.BASE_URL}/xt.json' in t and 'install-pack.ps1' in t and 'install-pack.sh' in t)
    check('site: the footer links the page', 'href="languages.html"' in open(os.path.join(d, 'contact.html'), encoding='utf-8').read())


# ---- Windows ----------------------------------------------------------------------------------------------------

def test_windows(out):
    srv = serve(out)
    url = f'http://127.0.0.1:{srv.server_address[1]}'
    ps = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass']

    def appdata(n):
        d = os.path.join(W, 'appdata-' + n)
        shutil.rmtree(d, ignore_errors=True)
        os.makedirs(d)
        return d

    def target(d):
        return os.path.join(d, 'BetterSPICE', 'lang', 'xt.json')

    d = appdata('irm-iex')
    rc, txt = run(ps + ['-Command', f'irm {url}/install-pack.ps1 | iex'], {'APPDATA': d, 'BSPICE_PACKS_URL': url})
    check('windows: irm | iex installs all packs into %APPDATA%/BetterSPICE/lang', rc == 0 and os.path.isfile(target(d)), txt[-300:])
    check('windows: the installed file is the built file',
          os.path.isfile(target(d)) and lp.sha256(target(d)) == lp.sha256(os.path.join(out, 'xt.json')))
    d = appdata('one')
    rc, txt = run(ps + ['-Command', f'& ([scriptblock]::Create((irm {url}/install-pack.ps1))) xt'], {'APPDATA': d, 'BSPICE_PACKS_URL': url})
    check('windows: one named pack installs', rc == 0 and os.path.isfile(target(d)), txt[-300:])
    rc, txt = run(ps + ['-File', os.path.join(out, 'install-pack.ps1'), 'nope'], {'APPDATA': d, 'BSPICE_PACKS_URL': url})
    check('windows: an unknown pack name fails and says which exist', rc != 0 and 'xt' in txt, txt[-300:])
    d = appdata('folder')
    rc, txt = run(ps + ['-File', os.path.join(out, 'install-pack.ps1'), 'all'], {'APPDATA': d, 'BSPICE_PACKS_URL': out})
    check('windows: a local folder works as the source', rc == 0 and os.path.isfile(target(d)), txt[-300:])
    # tampered download: the checksum must stop it and leave nothing
    bad = os.path.join(W, 'out-tampered')
    shutil.rmtree(bad, ignore_errors=True)
    shutil.copytree(out, bad)
    with open(os.path.join(bad, 'xt.json'), 'ab') as f:
        f.write(b' ')
    d = appdata('tampered')
    rc, txt = run(ps + ['-File', os.path.join(out, 'install-pack.ps1'), 'xt'], {'APPDATA': d, 'BSPICE_PACKS_URL': bad})
    check('windows: a changed file fails the checksum and nothing is installed', rc != 0 and 'checksum' in txt and not os.path.exists(target(d)), txt[-300:])
    srv.shutdown()


# ---- Linux (WSL) and macOS ----------------------------------------------------------------------------------------

def wsl_path(p):
    p = os.path.abspath(p).replace('\\', '/')
    return '/mnt/' + p[0].lower() + p[2:]


def test_linux(out):
    o = wsl_path(out)
    script = f'''
set -e
H=$(mktemp -d /tmp/lp1-home.XXXXXX)
cd {o} && python3 -m http.server 18765 --bind 127.0.0.1 >/dev/null 2>&1 &
P=$!
sleep 1
trap 'kill $P 2>/dev/null; rm -rf "$H"' EXIT
echo "A: all packs, HOME only"
env -u XDG_CONFIG_HOME HOME="$H" BSPICE_PACKS_URL=http://127.0.0.1:18765 sh -c 'curl -fsSL http://127.0.0.1:18765/install-pack.sh | sh'
test -f "$H/.config/BetterSPICE/lang/xt.json" && echo "A-OK"
echo "B: XDG_CONFIG_HOME wins"
mkdir -p "$H/xdg"
HOME="$H" XDG_CONFIG_HOME="$H/xdg" BSPICE_PACKS_URL=http://127.0.0.1:18765 sh -c 'curl -fsSL http://127.0.0.1:18765/install-pack.sh | sh -s -- xt'
test -f "$H/xdg/BetterSPICE/lang/xt.json" && echo "B-OK"
echo "C: same bytes"
cmp "$H/xdg/BetterSPICE/lang/xt.json" {o}/xt.json && echo "C-OK"
echo "D: unknown name fails"
if HOME="$H" BSPICE_PACKS_URL=http://127.0.0.1:18765 sh {o}/install-pack.sh nope 2>/dev/null; then echo "D-BAD"; else echo "D-OK"; fi
echo "E: tampered file fails, nothing installed"
T=$(mktemp -d /tmp/lp1-bad.XXXXXX); cp {o}/* $T/; printf ' ' >> $T/xt.json
rm -rf "$H/.config"
if HOME="$H" BSPICE_PACKS_URL=$T sh {o}/install-pack.sh xt 2>/dev/null; then echo "E-BAD"; elif [ ! -e "$H/.config/BetterSPICE/lang/xt.json" ]; then echo "E-OK"; fi
rm -rf $T
'''
    sp = os.path.join(W, 'linux-test.sh')
    open(sp, 'w', encoding='utf-8', newline='\n').write(script)
    rc, txt = run(['wsl', '-d', 'Ubuntu-24.04', '--', 'sh', wsl_path(sp)], timeout=120)
    txt = txt.replace('\x00', '')
    for tag, name in [('A', 'linux: curl | sh installs into ~/.config/BetterSPICE/lang'), ('B', 'linux: XDG_CONFIG_HOME is honoured'),
                      ('C', 'linux: the installed file is the built file'), ('D', 'linux: an unknown pack name fails'),
                      ('E', 'linux: a changed file fails the checksum and nothing is installed')]:
        check(name, f'{tag}-OK' in txt, txt[-400:])


def test_mac_syntax():
    sh = os.path.join(HERE, 'install-pack.sh')
    rc, txt = run(['bash', '-n', sh])
    check('macOS: install-pack.sh parses (bash -n)', rc == 0, txt)
    rc, txt = run(['sh', '-n', sh])
    check('macOS: install-pack.sh parses (sh -n)', rc == 0, txt)
    check('macOS: uses shasum when sha256sum is missing', 'shasum -a 256' in open(sh, encoding='utf-8').read())
    w = shutil.which('shellcheck')
    if w:
        rc, txt = run([w, '-s', 'sh', sh])
        check('macOS: shellcheck', rc == 0, txt)
    else:
        print('skip shellcheck (not installed)')


# ---- the real app ------------------------------------------------------------------------------------------------

def test_real_app(a, out):
    srv = serve(out)
    url = f'http://127.0.0.1:{srv.server_address[1]}'
    scratch = os.path.abspath(a.scratch)
    shutil.rmtree(scratch, ignore_errors=True)
    os.makedirs(scratch)
    cmd = [sys.executable, os.path.join(ROOT, 'tools', 'qa', 'real-exe.py'), '--exe', a.exe, '--scratch', scratch, '--timeout', '240']
    if a.identifier:
        cmd += ['--identifier', a.identifier]
    if a.port:
        cmd += ['--port', str(a.port)]
    cmd += ['--', 'node', os.path.join(ROOT, 'tools', 'qa', 'lang-pack-install-exe.mjs')]
    rc, txt = run(cmd, {'BSPICE_PACKS_URL': url, 'LP_INSTALL_PS1': os.path.join(out, 'install-pack.ps1'), 'LP_PACK_ID': 'xt'}, timeout=300)
    print(txt[-1500:])
    check('real app: lists the pack installed while it runs, and shows its texts', rc == 0, txt[-300:])
    srv.shutdown()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--scripts', default=HERE)
    ap.add_argument('--no-wsl', action='store_true')
    ap.add_argument('--exe')
    ap.add_argument('--scratch', default=os.path.join(W, 'real-scratch'))
    ap.add_argument('--identifier')
    ap.add_argument('--port', type=int)
    a = ap.parse_args()
    os.makedirs(W, exist_ok=True)
    out = test_build(a.scripts)
    if out:
        test_publish_dry(out)
        test_site(out)
        test_windows(out)
        if not a.no_wsl:
            test_linux(out)
        if a.exe:
            test_real_app(a, out)
    test_mac_syntax() if os.path.isfile(os.path.join(HERE, 'install-pack.sh')) else check('macOS: install-pack.sh exists', False)
    bad = results.count(False)
    print(f'\n{len(results) - bad} passed, {bad} failed')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
