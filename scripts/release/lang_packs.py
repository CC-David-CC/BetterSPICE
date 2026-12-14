#!/usr/bin/env python3
"""Language packs release: build, publish, site page.

  python scripts/release/lang_packs.py build   [--src ui/public/lang] [--out D:/BetterSPICE-temp/lang-packs/out]
  python scripts/release/lang_packs.py publish [--out DIR] [--dry-run]
  python scripts/release/lang_packs.py site    --site DIR [--out DIR]

The packs live on one GitHub release with the fixed tag `language-packs` (not a version). Assets: each `<id>.json`,
`packs.json` (the index for the site), `packs.tsv` (the index the install scripts read: id, size, sha256),
`install-pack.ps1` and `install-pack.sh`. `publish` uploads with `gh release upload --clobber`; `--dry-run` only prints.
"""
import argparse, hashlib, html, json, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
REPO = 'arwidcool/BetterSPICE'
TAG = 'language-packs'
BASE_URL = f'https://github.com/{REPO}/releases/download/{TAG}'
DEFAULT_SRC = os.path.join(ROOT, 'ui', 'public', 'lang')
DEFAULT_OUT = 'D:/BetterSPICE-temp/lang-packs/out'
SCRIPTS = ['install-pack.ps1', 'install-pack.sh']
ID_RE = re.compile(r'^[\w-]+$')
PH_RE = re.compile(r'\{(x|\d+)\}')
NOT_PACKS = {'en', 'where', 'index'}


def placeholders(text):
    return PH_RE.findall(text)


def check_value(key, val):
    """None when the translation keeps the key's fills as the app reads them, else the problem: {x} keeps the count;
    numbered {1}..{n} may change the order and leave a fill out (a plural ending), each number at most once
    (as tools/text/pack-check.mjs and ui/src/i18n/translate.ts)."""
    want = placeholders(key)
    got = placeholders(val)
    if got and all(g.isdigit() for g in got):
        nums = [int(g) for g in got]
        if len(set(nums)) == len(nums) and all(1 <= n <= len(want) for n in nums):
            return None
        return 'numbered placeholders must be in {1}..{n}, each at most once'
    if len(want) != len(got):
        return f'{len(want)} placeholder(s) in the English text, {len(got)} in the translation'
    if got and all(g == 'x' for g in got):
        return None
    if got:
        return 'mixes {x} and numbered placeholders'
    return None


def load_json(path):
    with open(path, 'rb') as f:
        raw = f.read()
    return raw, json.loads(raw.decode('utf-8-sig'))


def validate(pid, obj, baseline):
    """The problems of one pack (a list of strings, empty when fine) and its coverage."""
    errs = []
    if not ID_RE.match(pid):
        errs.append(f'id {pid!r} is not letters, digits, - and _')
    if not isinstance(obj, dict):
        return ['not a JSON object'], 0
    done = 0
    for k, v in obj.items():
        if not isinstance(v, str):
            errs.append(f'{k!r}: value is not a string')
            continue
        if k.startswith('_'):
            continue
        p = check_value(k, v)
        if p:
            errs.append(f'{k!r}: {p}')
        if k in baseline and v.strip():
            done += 1
    return errs, done


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 16), b''):
            h.update(chunk)
    return h.hexdigest()


