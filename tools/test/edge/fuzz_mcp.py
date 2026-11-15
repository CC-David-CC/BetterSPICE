#!/usr/bin/env python3
"""FZ5 / A02: the MCP surface under type-mutated arguments, on a headless `bspice mcp`.

  python tools/test/edge/fuzz_mcp.py [--n 500] [--seed N] [--found DIR]

Seeded by the ISO week number (so a week's failures reproduce; --seed overrides). For every tool of tools/list a base call is made
from its input schema, then one mutation: wrong type, missing required, extra key, huge string, NaN, negative number, 1e300.
Oracles: one answer per id, the server stays up, an answer within 30 s, an answer under 1 MB (get_waveform and get_circuit may
be bigger), no file written outside the scratch folder, no message with a number of more than 20 digits.
Failing calls are written to <found>/fz5-<seed>.json. Quick tier: --n 500. Weekly: --n 5000.
"""
import datetime, json, os, random, shutil, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from edge_lib import *  # noqa

BIG_OK = {'get_waveform', 'get_circuit', 'screenshot', 'get_measurements', 'parts_get', 'tools', 'list_examples', 'parts_list', 'symbols_list', 'list_parts'}
# tools that start a long job when given sensible values: the base call keeps them small
SMALL = {'stop': 1e-4, 'maxStep': 1e-6, 'fStart': 10, 'fStop': 1000, 'ptsPerDec': 5, 'start': 0, 'step': 1, 'runs': 2, 'steps': 10}
PATHISH = {'path', 'file', 'out', 'output', 'to', 'png', 'csv'}


def base_value(name, sch):
    t = sch.get('type')
    if 'enum' in sch and sch['enum']:
        return sch['enum'][0]
    if name in SMALL and t in ('number', 'integer'):
        return SMALL[name]
    if name in PATHISH and t == 'string':
        return 'fuzz-out.bsc'
    if name == 'analysis':
        return 'op'
    if t == 'string':
        return 'R1'
    if t in ('number', 'integer'):
        return 1
    if t == 'boolean':
        return False
    if t == 'array':
        return []
    if t == 'object':
        return {}
    return 'R1'


def mutate(rng, args, schema):
    args = json.loads(json.dumps(args))
    props = schema.get('properties', {})
    keys = list(props) or ['x']
    k = rng.choice(keys)
    kind = rng.randrange(9)
    if kind == 0:
        args[k] = rng.choice([None, [], {}, 'x', 42, True, [1, 2], {'a': 1}, '', -1, 3.5])
    elif kind == 1:
        args.pop(k, None)
    elif kind == 2:
        args['zz_extra'] = rng.choice([1, 'x', None, [], {}])
    elif kind == 3:
        args[k] = 'A' * rng.choice([10_000, 100_000, 1_000_000])
    elif kind == 4:
        args[k] = rng.choice([float('nan'), float('inf'), -float('inf')])
    elif kind == 5:
        args[k] = rng.choice([-1, -1e9, 0, -0.5])
    elif kind == 6:
        args[k] = rng.choice([1e300, 1e-300, 2 ** 63, 2 ** 64, 1e15])
    elif kind == 7:
        args[k] = [args.get(k)] * rng.choice([2, 50])
    else:
        args = rng.choice([[], 'x', 42, None])
    return args, kind


def week_seed():
    y, w, _ = datetime.date.today().isocalendar()
    return y * 100 + w


