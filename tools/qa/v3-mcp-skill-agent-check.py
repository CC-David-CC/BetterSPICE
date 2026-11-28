"""V3: checks what a real Claude Code agent did in the MCP skill test folder (made by the kit in
D:/BetterSPICE-temp/agents/v3/claude-e2e: .mcp.json with bspice mcp, BSPICE_PORT=1, and PROMPT.txt).

After a Claude Code session (v2.1.331 or later, interactive, background or a Desktop local session) ran PROMPT.txt in
that folder, this script checks, from the files and the session transcript:
  1. the agent loaded the skill bspice:betterspice through the Skill tool (the transcript's tool calls), and its
     BetterSPICE tool calls went to the bspice server (mcp__bspice__*) and ran headless;
  2. result.json names fc_hz within 1 % of 1 / (2 pi 1 kOhm 100 nF) = 1591.55 Hz;
  3. rc.bsc is a working RC low-pass: re-simulated here with the same bspice (`bspice ac` + a -3 dB search on its
     output), its corner is again within 1 % of 1591.55 Hz.

  python -I tools/qa/v3-mcp-skill-agent-check.py --dir D:/BetterSPICE-temp/agents/v3/claude-e2e
"""
import argparse, json, math, os, subprocess, sys
from pathlib import Path

WANT = 1 / (2 * math.pi * 1000 * 1e-7)
fails = []


def check(ok, what, extra=''):
    print(('PASS ' if ok else 'FAIL ') + what + (f' | {extra}' if extra else ''), flush=True)
    if not ok:
        fails.append(what)


def transcript_for(folder):
    slug = ''.join(c if c.isalnum() else '-' for c in str(Path(folder).resolve()))
    root = Path(os.environ.get('USERPROFILE') or Path.home()) / '.claude' / 'projects'
    cands = [p for d in root.glob('*') if d.is_dir() and d.name.lower() == slug.lower() for p in d.glob('*.jsonl')]
    return max(cands, key=lambda p: p.stat().st_mtime) if cands else None


def tool_uses(path):
    out = []
    for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
        try:
            m = json.loads(line)
        except ValueError:
            continue
        content = (m.get('message') or {}).get('content')
        if isinstance(content, list):
            for c in content:
                if isinstance(c, dict) and c.get('type') == 'tool_use':
                    out.append((c.get('name', ''), c.get('input') or {}))
    return out


def corner_of(bspice, bsc):
    """The -3 dB frequency of V(OUT) from `bspice ac`, by interpolation on the magnitude in dB."""
    r = subprocess.run([bspice, 'ac', str(bsc), '--source', 'V1', '--fstart', '10', '--fstop', '1meg'], capture_output=True, text=True,
                       timeout=60, stdin=subprocess.DEVNULL, env=dict(os.environ, BSPICE_PORT='1', BSPICE_HEADLESS='1'))
    j = json.loads(r.stdout)
    f = j.get('f') or j.get('freq') or j.get('x')
    s = next(x for x in j['series'] if x['name'].upper() in ('V(OUT)', 'OUT'))
    db = s.get('mag_db') or s.get('magDb')
    ref = db[0] - 3.0103
    for i in range(1, len(f)):
        if db[i] <= ref < db[i - 1]:
            t = (ref - db[i - 1]) / (db[i] - db[i - 1])
            return 10 ** (math.log10(f[i - 1]) + t * (math.log10(f[i]) - math.log10(f[i - 1])))
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default='D:/BetterSPICE-temp/agents/v3/claude-e2e')
    a = ap.parse_args()
    d = Path(a.dir)
    bspice = str(d / 'bin' / 'bspice.exe')
    t = transcript_for(d)
    check(t is not None, 'a Claude Code transcript exists for the folder', str(t))
    if t:
        uses = tool_uses(t)
        skills = [u for n, u in uses if n == 'Skill']
        names = [str(s.get('skill') or s.get('command') or s.get('name') or '') for s in skills]
        check(any('bspice:betterspice' in n or n.endswith('betterspice') and 'bspice' in n for n in names), 'the agent loaded the skill bspice:betterspice', ', '.join(names) or 'no Skill call')
        mcp = [n for n, _ in uses if n.startswith('mcp__bspice__')]
        check(len(mcp) >= 3, 'the agent used the bspice MCP tools', ', '.join(sorted(set(mcp))))
        check(any(n.endswith('__simulate') or n.endswith('__run_analysis') for n in mcp), 'it ran a simulation through MCP')
    rj = d / 'result.json'
    check(rj.exists(), 'result.json written')
    if rj.exists():
        r = json.loads(rj.read_text(encoding='utf-8'))
        fc = float(r.get('fc_hz'))
        check(abs(fc - WANT) / WANT < 0.01, "the agent's measured fc", f'{fc:.2f} Hz, by hand {WANT:.2f} Hz ({(fc - WANT) / WANT * 100:+.3f} %)')
        check('betterspice' in str(r.get('skill_loaded', '')), 'result.json names the skill', str(r.get('skill_loaded')))
    bsc = d / 'rc.bsc'
    check(bsc.exists(), 'rc.bsc saved')
    if bsc.exists():
        doc = json.loads(bsc.read_text(encoding='utf-8'))
        types = sorted(p['type'] for p in doc['parts'])
        check({'res', 'cap', 'gnd'} <= set(types), 'rc.bsc has a resistor, a capacitor and ground', ', '.join(types))
        try:
            fc2 = corner_of(bspice, bsc)
            check(fc2 is not None and abs(fc2 - WANT) / WANT < 0.01, 'rc.bsc re-simulated here: the corner', f'{fc2:.2f} Hz' if fc2 else 'none found')
        except Exception as e:
            check(False, 'rc.bsc re-simulated here', repr(e)[:300])
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
