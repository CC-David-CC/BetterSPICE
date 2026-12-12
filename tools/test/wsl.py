#!/usr/bin/env python3
"""Linux runs of the cargo tests (P01) and the UI node tests (P03) in a THROWAWAY WSL distro of our own.

  python tools/test/wsl.py setup            import the distro wp5lin from D:/BetterSPICE-temp/wsl/wp5-base.tar (once)
  python tools/test/wsl.py cargo            sync the working tree, cargo test --profile quick (target on the distro's ext4)
  python tools/test/wsl.py ui [tests...]    sync the working tree, npm ci if needed, node --test over ui/tests (or the
                                            named ones, e.g. tests/axis-digits.test.mjs)
  python tools/test/wsl.py destroy          unregister wp5lin (only that name)
  python tools/test/wsl.py env              print the variables the Linux runs get from this shell (no wsl started)
  python tools/test/wsl.py plan [tests...]  print the exact bash commands cargo and ui would run (no wsl started)
Never touches any other distro: the name is fixed here and every wsl call names it with -d. Set BS_WSL_DISTRO only for another
throwaway distro made for this suite. BS_WSL_SRC (default /root/bs) is the checkout inside it: another folder lets a
second run go beside a lane that is running there. The cargo and node output is printed as it comes, run_tier.py counts it.
wsl.exe passes none of this shell's variables into the distro, so BS_REQUIRE_ALL (the tier runner's "a skip is a
failure" switch) and a Linux BSPICE_NGSPICE are put into the commands below explicitly.
"""
import os, re, shlex, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
DISTRO = os.environ.get('BS_WSL_DISTRO', 'wp5lin')
FORBIDDEN = {'TokU', 'TokA', 'P2U', 'P2A', 'P2N', 'P2I', 'Ubuntu-24.04'}
TAR = os.environ.get('BS_WSL_TAR', 'D:/BetterSPICE-temp/wsl/wp5-base.tar')
DISK = os.environ.get('BS_WSL_DIR', 'D:/BetterSPICE-temp/wsl/wp5')
SRC = os.environ.get('BS_WSL_SRC', '/root/bs')
assert SRC.startswith('/root/') and ' ' not in SRC and SRC.rstrip('/') != '/root', 'BS_WSL_SRC must be a folder under /root'
PATHADD = '/opt/node22/bin'  # node 22 ships in the base image


def wsl(args, **kw):
    assert DISTRO not in FORBIDDEN, 'refusing to touch ' + DISTRO
    return subprocess.run(['wsl.exe', '-d', DISTRO, '--cd', '/root', '-e', *args], stdin=subprocess.DEVNULL, **kw)


def to_linux(p):
    """A Windows path as the distro sees it (D:/x or D:\\x -> /mnt/d/x); a Linux path as it is; anything else None."""
    p = p.strip()
    if p.startswith('/'):
        return p
    m = re.match(r'^([A-Za-z]):[\\/](.*)$', p)
    return f'/mnt/{m.group(1).lower()}/' + m.group(2).replace('\\', '/') if m else None


# data folders the tests read from a variable, forwarded as /mnt paths (read only)
DATA_VARS = ('BSPICE_MODELS', 'BSPICE_LTSPICE_NETS', 'BS_ALTIUM_SAMPLES', 'BSPICE_P28_VENDOR')


def linux_exports():
    """Variables the Linux runs inherit from the tier. wsl.exe starts the distro with none of this shell's variables, so
    without this the cargo lane ran with no BS_REQUIRE_ALL and its ngspice tests printed their skip line and counted as
    passes (the release switch never reached them). BSPICE_NGSPICE is forwarded only as a Linux path: a Windows path
    means nothing in the distro. BS_WSL_NGSPICE names the Linux library when BSPICE_NGSPICE is the Windows one (a
    weekly run has both lanes): the libngspice.so of the Linux package, unpacked in the distro. The DATA_VARS are
    forwarded with their drive paths as /mnt paths."""
    out = []
    if 'BS_REQUIRE_ALL' in os.environ:
        out.append('BS_REQUIRE_ALL=' + shlex.quote(os.environ['BS_REQUIRE_ALL']))
    ng = os.environ.get('BSPICE_NGSPICE', '')
    if not ng.startswith('/'):
        ng = os.environ.get('BS_WSL_NGSPICE', '')
    if ng.startswith('/'):
        out.append('BSPICE_NGSPICE=' + shlex.quote(ng))
    for v in DATA_VARS:
        p = to_linux(os.environ.get(v, ''))
        if p:
            out.append(f'{v}=' + shlex.quote(p))
    return out


