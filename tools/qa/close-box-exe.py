#!/usr/bin/env python3
"""V5 (1.0.0): the Save / Don't save / Cancel box on close, on the real exe: the four phases of tools/qa/close-box-exe.mjs,
one app start each, the same scratch folder (its settings folder is what the next start finds).

  python tools/qa/close-box-exe.py --exe <harness exe (feature test-dialogs)> [--scratch DIR]

The private identifier and the debug port are read from the exe (tools/qa/harness-build.sh or tools/test/harness.sh).
Prints the PASS / FAIL lines; exit code 1 on a failure, 2 when the exe has no test hook.
"""
import argparse, os, re, shutil, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from real_exe_lib import RealExe  # noqa: E402


def exe_facts(exe):
    data = open(exe, 'rb').read()
    ident = re.search(rb'app\.betterspice\.[a-z0-9]+', data)
    port = re.search(rb'--remote-debugging-port=(\d{4,5})', data)
    return (ident.group(0).decode() if ident else None, int(port.group(1)) if port else None, b'BSPICE_TEST_MESSAGE_FILE' in data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--exe', required=True)
    ap.add_argument('--scratch', default='D:/BetterSPICE-temp/agents/v5/close-scratch')
    ap.add_argument('--timeout', type=int, default=240)
    a = ap.parse_args()
    ident, port, hook = exe_facts(a.exe)
    if not hook:
        print('the exe has no message-box test hook (build it with the test-dialogs feature): skipped')
        return 2
    s = os.path.abspath(a.scratch)
    shutil.rmtree(s, ignore_errors=True)
    os.makedirs(s)
    env = {'BSPICE_TEST_MESSAGE_FILE': os.path.join(s, 'msg.txt'), 'BSPICE_TEST_DIALOG_FILE': os.path.join(s, 'dlg.txt')}
    rc = 0
    for phase in ('1', '2', '3', '4'):
        app = RealExe(a.exe, s, port=port, identifier=ident, env=env)
        try:
            app.start()
            e = dict(os.environ, BS_CDP=app.cdp, BS_SCRATCH=s, BS_PID=str(app.pid), **env)
            r = subprocess.run(['node', os.path.join(HERE, 'close-box-exe.mjs'), '--phase', phase], env=e, timeout=a.timeout, stdin=subprocess.DEVNULL)
            rc = rc or r.returncode
        except subprocess.TimeoutExpired:
            print(f'FAIL phase {phase} timed out after {a.timeout} s')
            rc = 1
        finally:
            app.stop()
        if rc:
            break
    return 1 if rc else 0


if __name__ == '__main__':
    sys.exit(main())