def main():
    a = sys.argv[1:]
    n = int(a[a.index('--n') + 1]) if '--n' in a else 500
    seed = int(a[a.index('--seed') + 1]) if '--seed' in a else week_seed()
    found = a[a.index('--found') + 1] if '--found' in a else os.path.join(TMP, 'fuzz-found')
    rng = random.Random(seed)
    cwd = os.path.join(TMP, 'mcpcwd')
    os.makedirs(cwd, exist_ok=True)

    def before():
        return sorted(os.listdir(TMP))

    def start():
        m = Mcp(cwd=cwd)
        m.init()
        r, ln = m.tool('open_circuit', {'json': json.dumps(rc_circuit()), 'justify': 'fuzz base circuit, drawn on grid lines'}, timeout=30)
        return m

    m = start()
    r, ln = m.call('tools/list')
    tools = r['result']['tools']
    ntools = len(tools)
    names0 = before()
    bad = []
    stats = {'calls': 0, 'errors': 0, 'ok': 0, 'restarts': 0}
    t0 = time.time()
    for i in range(n):
        tool = rng.choice(tools)
        schema = tool.get('inputSchema', {})
        base = {k: base_value(k, v) for k, v in schema.get('properties', {}).items() if k in schema.get('required', [])}
        args, kind = mutate(rng, base, schema)
        stats['calls'] += 1
        problems = []
        if not m.alive():
            problems.append('server was dead before the call')
            m = start()
            stats['restarts'] += 1
        t = time.time()
        try:
            msg = {'jsonrpc': '2.0', 'id': m.n + 1, 'method': 'tools/call', 'params': {'name': tool['name'], 'arguments': args}}
            m.n += 1
            m.send_raw(json.dumps(msg) + '\n')
            ln = m.recv(30)
        except Exception as e:
            ln = None
            problems.append(f'send failed {e}')
        dt = time.time() - t
        if ln == '':
            problems.append('no answer within 30 s')
        elif ln is None:
            problems.append('server closed the pipe')
        else:
            try:
                j = json.loads(ln)
                nonjson = 'NaN' in json.dumps(args) or 'Infinity' in json.dumps(args)
                if j.get('id') is None and j.get('error', {}).get('code') == -32700 and nonjson:
                    pass   # NaN and Infinity are not JSON: a parse error with id null is the right answer
                elif j.get('id') != msg['id']:
                    problems.append(f'answer for id {j.get("id")}, asked {msg["id"]}')
                if len(ln) > MB and tool['name'] not in BIG_OK:
                    problems.append(f'answer of {len(ln)} bytes')
                if 'error' in j or j.get('result', {}).get('isError'):
                    stats['errors'] += 1
                    txt = json.dumps(j)[:20000]
                    ld = longest_digits(txt)
                    if ld > 20:
                        problems.append(f'a number of {ld} digits in the answer')
                    if not (j.get('error', {}).get('message') or any(c.get('text') for c in j.get('result', {}).get('content', []))):
                        problems.append('an error with no reason')
                else:
                    stats['ok'] += 1
            except Exception as e:
                problems.append(f'answer is not JSON ({str(ln)[:60]})')
        if not m.alive() and not problems:
            problems.append('server ended after the call')
        if before() != names0:
            problems.append('a file or folder appeared outside the scratch folder: ' + str(sorted(set(before()) ^ set(names0))))
            names0 = before()
        if problems:
            rec = {'i': i, 'tool': tool['name'], 'kind': kind, 'args': json.dumps(args)[:2000], 'problems': problems, 's': round(dt, 1)}
            bad.append(rec)
            if not m.alive() or 'no answer' in ' '.join(problems):
                kill_tree(m.p.pid)
                m = start()
                stats['restarts'] += 1
    m.close()
    os.makedirs(found, exist_ok=True)
    if bad:
        with open(os.path.join(found, f'fz5-{seed}.json'), 'w') as f:
            json.dump(bad, f, indent=1)
    s = round(time.time() - t0, 1)
    first = '; '.join(f'{b["tool"]} {b["problems"][0][:70]}' for b in bad[:4])
    cid = 'FZ5-mcp-fuzz'
    check(cid, not bad, f'seed {seed}, {stats["calls"]} calls over {ntools} tools in {s} s ({stats["ok"]} ok, {stats["errors"]} refused, {stats["restarts"]} restarts), '
          f'{len(bad)} failing' + (f': {first}. Inputs in {found}' if bad else ''), ms=int(s * 1000))
    return finish()


if __name__ == '__main__':
    rc = main()
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(rc)
