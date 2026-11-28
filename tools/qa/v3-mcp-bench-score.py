"""V3 bench: scores what Claude Code agents built for six user-facing schematic tasks, with the BetterSPICE skill served
over MCP ("skill" arm) and without it ("noskill" arm: the same bspice with BSPICE_MCP_SKILLS=0).

Kit: <bench>/<arm>/ holds .mcp.json (bspice mcp, BSPICE_PORT=1, headless), PROMPTS.txt (the six tasks) and bin/bspice.exe.
After a Claude Code session ran PROMPTS.txt in an arm's folder, this reads per task and arm:
  result     <task>.bsc and <task>.json written; the agent's key number against a hand reference
  re-sim     the saved circuit simulated again here with the arm's bspice (headless), the key number from that run
  drawing    bspice app check-drawing (faults, todo, hints by rule), wires, signal labels, label-joined nets, custom
             symbols, generic parts without a catalog model
  effort     from the session transcript: tool calls, bspice MCP calls, refused drawing calls (and their rules), turns,
             Skill loads, tokens, minutes (calls are given to the task whose <task>.json they lead up to)
  picture    <out>/<arm>-<task>.png drawn by the app's own renderer (tools/qa/v3-mcp-bench-render.mjs, a web build)
Output: <out>/results.json, <out>/results.md (the table) and the PNGs.

  python -I tools/qa/v3-mcp-bench-score.py --bench D:/BetterSPICE-temp/agents/v3/bench [--dist <web build>] [--no-render]
"""
import argparse, json, math, os, re, subprocess, sys
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ARMS = ['skill', 'noskill']
RAIL = re.compile(r'(?i)^(GND|0|VCC\w*|VDD\w*|VEE\w*|VSS\w*|VBAT\w*|VIN|VBUS|VS|VP|VN|V\+|V-|[+-]?\d+(\.\d+)?V\w*|PWR\w*|SUPPLY\w*|RAIL\w*)$')

# task: (unit, reference, low, high, how the re-simulation reads it). References by hand:
#  ce_amp: Thevenin 8.25 kOhm / 2.105 V, Vbe 0.65 V, beta 100 to 200: Ie 1.35 to 1.40 mA, Vc = 12 - 4.7k * Ic = 5.5 to 5.8 V
#  astable_555: asked for 1 kHz, within 10 %
#  inverting_x10: Rf / Rin = 10, within 3 %
#  buck_12v_5v: 5 V within 5 %
#  hbridge_motor: 12 V / 10 Ohm = 1.2 A, less the two switches' drop: 1.0 to 1.25 A
#  led_24v: 20 mA within 10 %
TASKS = {
    'ce_amp': ('V', 5.6, 5.0, 6.3, 'op_v:VC'),
    'astable_555': ('Hz', 1000.0, 900.0, 1100.0, 'tran_freq:OUT'),
    'inverting_x10': ('V/V', 10.0, 9.7, 10.3, 'tran_gain:IN:OUT'),
    'buck_12v_5v': ('V', 5.0, 4.75, 5.25, 'tran_mean_v:OUT'),
    'hbridge_motor': ('A', 1.2, 1.0, 1.25, 'tran_mean_i:RM'),
    'led_24v': ('A', 0.020, 0.018, 0.022, 'op_i:D1'),
}


def run(cmd, timeout=600):
    env = dict(os.environ, BSPICE_PORT='1', BSPICE_HEADLESS='1')
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, env=env)
    return r.returncode, r.stdout, r.stderr


def series(d, name):
    for s in d.get('series', []):
        if s['name'].upper() == name.upper():
            return [v if v is not None else float('nan') for v in s['values']]
    return None


