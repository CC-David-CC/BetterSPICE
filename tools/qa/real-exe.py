"""Run a Node (puppeteer-core) QA script against the real BetterSPICE exe on a hidden desktop.

  python tools/qa/real-exe.py --exe D:/.../cg-app.exe --scratch D:/.../scratch [--examples DIR] [--seed DIR] [--timeout 300] -- node tools/qa/cg-csp.mjs [args]

The Node script gets BS_CDP=http://127.0.0.1:<port> (see real-exe-lib.mjs), BS_SCRATCH and BS_PID. The exe is always stopped
(job kill) afterwards, also on failure, timeout or Ctrl+C. The script's exit code is returned. With no command after `--`
the app is only started and stopped (a smoke test).
"""
import argparse, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from real_exe_lib import RealExe


def main():
    argv = sys.argv[1:]
    cmd = []
    if '--' in argv:
        i = argv.index('--')
        cmd = argv[i + 1:]
        argv = argv[:i]
    ap = argparse.ArgumentParser()
    ap.add_argument('--exe', required=True)
    ap.add_argument('--scratch', required=True)
    ap.add_argument('--examples')
    ap.add_argument('--seed')
    ap.add_argument('--timeout', type=int, default=300)
    ap.add_argument('--env', action='append', default=[])
    ap.add_argument('--args', default='')
    ap.add_argument('--identifier', default=None, help='the private Tauri identifier the exe was built with (default: the CG harness one)')
    ap.add_argument('--port', type=int, help='the debug port compiled into the exe (the window config additionalBrowserArgs wins over the environment variable)')
    a = ap.parse_args(argv)
    env = dict(kv.split('=', 1) for kv in a.env)
    kw = {'identifier': a.identifier} if a.identifier else {}
    app = RealExe(a.exe, a.scratch, port=a.port, examples=a.examples, seed=a.seed, env=env, args=a.args, **kw)
    rc = 1
    try:
        app.start()
        print(f'real-exe: pid {app.pid}, debug port {app.port}, agent port {app.agent_port}, desktop {app.desk_name}, {app.version.get("Browser")}', flush=True)
        rc = 0
        if cmd:
            e = dict(os.environ)
            e['BS_CDP'] = app.cdp
            e['BS_SCRATCH'] = os.path.abspath(a.scratch)
            e['BS_PID'] = str(app.pid)
            e['BS_AGENT_PORT'] = str(app.agent_port)   # the app's control API (never 1, the headless CLI's port)
            e['BS_T0'] = str(getattr(app, 't0_ms', 0) or '')
            e['BS_DESKTOP'] = app.desk_name
            try:
                rc = subprocess.run(cmd, env=e, timeout=a.timeout, shell=(os.name == 'nt' and cmd[0] in ('node', 'npm', 'npx'))).returncode
            except subprocess.TimeoutExpired:
                print(f'real-exe: script timed out after {a.timeout}s')
                rc = 124
    finally:
        app.stop()
        print('real-exe: stopped', flush=True)
    return rc


if __name__ == '__main__':
    sys.exit(main())