def build(src, out, allow_bad=False, scripts=HERE):
    en_path = os.path.join(src, 'en.json')
    _, en = load_json(en_path)
    baseline = {k for k, v in en.items() if not k.startswith('_') and isinstance(v, str)}
    ids = sorted(f[:-5] for f in os.listdir(src) if f.endswith('.json') and f[:-5] not in NOT_PACKS)
    if not ids:
        sys.exit('build: no packs in ' + src)
    problems = []
    rows = []
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    for pid in ids:
        path = os.path.join(src, pid + '.json')
        try:
            raw, obj = load_json(path)
        except Exception as e:
            problems.append(f'{pid}: not valid JSON ({e})')
            continue
        errs, done = validate(pid, obj, baseline)
        for e in errs[:20]:
            problems.append(f'{pid}: {e}')
        if len(errs) > 20:
            problems.append(f'{pid}: and {len(errs) - 20} more')
        if errs and not allow_bad:
            continue
        dst = os.path.join(out, pid + '.json')
        with open(dst, 'wb') as f:
            f.write(raw.decode('utf-8-sig').encode('utf-8'))
        rows.append({
            'id': pid,
            'native': str(obj.get('_language_native') or pid),
            'english': str(obj.get('_language_english') or pid),
            'author': str(obj.get('_author') or ''),
            'version': str(obj.get('_version') or ''),
            'done': done,
            'total': len(baseline),
            'coverage': round(100.0 * done / len(baseline), 1),
            'size': os.path.getsize(dst),
            'sha256': sha256(dst),
            'file': pid + '.json',
        })
    if problems and allow_bad:
        print('build: WARNING, packs with problems included:', file=sys.stderr)
        for p in problems:
            print('  ' + p, file=sys.stderr)
    elif problems:
        shutil.rmtree(out, ignore_errors=True)
        print('build FAILED (--allow-bad builds them anyway):', file=sys.stderr)
        for p in problems:
            print('  ' + p, file=sys.stderr)
        return 1
    for s in SCRIPTS:
        if not os.path.isfile(os.path.join(scripts, s)):
            shutil.rmtree(out, ignore_errors=True)
            print(f'build FAILED: {s} is missing in {scripts}', file=sys.stderr)
            return 1
        shutil.copyfile(os.path.join(scripts, s), os.path.join(out, s))
    index = {'repo': REPO, 'tag': TAG, 'base_url': BASE_URL, 'english_texts': len(baseline), 'packs': rows}
    with open(os.path.join(out, 'packs.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(index, f, ensure_ascii=False, indent=1)
        f.write('\n')
    with open(os.path.join(out, 'packs.tsv'), 'w', encoding='utf-8', newline='\n') as f:
        for r in rows:
            f.write(f"{r['id']}\t{r['size']}\t{r['sha256']}\n")
    print(f'build: {len(rows)} pack(s) -> {out}: ' + ', '.join(f"{r['id']} {r['coverage']}%" for r in rows))
    return 0


def assets(out):
    names = sorted(f for f in os.listdir(out) if f.endswith('.json') or f in ('packs.tsv', *SCRIPTS))
    if 'packs.json' not in names:
        sys.exit(f'publish: no build in {out}. Run build first.')
    return [os.path.join(out, n) for n in names]


def publish(out, dry):
    files = assets(out)
    create = ['gh', 'release', 'create', TAG, '-R', REPO, '--title', 'Language packs', '--latest=false',
              '--notes', 'Language packs for the desktop apps. Install: see the Language packs page on bspicesim.com.']
    upload = ['gh', 'release', 'upload', TAG, '-R', REPO, '--clobber'] + files
    if dry:
        print('publish --dry-run (nothing is run)')
        print('  1. gh release view', TAG, '-R', REPO, ' (if missing:)')
        print('     ' + ' '.join(create))
        print('  2. ' + ' '.join(upload))
        return 0
    r = subprocess.run(['gh', 'release', 'view', TAG, '-R', REPO], capture_output=True, text=True)
    if r.returncode != 0:
        subprocess.run(create, check=True)
    subprocess.run(upload, check=True)
    return 0


# ---- site page --------------------------------------------------------------------------------------------------

def size_text(n):
    return f'{n / 1024:.0f} KB' if n >= 1024 else f'{n} B'


def page_main(index):
    rows = []
    for p in index['packs']:
        rows.append(
            '<tr>'
            f'<td><strong>{html.escape(p["native"])}</strong><br><span class="lp-en">{html.escape(p["english"])}</span></td>'
            f'<td>{p["coverage"]:g} %</td>'
            f'<td>{html.escape(p["author"] or "-")}</td>'
            f'<td>{html.escape(p["version"] or "-")}</td>'
            f'<td>{size_text(p["size"])}</td>'
            f'<td><a class="btn sm lp-dl" href="{html.escape(index["base_url"])}/{html.escape(p["file"])}" rel="noopener">Download</a></td>'
            '</tr>')
    b = html.escape(index['base_url'])
    ps = html.escape(f'irm {index["base_url"]}/install-pack.ps1 | iex')
    ps1 = html.escape(f'& ([scriptblock]::Create((irm {index["base_url"]}/install-pack.ps1))) pl')
    sh = html.escape(f'curl -fsSL {index["base_url"]}/install-pack.sh | sh')
    sh1 = html.escape(f'curl -fsSL {index["base_url"]}/install-pack.sh | sh -s -- pl')
    return f'''<main id="top">
<section class="hero pg-hero art-hero">
  <div class="wrap">
    <p class="eyebrow">Languages</p>
    <h1 class="h1-sm">Language packs</h1>
    <div class="art">
      <p class="lede">Download a language pack.</p>
    </div>
  </div>
</section>
<section class="art-sec">
  <div class="wrap">
    <div class="lp-wrap"><table class="lp-table">
      <thead><tr><th>Language</th><th>Translated</th><th>Author</th><th>Version</th><th>Size</th><th></th></tr></thead>
      <tbody>
{chr(10).join(rows)}
      </tbody>
    </table></div>
    <p class="lp-phone">Install on a computer.</p>
    <div class="ct-grid lp-install">
      <div class="ct"><h2>Windows</h2><p>All packs:</p>
        <pre class="lp-cmd"><code>{ps}</code></pre>
        <p>One pack:</p>
        <pre class="lp-cmd"><code>{ps1}</code></pre></div>
      <div class="ct"><h2>macOS and Linux</h2><p>All packs:</p>
        <pre class="lp-cmd"><code>{sh}</code></pre>
        <p>One pack:</p>
        <pre class="lp-cmd"><code>{sh1}</code></pre></div>
      <div class="ct"><h2>Without a script</h2><p>Download the file. In the app: Languages, Open packs folder. Drop it in.</p></div>
      <div class="ct"><h2>Then</h2><p>Open Languages. The pack is listed.</p></div>
    </div>
    <p class="ct-note">All packs on <a href="https://github.com/{REPO}/releases/tag/{TAG}" rel="noopener">GitHub</a>. Made a pack? <a href="mailto:collab@bspicesim.com">collab@bspicesim.com</a></p>
  </div>
</section>
</main>'''


STYLE = '''<style>
.lp-wrap{overflow-x:auto;margin:8px 0 12px}
.lp-table{width:100%;border-collapse:collapse;font-size:16px}
.lp-table th{text-align:left;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);padding:8px 14px;border-bottom:1px solid var(--rule)}
.lp-table td{padding:12px 14px;border-bottom:1px solid var(--rule);vertical-align:middle}
.lp-table td:nth-child(2){white-space:nowrap}
.lp-en{color:var(--muted);font-size:14px}
.lp-install{margin-top:20px;grid-template-columns:minmax(0,1fr)}
.lp-install .ct{min-width:0}
.lp-cmd{margin:0 0 14px;padding:10px 12px;background:#0D0D0D;border:1px solid var(--rule);overflow-x:auto}
.lp-cmd code{font-family:var(--mono);font-size:13px;color:var(--text);white-space:pre}
.lp-phone{display:none;color:var(--muted);margin:8px 0 12px}
@media (max-width:640px){.lp-install{display:none}.lp-phone{display:block}.lp-table th:nth-child(3),.lp-table td:nth-child(3),.lp-table th:nth-child(4),.lp-table td:nth-child(4),.lp-table th:nth-child(5),.lp-table td:nth-child(5){display:none}.lp-table th,.lp-table td{padding:10px 8px}}
</style>
<!-- lang-packs:generated -->'''


def site(site_dir, out):
    with open(os.path.join(out, 'packs.json'), encoding='utf-8') as f:
        index = json.load(f)
    with open(os.path.join(site_dir, 'contact.html'), encoding='utf-8') as f:
        t = f.read()
    head, rest = t.split('<main id="top">', 1)
    tail = rest.split('</main>', 1)[1]
    title, desc = 'Language packs - BetterSPICE', 'Language packs for the BetterSPICE desktop apps.'
    head = head.replace('Contact BetterSPICE', title)
    head = re.sub(r'(name="description" content=")[^"]*', r'\g<1>' + desc, head)
    head = re.sub(r'(og:description" content=")[^"]*', r'\g<1>' + desc, head)
    head = re.sub(r'(twitter:description" content=")[^"]*', r'\g<1>' + desc, head)
    head = head.replace('https://bspicesim.com/contact', 'https://bspicesim.com/languages')
    head = re.sub(r'<script type="application/ld\+json">.*?</script>\n?', '', head, flags=re.S)
    head = re.sub(r'<style>\s*\.ct-grid.*?</style>', lambda m: m.group(0) + '\n' + STYLE, head, count=1, flags=re.S)
    tail = re.sub(r'<script>document\.querySelectorAll\(\'\.ct \.cp\'\).*?</script>\n?', '', tail, flags=re.S)
    page = head + page_main(index) + tail
    with open(os.path.join(site_dir, 'languages.html'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(page)
    sm = os.path.join(site_dir, 'sitemap.xml')
    if os.path.exists(sm):
        s = open(sm, encoding='utf-8').read()
        if 'bspicesim.com/languages' not in s:
            s = s.replace('</urlset>', '  <url><loc>https://bspicesim.com/languages</loc></url>\n</urlset>')
            open(sm, 'w', encoding='utf-8', newline='\n').write(s)
    n = 0
    for name in os.listdir(site_dir):
        if not name.endswith('.html'):
            continue
        fp = os.path.join(site_dir, name)
        t = open(fp, encoding='utf-8').read()
        m = re.search(r'(<h5>Get it</h5>.*?)(<a href="https://github\.com/arwidcool/BetterSPICE" rel="noopener">)', t, flags=re.S)
        if m and 'href="languages.html"' not in t:
            t = t[:m.end(1)] + '<a href="languages.html">Language packs</a>' + t[m.end(1):]
            open(fp, 'w', encoding='utf-8', newline='\n').write(t)
            n += 1
    print(f'site: footer link added to {n} page(s)')
    print('site: wrote', os.path.join(site_dir, 'languages.html'), f'({len(index["packs"])} pack(s))')
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    b = sub.add_parser('build')
    b.add_argument('--src', default=DEFAULT_SRC)
    b.add_argument('--out', default=DEFAULT_OUT)
    b.add_argument('--scripts', default=HERE, help='folder with the install scripts')
    b.add_argument('--allow-bad', action='store_true', help='include packs that fail the checks (warns)')
    p = sub.add_parser('publish')
    p.add_argument('--out', default=DEFAULT_OUT)
    p.add_argument('--dry-run', action='store_true')
    s = sub.add_parser('site')
    s.add_argument('--site', required=True)
    s.add_argument('--out', default=DEFAULT_OUT)
    a = ap.parse_args()
    if a.cmd == 'build':
        return build(a.src, a.out, a.allow_bad, a.scripts)
    if a.cmd == 'publish':
        return publish(a.out, a.dry_run)
    return site(a.site, a.out)


if __name__ == '__main__':
    sys.exit(main())
