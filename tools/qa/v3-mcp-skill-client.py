"""V3: `bspice mcp` as an MCP 2026-07-28 client with the Skills extension sees it (what Claude Code's v2 runtime sends).

Probes with server/discover, lists the skills, loads skill://betterspice/SKILL.md and checks it the way the extension
says a host must (size, SHA-256 and frontmatter against the manifest), reads the supporting files, then follows the
skill's own recipe: the `apply` ops are taken from the JSON block in SKILL.md, not written here. It builds the RC
low-pass headless (BSPICE_PORT=1), checks the diagnostics, runs the AC analysis and measures the -3 dB frequency,
which must be 1 / (2 pi 1 kOhm 100 nF) = 1591.55 Hz within 1 %. Also checks that the old handshake (initialize,
2025-06-18) still works in a second process.

  python -I tools/qa/v3-mcp-skill-client.py --bspice <path to bspice.exe> [--out D:/BetterSPICE-temp/agents/v3/mcp-client]
"""
import argparse, hashlib, json, math, os, re, subprocess, sys, time
from pathlib import Path

MODERN = '2026-07-28'


class Client:
    def __init__(self, exe, env):
        self.p = subprocess.Popen([exe, 'mcp'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        self.n = 0

    def send(self, method, params=None, modern=True):
        self.n += 1
        params = dict(params or {})
        if modern:
            params['_meta'] = {'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': {'name': 'skill-test', 'version': '1'},
                               'io.modelcontextprotocol/clientCapabilities': {}}
        msg = {'jsonrpc': '2.0', 'id': self.n, 'method': method, 'params': params}
        self.p.stdin.write((json.dumps(msg) + '\n').encode())
        self.p.stdin.flush()
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError(f'no answer to {method}: {self.p.stderr.read().decode(errors="replace")[-500:]}')
        r = json.loads(line)
        assert r.get('id') == self.n, r
        return r

    def call(self, name, args):
        r = self.send('tools/call', {'name': name, 'arguments': args})
        res = r['result']
        assert res.get('resultType') == 'complete', res
        text = '\n'.join(c.get('text', '') for c in res['content'] if c.get('type') == 'text')
        if res.get('isError'):
            raise RuntimeError(f'{name}: {text}')
        try:
            return json.loads(text)
        except ValueError:
            return text

    def close(self):
        self.p.stdin.close()
        try:
            self.p.wait(10)
        except subprocess.TimeoutExpired:
            self.p.kill()


fails = []


def check(ok, what, extra=''):
    print(('PASS ' if ok else 'FAIL ') + what + (f' | {extra}' if extra else ''), flush=True)
    if not ok:
        fails.append(what)


def frontmatter(text):
    m = re.match(r'^---\n(.*?)\n---\n', text, re.S)
    out = {}
    for l in (m.group(1).splitlines() if m else []):
        k, _, v = l.partition(':')
        out[k.strip()] = v.strip()
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--bspice', required=True)
    ap.add_argument('--out', default='D:/BetterSPICE-temp/agents/v3/mcp-client')
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, BSPICE_PORT='1', BSPICE_HEADLESS='1')
    c = Client(a.bspice, env)
    t0 = time.time()
    d = c.send('server/discover')['result']
    check(MODERN in d['supportedVersions'], 'server/discover names 2026-07-28', f'{(time.time() - t0) * 1000:.0f} ms to the first answer')
    check('io.modelcontextprotocol/skills' in d['capabilities'].get('extensions', {}), 'the Skills extension is declared')
    check('skill://betterspice/SKILL.md' in d.get('instructions', ''), 'the server instructions point at the skill')

    lst = c.send('skills/list')['result']
    check(lst['resultType'] == 'complete' and lst['ttlMs'] >= 0 and lst['cacheScope'] in ('public', 'private'), 'skills/list carries resultType, ttlMs, cacheScope')
    entry = next(s for s in lst['skills'] if s['frontmatter']['name'] == 'betterspice')
    check(entry['uri'] == 'skill://betterspice/SKILL.md', 'the skill entry', entry['uri'])
    got = c.send('skills/get', {'uri': entry['uri']})['result']['skill']
    check(got == entry, 'skills/get gives the same entry')
    files = {}
    for f in entry['resources']:
        r = c.send('resources/read', {'uri': f['uri']})['result']
        raw = r['contents'][0]['text'].encode('utf-8')
        files[f['uri']] = raw.decode('utf-8')
        check(len(raw) == f['size'] and 'sha256:' + hashlib.sha256(raw).hexdigest() == f['digest'], f'{f["uri"]}: size and digest match the manifest', f'{len(raw)} bytes')
    skill = files[entry['uri']]
    fm = frontmatter(skill)
    check(fm.get('name') == 'betterspice' and fm.get('description') == entry['frontmatter']['description'], 'the frontmatter matches the entry field by field')
    check(skill.startswith('---\nname: betterspice\n') and 'BSPICE_PORT=1' in skill, 'SKILL.md starts with its frontmatter and says the headless rule')
    (out / 'SKILL.md').write_text(skill, encoding='utf-8')

    # the recipe of the skill, as written in it
    block = re.search(r'```json\n(\s*\{"ops": \[.*?\]\})\n\s*```', skill, re.S)
    check(block is not None, 'SKILL.md holds the RC recipe as a JSON block')
    ops = json.loads(block.group(1))
    c.call('open_circuit', {'json': {'bsc': 1, 'name': 'RC low-pass', 'parts': [], 'wires': [], 'labels': [], 'probes': []}})
    r = c.call('apply', ops)
    check(isinstance(r, dict) and r.get('mode') == 'headless', 'apply ran headless (BSPICE_PORT=1)', json.dumps(r)[:200])
    diags = c.call('get_diags', {})
    errs = [x for x in (diags.get('diags') or diags.get('diagnostics') or []) if str(x.get('severity', x.get('level', ''))).lower().startswith('e')] if isinstance(diags, dict) else []
    check(not errs, 'no diagnostics errors', json.dumps(diags)[:300])
    ac = c.call('simulate', {'analysis': 'ac', 'source': 'V1', 'fStart': 10, 'fStop': 1e6, 'ptsPerDec': 50})
    check(isinstance(ac, dict), 'the AC analysis ran', json.dumps(ac)[:200])
    m = c.call('measure', {'measurements': [{'name': 'fc', 'kind': 'bw3db', 'signal': 'V(OUT)'}]})
    fc = m['results'][0]['value']
    want = 1 / (2 * math.pi * 1000 * 1e-7)
    check(abs(fc - want) / want < 0.01, 'the -3 dB frequency is 1 / (2 pi R C)', f'{fc:.2f} Hz measured, {want:.2f} Hz by hand ({(fc - want) / want * 100:+.3f} %)')
    tran = c.call('simulate', {'analysis': 'tran', 'stop': 0.005, 'maxStep': 1e-6})
    pp = c.call('measure', {'measurements': [{'name': 'vpp', 'kind': 'pp', 'signal': 'V(OUT)', 'from': 0.003}]})['results'][0]['value']
    # 1 V amplitude at 1 kHz through the RC: |H| = 1 / sqrt(1 + (f / fc)^2) = 0.8467, so 1.693 V peak to peak
    want_pp = 2 / math.sqrt(1 + (1000 / want) ** 2)
    check(abs(pp - want_pp) / want_pp < 0.01, 'the transient amplitude at 1 kHz matches |H|', f'{pp:.4f} V pp measured, {want_pp:.4f} V by hand')
    saved = out / 'rc.bsc'
    c.call('save_circuit', {'path': str(saved)})
    doc = json.loads(saved.read_text(encoding='utf-8'))
    check(sorted(p['id'] for p in doc['parts']) == ['C1', 'G1', 'R1', 'V1'], 'the saved circuit holds V1, R1, C1, G1')
    e = c.send('skills/get', {'uri': 'skill://nope/SKILL.md'})
    check(e.get('error', {}).get('code') == -32602, 'an unknown skill is Invalid params')
    c.close()

    # the old handshake in a fresh process
    o = Client(a.bspice, env)
    i = o.send('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'old', 'version': '1'}}, modern=False)['result']
    check(i['protocolVersion'] == '2025-06-18' and 'tools' in i['capabilities'], 'the 2025-06-18 handshake still answers')
    o.p.stdin.write(b'{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    tl = o.send('tools/list', modern=False)['result']
    check(len(tl['tools']) > 30 and 'resultType' not in tl, 'old tools/list unchanged')
    rl = o.send('resources/list', modern=False)['result']
    check(any(r['uri'] == 'skill://betterspice/SKILL.md' for r in rl['resources']), 'old clients see the skill as a resource')
    o.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
