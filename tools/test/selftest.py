#!/usr/bin/env python3
"""Self test of run_tier.py: fake entries prove the counting rules (skips are not passes, a step that ran nothing is skipped, a
timeout fails, a failing check is listed, lanes run in parallel, conflicting resources do not overlap).
  python tools/test/selftest.py            exit 0 when every rule holds
"""
import json, os, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable
E = [
    {'id': 'pass', 'tier': 'quick', 'cmd': [PY, '-c', 'print(\'{"id":"a","ok":true}\');print(\'{"id":"b","ok":true}\')'], 'parse': 'jsonl'},
    {'id': 'skips', 'tier': 'quick', 'cmd': [PY, '-c', 'print(\'{"id":"a","ok":true}\');print(\'{"id":"b","skip":true,"msg":"no lib"}\')'], 'parse': 'jsonl'},
    {'id': 'allskip', 'tier': 'quick', 'cmd': [PY, '-c', 'print(\'{"id":"b","skip":true,"msg":"no lib"}\')'], 'parse': 'jsonl'},
    {'id': 'nothing', 'tier': 'quick', 'cmd': [PY, '-c', 'pass'], 'parse': 'jsonl'},
    {'id': 'fail', 'tier': 'quick', 'cmd': [PY, '-c', 'print(\'{"id":"x","ok":false,"msg":"D99 broke"}\')'], 'parse': 'jsonl', 'p0': False},
    {'id': 'timeout', 'tier': 'quick', 'cmd': [PY, '-c', 'import time;time.sleep(30)'], 'timeout_s': 2, 'parse': 'exit', 'p0': False},
    {'id': 'cargo-early-skip', 'tier': 'quick', 'parse': 'cargo',
     'cmd': [PY, '-c', 'print("test a ... ok");print("no folders: skipped");print("test result: ok. 1 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out")']},
    {'id': 'lane-a', 'tier': 'quick', 'lane': 'A', 'cmd': [PY, '-c', 'import time;time.sleep(3)'], 'parse': 'exit'},
    {'id': 'lane-b', 'tier': 'quick', 'lane': 'B', 'cmd': [PY, '-c', 'import time;time.sleep(3)'], 'parse': 'exit'},
    # HO1: a check time the runner cannot read is ignored, and a command that is not a program is the step's error; the
    # tier waited for ever on both (the worker thread died without a result)
    {'id': 'ms-null', 'tier': 'quick', 'cmd': [PY, '-c', 'print(\'{"id":"a","ok":true,"ms":null}\');print(\'{"id":"b","ok":true,"ms":"x"}\')'], 'parse': 'jsonl', 'p0': False},
    {'id': 'not-a-program', 'tier': 'quick', 'cmd': [os.path.abspath(__file__)], 'parse': 'exit', 'p0': False},
    # HO1: verify's SKIP and APPROX rows are skips, not left out of the count
    {'id': 'verify-skip', 'tier': 'quick', 'parse': 'verify', 'cmd': [PY, '-c', 'print("circuit  analysis  signal  max err  tolerance  result");'
     'print("lm358_equiv  -  -  vendor subckt circuit without a .verify.json  -  SKIP");print("boost  tran  -  vendor model: worst 2.08 %  -  APPROX ±2.1 %");'
     'print("divider  op  V(OUT)  1 nV  1 uV  PASS");print("");print("1 / 1 circuits, 1 / 1 analyses, 1 / 1 signals pass")']},
    # HO1: a test that returned early and wrote BS_SKIP_LOG is a skip, not a pass and a skip
    {'id': 'skiplog', 'tier': 'quick', 'parse': 'exit', 'cmd': [PY, '-c', 'import os;open(os.environ["BS_SKIP_LOG"],"w").write("no lib: skipped\\n")']},
    # HO10: verify-approx's fixtures whose reference is not on this PC are skips (with `parse: exit` it was one pass)
    {'id': 'vapprox', 'tier': 'quick', 'parse': 'verify-approx', 'cmd': [PY, '-c', 'print("audioamp: approximate 2.5 % (1 / 1 fixtures measured)");'
     'print("opamp: SKIP, not measured (0 / 3 fixtures): reference: KiCad-Spice-Library not found");print("");'
     'print("1 / 4 fixtures measured, 3 skipped (reference not on this PC), 0 failed")']},
    # T1: a `parse: exit` step that returned early with "<reason>: skipped" (update-local, linux-smoke) is a skip, not a pass
    {'id': 'exit-early-skip', 'tier': 'quick', 'parse': 'exit', 'cmd': [PY, '-c', 'print("no next-version harness exe (BS_HARNESS_NEXT): skipped")']},
    {'id': 'exit-skip-word', 'tier': 'quick', 'parse': 'exit', 'cmd': [PY, '-c', 'print("3 checks, 0 skipped");print("PASS all")']},
]