def local_tests_linux():
    """The git-ignored local-tests.txt (folders on this PC) with every drive path as the distro sees it, or None."""
    f = os.path.join(REPO, 'local-tests.txt')
    if not os.path.isfile(f):
        return None
    out = []
    for line in open(f, encoding='utf-8').read().splitlines():
        k, sep, v = line.partition('=')
        if line.lstrip().startswith('#') or not sep:
            out.append(line)
            continue
        if v.strip().lower().endswith('.exe'):  # a Windows program (bspice_python) means nothing in the distro
            continue
        out.append(k + '= ' + '; '.join(to_linux(x) or x.strip() for x in v.split(';') if x.strip()))
    return '\n'.join(out) + '\n'


def env_prefix():
    """`export ... && ` for [`linux_exports`], or nothing."""
    v = linux_exports()
    return ('export ' + ' '.join(v) + ' && ') if v else ''


def cargo_command():
    jobs = int(os.environ.get('CARGO_BUILD_JOBS', '3'))
    # bs-py builds as on Unix for its wheel (extension-module: no libpython on the link line, the distro has none), and the
    # Linux wheel is packed first, so its Rust check (wheel_record) runs on it
    return (f'export PATH={PATHADD}:$PATH; cd {SRC} && export CARGO_BUILD_JOBS={jobs} CARGO_TARGET_DIR=/root/target && '
            f'{env_prefix()}'
            f'{{ cargo build --profile quick -p bs-py --features extension-module > /tmp/bs-py.log 2>&1 && rm -rf /root/wheel && '
            f'python3 tools/py/wheel.py build --module /root/target/quick/libbetterspice.so --out /root/wheel --platform linux_x86_64 >> /tmp/bs-py.log 2>&1 || '
            f'{{ tail -20 /tmp/bs-py.log; exit 3; }}; }} && export BSPICE_PY_WHEEL="$(ls /root/wheel/betterspice-*.whl)" BSPICE_PYTHON=python3 && '
            f'cargo test --profile quick --workspace --exclude betterspice --features bs-py/extension-module --lib --bins --tests --no-fail-fast -- --nocapture 2>&1')


def ui_command(tests):
    # the tests that run bspice get a Linux one built from the copy (the cargo lane's target, so it is built once); a
    # Windows BSPICE_BIN means nothing here, and without one they skipped, which BS_REQUIRE_ALL counts as failures
    jobs = int(os.environ.get('CARGO_BUILD_JOBS', '3'))
    exe = '/root/target/quick/bspice'
    return (f'export PATH={PATHADD}:$PATH BS_MIRROR_RULES={SRC}/.bs-mirror-rules; cd {SRC} && '
            f'{{ CARGO_BUILD_JOBS={jobs} CARGO_TARGET_DIR=/root/target cargo build --profile quick -p bs-cli --bin bspice > /tmp/bspice.log 2>&1 || '
            f'{{ tail -20 /tmp/bspice.log; exit 3; }}; }} && cd ui && '
            f'([ -d node_modules ] || cp -a /root/src/ui/node_modules . 2>/dev/null || cp -a /root/bs/ui/node_modules . 2>/dev/null || npm ci --no-audit --no-fund >/tmp/npm.log 2>&1 || {{ tail -20 /tmp/npm.log; exit 3; }}) && '
            f'{env_prefix()}BSPICE={exe} BSPICE_BIN={exe} node --test --test-concurrency=4 {tests} 2>&1')


def registered():
    out = subprocess.run(['wsl.exe', '-l', '-q'], capture_output=True, stdin=subprocess.DEVNULL).stdout.decode('utf-16-le', 'ignore')
    return DISTRO in [l.strip() for l in out.splitlines()]


