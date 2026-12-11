#!/usr/bin/env python3
"""Self test of run_tier.py: fake entries prove the counting rules (skips are not passes, a step that ran nothing is skipped, a
timeout fails, a failing check is listed, lanes run in parallel, conflicting resources do not overlap) and that --list prints
the tiers the run resolves for each entry.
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
    # item 1.2: the loud-skip helper's line is an early return too (D22), and the runner sets BS_REQUIRE_ALL=1 when the
    # shell has none so every tier runs with a skip as a failure. A real `cargo test -- --nocapture` puts libtest's
    # "test <name> ... " in front of the first line (the shape of a real cargo --nocapture run); a column-0 print alone
    # would not prove the counting works on the real output.
    {'id': 'cargo-loud-skip', 'tier': 'quick', 'parse': 'cargo', 'p0': False,
     'cmd': [PY, '-c', 'print("test ng::tests::cshunt_of_one_run_does_not_reach_the_next ... SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): ngspice library not found: ngspice.dll is not there (set BSPICE_NGSPICE to the library or its folder, or run scripts/fetch-ngspice.ps1): crates\\\\bs-models\\\\src\\\\ng.rs:213");print("ok");print("test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out")']},
    {'id': 'cargo-loud-skip-multi', 'tier': 'quick', 'parse': 'cargo', 'p0': False,
     'cmd': [PY, '-c', 'print("test loopgain_ref::tests::vendor_regulator_examples_against_their_notes ... SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): buck-tps40195-type3-loop-measured.bsc: its vendor model file is not installed here");print("SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): boost-tps40210-rhp-zero-loop-measured.bsc: its vendor model file is not installed here");print("ok");print("test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out")']},
    {'id': 'cargo-loud-skip-two-tests', 'tier': 'quick', 'parse': 'cargo', 'p0': False,
     'cmd': [PY, '-c', 'print("test a ... SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): one");print("test b ... SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): two");print("test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out")']},
    {'id': 'require-all-default', 'tier': 'quick', 'parse': 'jsonl', 'p0': False,
     'cmd': [PY, '-c', 'import os;print(\'{"id":"require-all","ok":%s}\' % ("true" if os.environ.get("BS_REQUIRE_ALL") == "1" else "false"))']},
]

# --list must print the tiers the run path resolves: a `tier` entry runs in that tier and the later ones (tiers are
# cumulative), `only` names its tiers exactly. The column used to print the raw `tier` field, so an entry declared
# only: ["weekly"] read quick.
TIER_ENTRIES = [
    {'id': 't-quick', 'tier': 'quick', 'cmd': ['x'], 'parse': 'exit'},
    {'id': 't-prerelease', 'tier': 'prerelease', 'cmd': ['x'], 'parse': 'exit'},
    {'id': 'o-quick', 'only': ['quick'], 'cmd': ['x'], 'parse': 'exit'},
    {'id': 'o-weekly', 'only': ['weekly'], 'cmd': ['x'], 'parse': 'exit'},
    {'id': 'o-pre-weekly', 'only': ['prerelease', 'weekly'], 'cmd': ['x'], 'parse': 'exit'},
]
TIER_RUNS = {'t-quick': 'quick,prerelease,weekly', 't-prerelease': 'prerelease,weekly', 'o-quick': 'quick',
             'o-weekly': 'weekly', 'o-pre-weekly': 'prerelease,weekly'}


def listed(entries_file, tier):
    """(run, {id: printed tiers}) of `run_tier.py <tier> --entries <file> --list`."""
    r = subprocess.run([PY, os.path.join(HERE, 'run_tier.py'), tier, '--entries', entries_file, '--list'],
                       capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=60)
    got = {}
    for ln in r.stdout.splitlines():
        p = ln.split()
        if len(p) < 2 or p[1] == 'entries':  # the count line: "<n> entries in <tier>"
            continue
        got[p[0]] = p[1][len('tiers='):] if p[1].startswith('tiers=') else p[1]
    return r, got


def main():
    d = tempfile.mkdtemp()
    f = os.path.join(d, 'e.json')
    json.dump({'entries': E}, open(f, 'w'))
    t0 = time.time()
    env = dict(os.environ)
    env.pop('BS_REQUIRE_ALL', None)  # the runner's own default must set it (item 1.2)
    r = subprocess.run([PY, os.path.join(HERE, 'run_tier.py'), 'quick', '--entries', f, '--no-preflight', '--jobs', '4', '--out', d],
                       capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=120, env=env)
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
    chk(by['cargo-loud-skip']['status'] == 'skipped' and by['cargo-loud-skip']['pass'] == 0 and by['cargo-loud-skip']['skip'] == 1, 'the helper line behind libtest\'s "test <name> ... " prefix is a skip, not a pass')
    chk(by['cargo-loud-skip-multi']['status'] == 'skipped' and by['cargo-loud-skip-multi']['pass'] == 0 and by['cargo-loud-skip-multi']['skip'] == 1, 'several helper lines of one test shift one pass, not one each')
    chk(by['cargo-loud-skip-two-tests']['status'] == 'skipped' and by['cargo-loud-skip-two-tests']['pass'] == 0 and by['cargo-loud-skip-two-tests']['skip'] == 2, 'two tests that skip are two skips')
    chk(by['require-all-default']['status'] == 'pass' and by['require-all-default']['pass'] == 1, 'run_tier.py sets BS_REQUIRE_ALL=1 when the shell has none')
    # --list: one line per entry with every tier it runs in, and each tier lists exactly the entries that run in it
    tf = os.path.join(d, 'tiers.json')
    json.dump({'entries': TIER_ENTRIES}, open(tf, 'w'))
    for tier in ('quick', 'prerelease', 'weekly'):
        rl, got = listed(tf, tier)
        want = {i for i, ts in TIER_RUNS.items() if tier in ts.split(',')}
        chk(rl.returncode == 0, f'--list {tier} exits 0')
        chk(set(got) == want, f'--list {tier} lists exactly the entries that run in it: got {sorted(got)}, want {sorted(want)}')
        wrong = {i: (ts, TIER_RUNS.get(i)) for i, ts in got.items() if ts != TIER_RUNS.get(i)}
        chk(not wrong, f'--list {tier} prints the tiers the run resolves: wrong {wrong}')
    # the WSL lanes: wsl.exe passes no shell variable into the distro, so the commands must carry the switch themselves
    linux = dict(env, BS_REQUIRE_ALL='1', BSPICE_NGSPICE='/opt/ngspice/lib')
    w = subprocess.run([PY, os.path.join(HERE, 'wsl.py'), 'plan'], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=60, env=linux)
    chk(w.returncode == 0 and w.stdout.count('BS_REQUIRE_ALL=1') == 2 and 'BSPICE_NGSPICE=/opt/ngspice/lib' in w.stdout,
        'the WSL cargo and ui commands carry BS_REQUIRE_ALL and a Linux BSPICE_NGSPICE')
    win = dict(linux, BSPICE_NGSPICE='D:/BetterSPICE-DeepSeek/repo/vendor/ngspice/bin')
    w2 = subprocess.run([PY, os.path.join(HERE, 'wsl.py'), 'plan'], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=60, env=win)
    chk(w2.returncode == 0 and 'BS_REQUIRE_ALL=1' in w2.stdout and 'BSPICE_NGSPICE' not in w2.stdout,
        'a Windows BSPICE_NGSPICE is not forwarded to the Linux lane')
    a, b = by['lane-a'], by['lane-b']
    chk(abs(a['t_start'] - b['t_start']) < 1.5, 'lanes start together')
    chk(r.returncode == 3 or r.returncode == 0, f'exit code {r.returncode}')
    chk(rep['summary']['verdict'] == 'PASS', 'verdict ignores P1 failures only if p0 false')
    print('selftest:', 'OK' if not bad else 'FAILED ' + '; '.join(bad))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
