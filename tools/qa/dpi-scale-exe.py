#!/usr/bin/env python3
"""V5 (1.0.0): the real exe at 125 % and 150 % display scaling (tools/qa/dpi-scale-exe.mjs), one app start per screen.

  python tools/qa/dpi-scale-exe.py --exe <harness exe (feature test-dialogs)> [--screens 1.25:1920x1080,1.5:1920x1080,...]
                                   [--scratch DIR]

Each screen: the window is seeded to the screen's work area (its saved placement, window.json: the whole width, the height
less a 48 px taskbar and a title bar, both scaled), and BSPICE_TEST_SCALE gives its WebView2 the screen's scale. The window
must fit one of this PC's monitors (else the app keeps its default size and the CSS-size check says so).
Prints the PASS / FAIL lines; exit code 1 on a failure, 2 when the exe has no test hook.
"""
import argparse, json, os, re, shutil, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from real_exe_lib import RealExe  # noqa: E402

SCREENS = '1.25:1920x1080,1.5:1920x1080,1.25:2560x1440,1.5:2560x1440'


def exe_facts(exe):
    data = open(exe, 'rb').read()
    ident = re.search(rb'app\.betterspice\.[a-z0-9]+', data)
    port = re.search(rb'--remote-debugging-port=(\d{4,5})', data)
    return (ident.group(0).decode() if ident else None, int(port.group(1)) if port else None, b'BSPICE_TEST_SCALE' in data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--exe', required=True)
    ap.add_argument('--screens', default=SCREENS)
    ap.add_argument('--scratch', default='D:/BetterSPICE-temp/agents/v5/dpi-scratch')
    ap.add_argument('--timeout', type=int, default=300)
    a = ap.parse_args()
    ident, port, hook = exe_facts(a.exe)
    if not hook:
        print('the exe has no display-scale test hook (build it with the test-dialogs feature): skipped')
        return 2
    rc = 0
    for item in a.screens.split(','):
        scale, screen = item.split(':')
        sw, sh = (int(x) for x in screen.split('x'))
        s = float(scale)
        # inner size of a maximised-looking window: the full width, the height less the taskbar (48 px at 100 %) and the
        # title bar (about 31 px at 100 %), both scaled
        w, h = sw, sh - round(48 * s) - round(31 * s)
        scratch = os.path.abspath(os.path.join(a.scratch, f'{scale}-{screen}'))
        shutil.rmtree(scratch, ignore_errors=True)
        seed = os.path.join(scratch, 'seed')
        os.makedirs(seed)
        open(os.path.join(seed, 'window.json'), 'w').write(json.dumps({'x': 0, 'y': 0, 'w': w, 'h': h, 'maximized': False}))
        env = {'BSPICE_TEST_SCALE': scale}
        app = RealExe(a.exe, scratch, port=port, identifier=ident, env=env, seed=seed)
        try:
            app.start()
            e = dict(os.environ, BS_CDP=app.cdp, BS_SCRATCH=scratch, BS_PID=str(app.pid), BS_DPI_SCALE=scale, BS_DPI_SCREEN=screen, BS_DPI_WINDOW=f'{w}x{h}')
            r = subprocess.run(['node', os.path.join(HERE, 'dpi-scale-exe.mjs')], env=e, timeout=a.timeout, stdin=subprocess.DEVNULL)
            rc = rc or r.returncode
        except subprocess.TimeoutExpired:
            print(f'FAIL {screen} at {scale}: timed out after {a.timeout} s')
            rc = 1
        finally:
            app.stop()
    return 1 if rc else 0


if __name__ == '__main__':
    sys.exit(main())