def setup():
    assert DISTRO not in FORBIDDEN
    if registered():
        return 0
    if not os.path.exists(TAR):
        print(f'wsl: {TAR} is missing (export a stopped, read-only copy of a Linux distro first)')
        return 2
    os.makedirs(DISK, exist_ok=True)
    return subprocess.run(['wsl.exe', '--import', DISTRO, DISK, TAR, '--version', '2'], stdin=subprocess.DEVNULL).returncode


PRUNE = (f'cd {SRC} && LC_ALL=C sort -u > /tmp/bs-want && '
         'find crates src-tauri ui/src ui/tests tools \\( -name target -o -name node_modules -o -name __pycache__ '
         '-o -path src-tauri/binaries -o -path src-tauri/gen \\) -prune -o -type f -print 2>/dev/null | LC_ALL=C sort > /tmp/bs-have && '
         "LC_ALL=C comm -23 /tmp/bs-have /tmp/bs-want > /tmp/bs-stale; xargs -r -d '\\n' rm -f -- < /tmp/bs-stale; "
         'echo "wsl: $(wc -l < /tmp/bs-stale) stale file(s) dropped from the copy" >&2')


def sync():
    """working tree (tracked + untracked, not ignored, deleted files dropped) plus the built WASM package into /root/bs."""
    files = subprocess.run(['git', '-C', REPO, 'ls-files', '-z', '-c', '-o', '--exclude-standard'], capture_output=True).stdout.split(b'\0')
    files = [f.decode() for f in files if f and os.path.exists(os.path.join(REPO, f.decode()))]
    # the copy has no .git: tools/codedocs/check.mjs reads this list (the git file list, without the built WASM package) instead of `git ls-files`
    gitlist = os.path.join(os.environ.get('TMP', '.'), 'wsl-gitfiles.txt')
    tracked = subprocess.run(['git', '-C', REPO, 'ls-files', '-z'], capture_output=True).stdout.split(b'\0')  # what git ls-files gives on Windows
    open(gitlist, 'w', encoding='utf-8', newline='\n').write('\n'.join(f.decode() for f in tracked if f) + '\n')
    pkg = 'ui/src/engine/wasm/pkg'
    for f in os.listdir(os.path.join(REPO, pkg)):
        files.append(f'{pkg}/{f}')
    # the web build's page and share picture (git-ignored ui/dist-web, built on Windows): web-share-preview reads them
    for f in ('ui/dist-web/index.html', 'ui/dist-web/og-app.png'):
        if os.path.isfile(os.path.join(REPO, f)):
            files.append(f)
    # the site's source pages (git-ignored the design mockup, on this PC only): the voice lint reads them as
    # tools/voice/texts.mjs websiteFiles lists them, and skipped without them
    site = 'the design mockup'
    if os.path.isdir(os.path.join(REPO, site)):
        for f in sorted(os.listdir(os.path.join(REPO, site))):
            if f.endswith('.html') or f in ('llms.txt', 'robots.txt'):
                files.append(f'{site}/{f}')
        for sub in ('calc/index.html', 'view/index.html'):
            if os.path.isfile(os.path.join(REPO, site, sub)):
                files.append(f'{site}/{sub}')
        for dp, _, fs in os.walk(os.path.join(REPO, site, 'calculators')):
            files += [os.path.relpath(os.path.join(dp, f), REPO).replace(os.sep, '/') for f in fs if f.endswith('.html')]
    lst = os.path.join(os.environ.get('TMP', '.'), 'wsl-files.txt')
    open(lst, 'w', encoding='utf-8', newline='\n').write('\n'.join(dict.fromkeys(files)) + '\n')
    wsl(['bash', '-c', f'mkdir -p {SRC}'])
    p1 = subprocess.Popen(['tar', '-cf', '-', '-T', lst], cwd=REPO, stdout=subprocess.PIPE, stdin=subprocess.DEVNULL)
    p2 = subprocess.Popen(['wsl.exe', '-d', DISTRO, '--cd', '/root', '-e', 'tar', '-xf', '-', '-C', SRC], stdin=p1.stdout)
    p1.stdout.close()
    rc = p2.wait()
    # tar only adds: a file deleted or moved since the last sync stayed in the copy, and cargo built it (the old
    # crates/bs-engine/tests/subckt.rs, merged into tests/it on 6 Dec, broke wsl-cargo). Such files are dropped from the
    # source trees; build output, node_modules and the ignored folders stay.
    if rc == 0:
        with open(lst, 'rb') as g:
            rc = subprocess.run(['wsl.exe', '-d', DISTRO, '--cd', '/root', '-e', 'bash', '-c', PRUNE], stdin=g).returncode
    with open(gitlist, 'rb') as g:
        rc = rc or subprocess.run(['wsl.exe', '-d', DISTRO, '--cd', '/root', '-e', 'bash', '-c', f'cat > {SRC}/.bs-git-files'], stdin=g).returncode
    # the tests that read this PC's folders (real_projects.rs and others) find them through local-tests.txt
    lt = local_tests_linux()
    if rc == 0 and lt is not None:
        rc = subprocess.run(['wsl.exe', '-d', DISTRO, '--cd', '/root', '-e', 'bash', '-c', f'cat > {SRC}/local-tests.txt'],
                            input=lt.encode('utf-8')).returncode
    # the README check also needs the public mirror's rules (BS_MIRROR_RULES or git config bspice.mirrorRules); the copy has no git config
    rules = os.environ.get('BS_MIRROR_RULES') or subprocess.run(['git', '-C', REPO, 'config', '--get', 'bspice.mirrorRules'], capture_output=True, text=True).stdout.strip()
    if rc == 0 and rules and os.path.isfile(os.path.join(rules, 'public-exclude.txt')):
        with open(os.path.join(rules, 'public-exclude.txt'), 'rb') as g:
            rc = subprocess.run(['wsl.exe', '-d', DISTRO, '--cd', '/root', '-e', 'bash', '-c', f'mkdir -p {SRC}/.bs-mirror-rules && cat > {SRC}/.bs-mirror-rules/public-exclude.txt'], stdin=g).returncode
    return rc


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'setup'
    if cmd == 'env':  # the variables the distro commands get: checked without starting wsl
        print(' '.join(linux_exports()))
        return 0
    if cmd == 'plan':  # the exact commands, for the self test (no wsl started)
        tests = ' '.join(shlex.quote(t) for t in sys.argv[2:]) or 'tests/*.test.mjs'
        print('cargo: ' + cargo_command())
        print('ui: ' + ui_command(tests))
        return 0
    if cmd == 'setup':
        return setup()
    if cmd == 'destroy':
        assert DISTRO not in FORBIDDEN
        return subprocess.run(['wsl.exe', '--unregister', DISTRO], stdin=subprocess.DEVNULL).returncode
    if setup():
        return 2
    if sync():
        print('wsl: sync failed')
        return 2
    if cmd == 'cargo':
        return wsl(['bash', '-lc', cargo_command()]).returncode
    if cmd == 'ui':
        tests = ' '.join(shlex.quote(t) for t in sys.argv[2:]) or 'tests/*.test.mjs'
        p = wsl(['bash', '-lc', ui_command(tests)], capture_output=True, text=True, encoding='utf-8', errors='replace')
        sys.stdout.write(p.stdout)
        sys.stdout.flush()
        if p.stderr:
            sys.stderr.write(p.stderr)
            sys.stderr.flush()
        if p.returncode == 0:
            # the same rule as tools/test/ui_tests.py: under BS_REQUIRE_ALL a skipped node test is a failure, and the
            # window's own run_tier.py only sees the node summary (a skip is a skip, never a pass)
            m = re.findall(r'^[ℹ#]\s*skipped\s+(\d+)\s*$', p.stdout, re.M)
            skipped = int(m[-1]) if m else 0
            if skipped and os.environ.get('BS_REQUIRE_ALL', '').strip().lower() not in ('', '0', 'false'):
                print(f'wsl: FAIL: BS_REQUIRE_ALL=1 and {skipped} node test(s) were skipped; a skip counts as a failure', file=sys.stderr, flush=True)
                return 1
        return p.returncode
    print('usage: wsl.py setup | cargo | ui | destroy | env | plan')
    return 2


if __name__ == '__main__':
    sys.exit(main())