def resim(bspice, bsc, how):
    """The key number from a fresh run of the saved circuit, or (None, why)."""
    kind, *args = how.split(':')
    doc = json.loads(Path(bsc).read_text(encoding='utf-8'))
    if kind in ('op_v', 'op_i'):
        rc, out, err = run([bspice, 'op', str(bsc)], 120)
        try:
            d = json.loads(out)
        except ValueError:
            return None, f'op failed: {(err or out)[-200:]}'
        if kind == 'op_v':
            names = [n.upper() for n in d.get('net_names', [])]
            if args[0].upper() not in names:
                return None, f'no net {args[0]} (nets: {", ".join(d.get("net_names", [])[:12])})'
            return d['node_v'][names.index(args[0].upper())], 'op'
        ids = d.get('part_ids', [])
        if args[0] not in ids:
            return None, f'no part {args[0]}'
        return abs(d['pin_i'][ids.index(args[0])][0]), 'op'
    stop = (doc.get('sim') or {}).get('simulate', {}).get('stop')
    stop = float(stop) if isinstance(stop, (int, float)) and stop > 0 else None
    if kind == 'tran_freq':
        stop = max(stop or 0, 0.01)
    elif kind == 'tran_gain':
        stop = max(stop or 0, 0.005)
    elif kind == 'tran_mean_i':
        stop = max(stop or 0, 0.005)
    else:
        stop = stop or 0.005
    probes = {'tran_freq': [f'V({args[0]})'], 'tran_gain': [f'V({args[0]})', f'V({args[1]})'] if len(args) > 1 else [],
              'tran_mean_v': [f'V({args[0]})'], 'tran_mean_i': [f'I({args[0]})']}[kind]
    rc, out, err = run([bspice, 'tran', str(bsc), '--stop', repr(stop), '--probes', ','.join(probes), '--out', 'json', '--timeout', '400'], 450)
    try:
        d = json.loads(out)
    except ValueError:
        return None, f'tran failed: {(err or out)[-200:]}'
    t = d.get('t') or []
    if not t:
        return None, 'tran gave no samples'
    tail0 = t[-1] - 0.2 * (t[-1] - t[0])
    if kind == 'tran_freq':
        v = series(d, probes[0])
        if v is None:
            return None, f'no {probes[0]}'
        half = [i for i, x in enumerate(t) if x >= t[-1] / 2]
        lo, hi = min(v[i] for i in half), max(v[i] for i in half)
        mid = (lo + hi) / 2
        ups = [t[i - 1] + (mid - v[i - 1]) / (v[i] - v[i - 1]) * (t[i] - t[i - 1]) for i in half[1:] if v[i - 1] < mid <= v[i]]
        if len(ups) < 3 or hi - lo < 0.5:
            return None, f'no oscillation in the second half ({len(ups)} rising edges, swing {hi - lo:.2f} V)'
        return (len(ups) - 1) / (ups[-1] - ups[0]), f'tran {stop * 1e3:g} ms, {len(ups)} edges'
    if kind == 'tran_gain':
        vi, vo = series(d, probes[0]), series(d, probes[1])
        if vi is None or vo is None:
            return None, f'no {probes}'
        k = [i for i, x in enumerate(t) if x >= t[-1] - 0.002]
        pp = lambda v: max(v[i] for i in k) - min(v[i] for i in k)
        return (pp(vo) / pp(vi) if pp(vi) > 0 else None), f'tran {stop * 1e3:g} ms, last 2 ms'
    v = series(d, probes[0])
    if v is None:
        return None, f'no {probes[0]}'
    idx = [i for i, x in enumerate(t) if x >= tail0]
    # time-weighted mean over the last 20 %
    area = sum((t[i] - t[i - 1]) * (v[i] + v[i - 1]) / 2 for i in idx[1:])
    m = area / (t[idx[-1]] - t[idx[0]]) if len(idx) > 1 else v[-1]
    return (abs(m) if kind == 'tran_mean_i' else m), f'tran {stop * 1e3:g} ms, mean of the last 20 %'


def drawing(bspice, bsc):
    rc, out, err = run([bspice, 'app', 'check-drawing', str(bsc)], 120)
    try:
        c = json.loads(out)
    except ValueError:
        c = {'faults': None, 'todo': None, 'hints': None, 'findings': [], 'error': (err or out)[-200:]}
    doc = json.loads(Path(bsc).read_text(encoding='utf-8'))
    by = {}
    for f in c.get('findings', []):
        k = f"{f.get('severity')}:{f.get('rule')}"
        by[k] = by.get(k, 0) + 1
    labels = [l.get('name', '') for l in doc.get('labels', []) + doc.get('globals', [])]
    sig = [n for n in labels if not RAIL.match(n.strip())]
    joined = sorted({n for n in sig if sig.count(n) > 1})
    parts = doc.get('parts', [])
    gen_types = {'npn', 'pnp', 'nmos', 'pmos', 'njf', 'pjf', 'opamp', 'comparator', 'timer555', 'diode', 'led'}
    generic = [p['id'] for p in parts if p.get('type') in gen_types and not (p.get('p') or {}).get('modelId') and not (p.get('p') or {}).get('model')]
    return {
        'faults': c.get('faults'), 'todo': c.get('todo'), 'hints': c.get('hints'), 'by_rule': by,
        'parts': len(parts), 'wires': len(doc.get('wires', [])), 'signal_labels': len(sig), 'label_joined_nets': joined,
        'custom_symbols': sum(1 for p in parts if p.get('symbol')), 'generic_parts': generic,
        'justified': [j.get('rule') for j in doc.get('drawingJustified', [])],
    }


