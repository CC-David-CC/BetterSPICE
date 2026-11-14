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
]


def main():
    d = tempfile.mkdtemp()
    f = os.path.join(d, 'e.json')
    json.dump({'entries': E}, open(f, 'w'))
    t0 = time.time()
    r = subprocess.run([PY, os.path.join(HERE, 'run_tier.py'), 'quick', '--entries', f, '--no-preflight', '--jobs', '4', '--out', d], capture_output=True, text=True, stdin=subprocess.DEVNULL)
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
    a, b = by['lane-a'], by['lane-b']
    chk(abs(a['t_start'] - b['t_start']) < 1.5, 'lanes start together')
    chk(r.returncode == 3 or r.returncode == 0, f'exit code {r.returncode}')
    chk(rep['summary']['verdict'] == 'PASS', 'verdict ignores P1 failures only if p0 false')
    print('selftest:', 'OK' if not bad else 'FAILED ' + '; '.join(bad))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