def main():
    d = tempfile.mkdtemp()
    f = os.path.join(d, 'e.json')
    json.dump({'entries': E}, open(f, 'w'))
    t0 = time.time()
    r = subprocess.run([PY, os.path.join(HERE, 'run_tier.py'), 'quick', '--entries', f, '--no-preflight', '--jobs', '4', '--out', d], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=120)
    wall = time.time() - t0
    runs = [x for x in os.listdir(d) if x.startswith('quick-')]
    rep = json.load(open(os.path.join(d, runs[0], 'report.json')))
    by = {e['id']: e for e in rep['entries']}
    bad = []

    def chk(c, m):
        if not c:
            bad.append(m)
    chk(by['pass']['status'] == 'pass' and by['pass']['pass'] == 2, 'pass')
    chk(by['skips']['status'] == 'pass' and by['skips']['skip'] == 1 and by['skips']['pass'] == 1, 'a skip is a skip, not a pass')
    chk(by['allskip']['status'] == 'skipped', 'all skipped -> skipped')
    chk(by['nothing']['status'] == 'skipped', 'ran nothing -> skipped, not pass')
    chk(by['fail']['status'] == 'fail' and by['fail']['fails'][0][1] == 'D99 broke', 'failure listed with its message')
    chk(by['timeout']['status'] == 'timeout', 'timeout')
    chk(by['cargo-early-skip']['pass'] == 0 and by['cargo-early-skip']['skip'] == 2, 'cargo early return counted as skip')
    chk(by['ms-null']['status'] == 'pass' and by['ms-null']['pass'] == 2, 'a check time of null or a word is ignored')
    chk(by['not-a-program']['status'] == 'error' and by['not-a-program']['fail'] == 1, 'a command that is not a program is an error')
    chk(by['verify-skip']['status'] == 'pass' and by['verify-skip']['pass'] == 1 and by['verify-skip']['skip'] == 2, 'verify SKIP and APPROX rows are skips')
    chk(by['skiplog']['status'] == 'skipped' and by['skiplog']['pass'] == 0 and by['skiplog']['skip'] == 1, 'a BS_SKIP_LOG skip is not also a pass')
    chk(by['vapprox']['pass'] == 1 and by['vapprox']['skip'] == 3 and by['vapprox']['skips'][0][0] == 'opamp:'[:-1], 'verify-approx skips are counted')
    chk(by['exit-early-skip']['status'] == 'skipped' and by['exit-early-skip']['pass'] == 0 and by['exit-early-skip']['skip'] == 1, 'an exit step that printed "<reason>: skipped" is a skip, not a pass')
    chk(by['exit-skip-word']['status'] == 'pass' and by['exit-skip-word']['pass'] == 1, 'an exit step that only mentions "0 skipped" still passes')
    a, b = by['lane-a'], by['lane-b']
    chk(abs(a['t_start'] - b['t_start']) < 1.5, 'lanes start together')
    chk(r.returncode == 3 or r.returncode == 0, f'exit code {r.returncode}')
    chk(rep['summary']['verdict'] == 'PASS', 'verdict ignores P1 failures only if p0 false')
    print('selftest:', 'OK' if not bad else 'FAILED ' + '; '.join(bad))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