def transcript_for(folder):
    slug = ''.join(ch if ch.isalnum() else '-' for ch in str(Path(folder).resolve()))
    root = Path(os.environ.get('USERPROFILE') or Path.home()) / '.claude' / 'projects'
    c = [p for d in root.glob('*') if d.is_dir() and d.name.lower() == slug.lower() for p in d.glob('*.jsonl')]
    return max(c, key=lambda p: p.stat().st_mtime) if c else None


def effort(path, tasks):
    """Per task: tool calls, bspice calls, refusals (with rules), turns, skill loads, tokens, minutes."""
    ev = []  # (kind, data, ts)
    for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
        try:
            m = json.loads(line)
        except ValueError:
            continue
        ts = m.get('timestamp')
        msg = m.get('message') or {}
        content = msg.get('content')
        if m.get('type') == 'assistant':
            u = msg.get('usage') or {}
            ev.append(('turn', {'tokens': sum(int(u.get(k) or 0) for k in ('input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens')), 'out': int(u.get('output_tokens') or 0)}, ts))
        if isinstance(content, list):
            for c in content:
                if not isinstance(c, dict):
                    continue
                if c.get('type') == 'tool_use':
                    ev.append(('call', {'name': c.get('name', ''), 'input': c.get('input') or {}, 'id': c.get('id')}, ts))
                elif c.get('type') == 'tool_result':
                    text = c.get('content')
                    if isinstance(text, list):
                        text = ' '.join(x.get('text', '') for x in text if isinstance(x, dict))
                    ev.append(('result', {'error': bool(c.get('is_error')), 'text': str(text or '')}, ts))
    # task boundaries: the last call whose input names <task>.json
    bounds = []
    for t in tasks:
        idx = [i for i, (k, d, _) in enumerate(ev) if k == 'call' and f'{t}.json' in json.dumps(d['input'])]
        bounds.append(idx[-1] if idx else None)
    out = {}
    start = 0
    for t, b in zip(tasks, bounds):
        if b is None:
            out[t] = None
            continue
        seg = ev[start:b + 2]
        calls = [d for k, d, _ in seg if k == 'call']
        results = [d for k, d, _ in seg if k == 'result']
        refused = [r for r in results if 'Refused' in r['text'][:200]]
        rules = {}
        for r in refused:
            for rule in re.findall(r'\b(?:fault|todo) ([A-Z_]+):', r['text']):
                rules[rule] = rules.get(rule, 0) + 1
        times = [x for _, _, x in seg if x]
        mins = None
        if len(times) >= 2:
            f = lambda s: datetime.fromisoformat(s.replace('Z', '+00:00'))
            mins = round((f(times[-1]) - f(times[0])).total_seconds() / 60, 1)
        out[t] = {
            'tool_calls': len(calls), 'bspice_calls': sum(1 for c in calls if c['name'].startswith('mcp__bspice__')),
            'refused': len(refused), 'refused_rules': rules, 'tool_errors': sum(1 for r in results if r['error']),
            'turns': sum(1 for k, _, _ in seg if k == 'turn'), 'skill_loads': [c['input'].get('skill') for c in calls if c['name'] == 'Skill'],
            'tokens': sum(d['tokens'] for k, d, _ in seg if k == 'turn'), 'output_tokens': sum(d['out'] for k, d, _ in seg if k == 'turn'), 'minutes': mins,
        }
        start = b + 2
    return out


