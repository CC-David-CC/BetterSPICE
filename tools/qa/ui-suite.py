#!/usr/bin/env python3
"""Run the beta UI suite (tools/qa/ui-suite.mjs) against the real exe on a hidden desktop.

    python tools/qa/ui-suite.py --exe D:/.../cg-app.exe [--lane N] [--tier quick|prerelease|weekly] [--only ID,ID] [--family b3-10,b3-13]
                                [--scratch DIR] [--timeout S] [--examples DIR] [--bspice PATH] [--list]

The exe's private identifier and debug port are read from the exe itself. --lane N uses a copy of the exe made by
tools/qa/make-parallel-exe.py (made here when it is missing), so lanes 1, 2, 3 ... run at the same time without sharing a
single-instance mutex or a debug port. The app gets its own free BSPICE_PORT (never port 1, which the CLI tests use).
BS_UI_HOOK=1 is set when the exe has the native-dialog test hook (cargo feature test-dialogs): the file families need it and skip
without it. Prints the suite's JSON lines on stdout, the runner contract of tools/test/run_tier.py. Exit code 1: a check failed.
"""
import argparse, importlib.util, os, re, socket, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


def exe_facts(exe):
    data = open(exe, 'rb').read()
    ident = re.search(rb'app\.betterspice\.(?:[a-z0-9]*?lane\d\d|[a-z0-9]*?harness)', data)
    port = re.search(rb'--remote-debugging-port=(\d{4,5})', data)
    return (ident.group(0).decode() if ident else None, int(port.group(1)) if port else None, b'BSPICE_TEST_DIALOG_FILE' in data)


def lane_exe(exe, lane):
    spec = importlib.util.spec_from_file_location('mpe', os.path.join(HERE, 'make-parallel-exe.py'))
    mpe = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mpe)
    return mpe.ensure_lane(exe, lane)['exe']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--exe', required=True)
    ap.add_argument('--lane', type=int, default=0)
    ap.add_argument('--tier', default='quick')
    ap.add_argument('--only')
    ap.add_argument('--family')
    ap.add_argument('--scratch')
    ap.add_argument('--timeout', type=int, default=3300)
    ap.add_argument('--examples')
    ap.add_argument('--bspice')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--exact', action='store_true', help='only the checks of exactly this tier (the tiers are cumulative otherwise)')
    a = ap.parse_args()
    base_exe = os.path.abspath(a.exe)
    exe = lane_exe(base_exe, a.lane) if a.lane else base_exe
    ident, port, hook = exe_facts(exe)
    if not ident or not port:
        sys.exit(f'ui-suite: no private identifier or debug port found in {exe}: build it with tools/qa/harness-build.sh')
    base = os.path.dirname(base_exe)
    ex = a.examples or (os.path.join(base, 'examples') if os.path.isdir(os.path.join(base, 'examples')) else None)
    if a.scratch:
        scratch = os.path.abspath(a.scratch)
    else:
        parent = os.environ.get('BS_UI_TMP', os.environ.get('TMP', tempfile.gettempdir()))
        os.makedirs(parent, exist_ok=True)
        scratch = tempfile.mkdtemp(prefix=f'ui-l{a.lane}-', dir=parent)
    os.makedirs(scratch, exist_ok=True)
    env = dict(os.environ)
    env['BS_UI_HOOK'] = '1' if hook else '0'
    if a.bspice:
        env['BS_BSPICE'] = a.bspice
    queue = os.path.join(scratch, 'dialogs.txt').replace(chr(92), '/')
    cmd = [sys.executable, os.path.join(HERE, 'real-exe.py'), '--exe', exe, '--scratch', scratch, '--identifier', ident, '--port', str(port),
           '--timeout', str(a.timeout), '--env', f'BSPICE_TEST_DIALOG_FILE={queue}', '--env', f'BSPICE_PORT={free_port()}']
    ngs = os.path.join(REPO, 'vendor', 'ngspice', 'bin', 'ngspice.dll')
    if os.path.exists(ngs):
        cmd += ['--env', 'BSPICE_NGSPICE=' + ngs]
    if ex:
        cmd += ['--examples', ex]
    cmd += ['--', 'node', os.path.join(HERE, 'ui-suite.mjs'), '--tier', a.tier, '--deadline', str(max(60, a.timeout - 60))]
    if a.only:
        cmd += ['--only', a.only]
    if a.family:
        cmd += ['--family', a.family]
    if a.list:
        cmd += ['--list']
    if a.exact:
        cmd += ['--exact']
    return subprocess.run(cmd, env=env, stdin=subprocess.DEVNULL, cwd=REPO).returncode


if __name__ == '__main__':
    sys.exit(main())
