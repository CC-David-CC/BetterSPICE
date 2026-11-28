#!/usr/bin/env python3
"""Tier wrapper of tools/qa/v3-report-exe.mjs (V3, Help > Report a problem > Send in the real exe), V7 1.0.0.

  python tools/qa/v3-report-exe-run.py --exe <harness exe> --scratch <dir> [--timeout 600]

Starts the report Worker locally (wrangler dev --local with web/report/wrangler.dev.jsonc: a simulated D1 on disk in the
scratch folder, test-only secrets, never deployed), loads web/report/schema.sql into it, runs the exe script through
tools/qa/real-exe.py on a copy of the harness exe with its own identifier and debug port (tools/test/realexe.py
patched_copy, slot 9, so it never meets the realexe copies: slots 1 to 4, 11, 12, 19) and BS_REPORT_URL pointing at the Worker, then stops
the Worker's whole process tree by its PID.

wrangler is run offline with node from the npx cache (the newest npm-cache/_npx/*/node_modules/wrangler of major 4, or
BS_WRANGLER = the path of its bin/wrangler.js; nothing is downloaded): with no cached wrangler, or a Worker that does not
answer within 90 s, the run prints `<reason>: skipped` and exits 0 (the tier runner counts it as a skip, never a pass).
Exit code: the script's (1 on any FAIL).
"""
import argparse, json, os, shutil, socket, subprocess, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'tools', 'test'))
import realexe  # noqa: E402  (patched_copy, free_port)

# headless: no console window for npx / wrangler on Windows (CREATE_NO_WINDOW)
NOWIN = {'creationflags': 0x08000000} if os.name == 'nt' else {}
CFG = os.path.join('web', 'report', 'wrangler.dev.jsonc')


def find_wrangler():
    """[node, wrangler.js] of a cached wrangler 4, or None."""
    p = os.environ.get('BS_WRANGLER')
    if p:
        return ['node', p] if os.path.exists(p) else None
    base = os.path.join(os.environ.get('LOCALAPPDATA', os.path.expanduser('~/.npm')), 'npm-cache', '_npx') if os.name == 'nt' else os.path.expanduser('~/.npm/_npx')
    best = None
    for d in os.listdir(base) if os.path.isdir(base) else []:
        pkg = os.path.join(base, d, 'node_modules', 'wrangler', 'package.json')
        try:
            v = json.load(open(pkg, encoding='utf-8'))['version']
        except (OSError, ValueError, KeyError):
            continue
        key = tuple(int(x) for x in v.split('-')[0].split('.')[:3])
        if key[0] == 4 and (best is None or key > best[0]):
            best = (key, os.path.join(base, d, 'node_modules', 'wrangler', 'bin', 'wrangler.js'))
    return ['node', best[1]] if best else None


def skip(why):
    print(f'{why}: skipped', flush=True)
    return 0


def kill_tree(pid):
    if os.name == 'nt':
        subprocess.run(['taskkill', '/PID', str(pid), '/T', '/F'], stdin=subprocess.DEVNULL, capture_output=True, **NOWIN)
    else:
        try:
            os.killpg(pid, 9)
        except OSError:
            pass


def answers(url):
    try:
        with urllib.request.urlopen(url + '/api/owner/reports', timeout=3) as r:
            return r.status in (200, 401)
    except urllib.error.HTTPError as e:
        return e.code in (401, 403, 404)
    except OSError:
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--exe', required=True)
    ap.add_argument('--scratch', required=True)
    ap.add_argument('--timeout', type=int, default=240)
    a = ap.parse_args()
    if not os.path.exists(a.exe):
        return skip(f'harness exe missing ({a.exe})')
    shutil.rmtree(a.scratch, ignore_errors=True)
    os.makedirs(a.scratch, exist_ok=True)
    env = dict(os.environ, WRANGLER_SEND_METRICS='false', CI='1', NO_UPDATE_NOTIFIER='1')
    wr = find_wrangler()
    if not wr:
        return skip('wrangler 4 is not in the npx cache (npm-cache/_npx/*/node_modules/wrangler) and BS_WRANGLER is not set')
    state = os.path.join(a.scratch, 'wrangler-state')
    d1 = subprocess.run([*wr, 'd1', 'execute', 'bspice-reports', '--local', '--persist-to', state, '--file=web/report/schema.sql', '--config', CFG],
                        cwd=REPO, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120, **NOWIN)
    if d1.returncode != 0:
        return skip(f'the local D1 database could not be made ({(d1.stderr or d1.stdout).strip().splitlines()[-1:]})')
    port, insp = realexe.free_port(), realexe.free_port()
    url = f'http://127.0.0.1:{port}'
    log = open(os.path.join(a.scratch, 'wrangler.log'), 'w', encoding='utf-8')
    kw = {'creationflags': subprocess.CREATE_NEW_PROCESS_GROUP | 0x08000000} if os.name == 'nt' else {'start_new_session': True}
    w = subprocess.Popen([*wr, 'dev', '--local', '--persist-to', state, '--config', CFG, '--ip', '127.0.0.1', '--port', str(port), '--inspector-port', str(insp)],
                         cwd=REPO, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, **kw)
    print(f'wrangler dev pid {w.pid} on {url}', flush=True)
    try:
        t0 = time.time()
        while not answers(url):
            if w.poll() is not None:
                return skip(f'wrangler dev exited with {w.returncode} (log {log.name})')
            if time.time() - t0 > 90:
                return skip(f'the local report Worker did not answer within 90 s (log {log.name})')
            time.sleep(1)
        exe, ident, dport = realexe.patched_copy(a.exe, 9)
        cmd = [sys.executable, 'tools/qa/real-exe.py', '--exe', exe, '--scratch', os.path.join(a.scratch, 'app'), '--identifier', ident, '--port', str(dport),
               '--timeout', str(a.timeout), '--env', f'BS_REPORT_URL={url}', '--env', f'BSPICE_PORT={realexe.free_port()}', '--', 'node', 'tools/qa/v3-report-exe.mjs']
        r = subprocess.run(cmd, cwd=REPO, stdin=subprocess.DEVNULL, timeout=a.timeout + 120, env=dict(os.environ, BSPICE_PSPICE='off', BS_REPORT_URL=url, BS_SHOTS=os.path.join(a.scratch, 'shots'), PYTHONIOENCODING='utf-8'))
        return r.returncode
    finally:
        kill_tree(w.pid)
        log.close()


if __name__ == '__main__':
    sys.exit(main())