def fmt(x, nd=3):
    if x is None:
        return '-'
    if isinstance(x, float):
        return f'{x:.{nd}g}'
    return str(x)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--bench', default='D:/BetterSPICE-temp/agents/v3/bench')
    ap.add_argument('--dist', default='D:/BetterSPICE-temp/agents/v3/dist-web')
    ap.add_argument('--out', default=None)
    ap.add_argument('--no-render', action='store_true')
    a = ap.parse_args()
    bench = Path(a.bench)
    out = Path(a.out) if a.out else bench / 'score'
    out.mkdir(parents=True, exist_ok=True)
    res, renders = {}, []
    for arm in ARMS:
        d = bench / arm
        bspice = str(d / 'bin' / 'bspice.exe')
        tr = transcript_for(d)
        eff = effort(tr, list(TASKS)) if tr else {}
        res[arm] = {'transcript': str(tr) if tr else None, 'tasks': {}}
        for task, (unit, ref, lo, hi, how) in TASKS.items():
            row = {'unit': unit, 'reference': ref, 'range': [lo, hi]}
            bsc, js = d / f'{task}.bsc', d / f'{task}.json'
            row['saved'] = bsc.exists()
            if js.exists():
                try:
                    j = json.loads(js.read_text(encoding='utf-8'))
                    row['agent_value'] = float(j.get('value'))
                    row['agent_unit'] = j.get('unit')
                    row['agent_ok'] = lo <= row['agent_value'] <= hi
                except (ValueError, TypeError) as e:
                    row['agent_value'], row['agent_ok'] = None, False
                    row['agent_note'] = f'unreadable: {e}'
            else:
                row['agent_value'], row['agent_ok'] = None, False
            if bsc.exists():
                try:
                    v, note = resim(bspice, bsc, how)
                except Exception as e:  # a broken file must not stop the table
                    v, note = None, f'error: {e!r}'[:200]
                row['resim_value'], row['resim_note'] = v, note
                row['resim_ok'] = v is not None and lo <= v <= hi
                try:
                    row['drawing'] = drawing(bspice, bsc)
                except Exception as e:
                    row['drawing'] = {'error': repr(e)[:200]}
                png = out / f'{arm}-{task}.png'
                renders.append(f'{bsc}|{png}')
                row['png'] = str(png)
            else:
                row['resim_value'], row['resim_ok'] = None, False
            row['effort'] = eff.get(task)
            res[arm]['tasks'][task] = row
    if renders and not a.no_render:
        lst = out / 'render-list.txt'
        lst.write_text('\n'.join(renders) + '\n', encoding='utf-8')
        subprocess.run(['node', str(REPO / 'tools' / 'qa' / 'v3-mcp-bench-render.mjs'), '--dist', a.dist, '--list', str(lst)], cwd=str(REPO), timeout=900, stdin=subprocess.DEVNULL)
    (out / 'results.json').write_text(json.dumps(res, indent=2), encoding='utf-8')

    head = ['task', 'arm', 'saved', 'agent value', 'agent ok', 're-sim value', 're-sim ok', 'faults', 'todo', 'hints', 'wires', 'signal labels', 'label-joined nets',
            'custom symbols', 'generic parts', 'tool calls', 'bspice calls', 'refused (rules)', 'turns', 'skill loads', 'output tokens', 'minutes']
    rows = []
    for task in TASKS:
        for arm in ARMS:
            r = res[arm]['tasks'][task]
            dr = r.get('drawing') or {}
            e = r.get('effort') or {}
            rules = ', '.join(f'{k} {v}' for k, v in (e.get('refused_rules') or {}).items())
            rows.append([task, arm, 'yes' if r['saved'] else 'no', fmt(r.get('agent_value')), 'yes' if r.get('agent_ok') else 'no',
                         fmt(r.get('resim_value')), 'yes' if r.get('resim_ok') else 'no', fmt(dr.get('faults')), fmt(dr.get('todo')), fmt(dr.get('hints')),
                         fmt(dr.get('wires')), fmt(dr.get('signal_labels')), ', '.join(dr.get('label_joined_nets') or []) or '0',
                         fmt(dr.get('custom_symbols')), ', '.join(dr.get('generic_parts') or []) or '0', fmt(e.get('tool_calls')), fmt(e.get('bspice_calls')),
                         f"{e.get('refused', '-')}{f' ({rules})' if rules else ''}", fmt(e.get('turns')), ', '.join(x or '?' for x in e.get('skill_loads') or []) or '0',
                         fmt(e.get('output_tokens')), fmt(e.get('minutes'))])
    sums = []
    for arm in ARMS:
        ts = res[arm]['tasks'].values()
        es = [t['effort'] for t in ts if t.get('effort')]
        sums.append(f"- {arm}: {sum(1 for t in ts if t.get('resim_ok'))}/6 right on re-simulation, {sum(1 for t in ts if t.get('agent_ok'))}/6 agent numbers in range, "
                    f"{sum(1 for t in ts if (t.get('drawing') or {}).get('faults') == 0 and (t.get('drawing') or {}).get('todo') == 0)}/6 drawings with no fault or todo, "
                    f"{sum(e['tool_calls'] for e in es)} tool calls, {sum(e['refused'] for e in es)} refused, {sum(e['turns'] for e in es)} turns, "
                    f"{sum(e['output_tokens'] for e in es)} output tokens ({sum(e['tokens'] for e in es)} with cache reads); transcript {res[arm]['transcript'] or 'not found'}")
    md = ['# MCP skill bench: skill against noskill', '', *sums, '',
          '| ' + ' | '.join(head) + ' |', '|' + '---|' * len(head)] + ['| ' + ' | '.join(r) + ' |' for r in rows]
    md += ['', 'References: ' + '; '.join(f'{t} {ref} {u} ({lo} to {hi})' for t, (u, ref, lo, hi, _) in TASKS.items()) + '.',
           'Pictures: ' + ', '.join(f'{arm}-{t}.png' for t in TASKS for arm in ARMS) + ' in this folder.']
    (out / 'results.md').write_text('\n'.join(md) + '\n', encoding='utf-8')
    print('\n'.join(md))
    return 0


if __name__ == '__main__':
    sys.exit(main())
