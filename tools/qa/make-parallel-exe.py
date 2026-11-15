#!/usr/bin/env python3
"""Make copies of a harness exe with distinct private identifiers and debug ports, so several UI lanes run at the same time.

    python tools/qa/make-parallel-exe.py --exe D:/.../cg-app.exe --lanes 4

Why: the single-instance plugin derives its mutex and message window from the Tauri identifier, and the debug port is compiled
into the window config, so two copies of one exe cannot run beside each other (the second exits with code 101 before its port
opens). The identifier and the port appear in the exe as plain text, so a copy gets same-length replacements: the last six
characters of the identifier become laneNN (ui3lane00 -> ui3lane02, wp5harness -> wp5hlane02) and the port moves by 30 per lane
(9360 -> 9390 for lane 1). Nothing else changes. Lane 0 is the original. Output: <exe dir>/lanes/laneN/<exe name> and
<exe dir>/lanes/laneN/info.json {"exe", "identifier", "port"}. Each copy is checked: its own identifier and port are found in it,
the original's are not. A copy newer than its source is kept (ensure_lane() is what tools/qa/ui-suite.py --lane N calls).
"""
import argparse, json, os, re, sys

IDENT = re.compile(rb'app\.betterspice\.(?:[a-z0-9]*?lane\d\d|[a-z0-9]*?harness)')
PORT = re.compile(rb'--remote-debugging-port=(\d{4,5})')


def facts(data):
    ident, port = IDENT.search(data), PORT.search(data)
    if not ident or not port:
        sys.exit('make-parallel-exe: no private identifier or debug port in the exe (build it with tools/qa/harness-build.sh)')
    return ident.group(0), port.group(1)


def patch(data, old, new):
    """Replace every plain and UTF-16 occurrence of old (same length). Returns (data, places)."""
    assert len(old) == len(new)
    n = data.count(old)
    data = data.replace(old, new)
    o16, n16 = old.decode().encode('utf-16-le'), new.decode().encode('utf-16-le')
    n += data.count(o16)
    return data.replace(o16, n16), n


def ensure_lane(exe, n):
    """The copy for lane n (1 to 9) of exe, made when it is missing or older than exe. Returns {"exe","identifier","port"}."""
    exe = os.path.abspath(exe)
    ld = os.path.join(os.path.dirname(exe), 'lanes', f'lane{n}')
    p, info = os.path.join(ld, os.path.basename(exe)), os.path.join(ld, 'info.json')
    if os.path.exists(p) and os.path.exists(info) and os.path.getmtime(p) >= os.path.getmtime(exe):
        return json.load(open(info))
    if not 1 <= n <= 9:
        sys.exit('make-parallel-exe: lanes are 1 to 9')
    data = open(exe, 'rb').read()
    ident, port = facts(data)
    nid = ident[:-6] + b'lane%02d' % n
    nport = b'%d' % (int(port) + 30 * n)
    d, c1 = patch(data, ident, nid)
    d, c2 = patch(d, b'--remote-debugging-port=' + port, b'--remote-debugging-port=' + nport)
    if not c1 or not c2:
        sys.exit('make-parallel-exe: identifier or port not found in the exe')
    os.makedirs(ld, exist_ok=True)
    tmp = p + '.tmp%d' % os.getpid()
    open(tmp, 'wb').write(d)
    chk = open(tmp, 'rb').read()
    i2, p2 = facts(chk)
    assert i2 == nid and p2 == nport and chk.count(ident) == 0, 'copy check failed'
    os.replace(tmp, p)
    res = {'exe': p.replace(chr(92), '/'), 'identifier': nid.decode(), 'port': int(nport), 'replaced': [c1, c2]}
    json.dump(res, open(info, 'w'), indent=1)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--exe', required=True)
    ap.add_argument('--lanes', type=int, default=2)
    a = ap.parse_args()
    for n in range(1, a.lanes + 1):
        r = ensure_lane(a.exe, n)
        print(f'lane {n}: {r["exe"]}  identifier {r["identifier"]}  port {r["port"]}  ({r["replaced"][0]} + {r["replaced"][1]} places patched)')


if __name__ == '__main__':
    main()
