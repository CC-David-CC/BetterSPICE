"""The website's release story, from the in-app What's new list (ui/src/shell/whatsnew.ts):
  - the home page section "New in <version>": the first six items of the newest version (the release email's six),
  - changelog.html: every version, newest first, with its date (the git tag's day; the newest without a tag gets [[date]],
    which fill_site_downloads.py fills),
  - a Changelog link after "All features" in the menu and the footer of every page, and its sitemap entry.
Run it on the staging copy at each release:  python tools/release/site/changelog.py --site <staging folder>
"""
import argparse, datetime, glob, html, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
SRC = os.path.join(REPO, 'ui', 'src', 'shell', 'whatsnew.ts')
HOME_N = 6
START, END = '<!-- whatsnew:start -->', '<!-- whatsnew:end -->'
STR = r'''("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')'''


def unq(s):
    return re.sub(r'\\(.)', r'\1', s[1:-1])


def releases():
    t = open(SRC, encoding='utf-8').read()
    body = t[t.index('WHATS_NEW'):t.index('export function notesFor')]
    out = []
    for m in re.finditer(r"version:\s*'([0-9.]+)',\s*items:\s*\[(.*?)\n\s*\],", body, re.S):
        items = [(unq(a), unq(b)) for a, b in re.findall(r'title:\s*' + STR + r',\s*text:\s*' + STR, m.group(2))]
        out.append((m.group(1), items))
    if not out:
        sys.exit('no versions read from whatsnew.ts')
    return out


def tag_dates():
    r = subprocess.run(['git', '-C', REPO, 'for-each-ref', '--format=%(refname:short) %(creatordate:short)',
                        'refs/tags/betterspice-v*'], capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL)
    d = {}
    for line in r.stdout.splitlines():
        tag, day = line.split()
        d[tag.replace('betterspice-v', '')] = day
    return d


def day_text(iso):
    if not iso:
        return '[[date]]'
    t = datetime.date.fromisoformat(iso)
    return f'{t.day} {t.strftime("%B")} {t.year}'


def esc(s):
    # the site writes a true minus sign before a number (-40 °C -> −40 °C)
    # and a space between a number and V, and straight apostrophes (the site's style)
    s = re.sub(r'(?<![\w-])-(?=\d)', '\u2212', html.escape(s, quote=False)).replace('\u2019', "'")
    return re.sub(r'(\d)V\b', r'\1 V', s)


def home_section(ver, items):
    cards = ''.join(f'<div><h4>{esc(a)}</h4><p>{esc(b)}</p></div>' for a, b in items[:HOME_N])
    return (f'{START}\n<section class="s" id="new" aria-labelledby="new-h">\n  <div class="wrap">\n'
            f'    <p class="eyebrow"><b>09</b>New</p>\n    <h2 id="new-h">New in {ver}</h2>\n'
            f'    <div class="facts" style="margin-top:28px">{cards}</div>\n'
            f'    <p style="margin-top:28px"><a class="btn sm" href="changelog.html">All changes, version by version</a></p>\n'
            f'  </div>\n</section>\n{END}')


def changelog_page(template, rels, dates):
    head_end = template.index('<main')
    foot = template[template.index('</main>'):]
    head = template[:head_end]
    title = 'BetterSPICE changelog: what each version added'
    desc = 'What each BetterSPICE version added, newest first, from ' + rels[-1][0] + ' to ' + rels[0][0] + '.'
    head = re.sub(r'<title>.*?</title>', f'<title>{title}</title>', head)
    head = re.sub(r'(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*',
                  lambda m: m.group(1) + desc, head)
    head = re.sub(r'(<meta (?:property="og:title"|property="og:image:alt"|name="twitter:title") content=")[^"]*',
                  lambda m: m.group(1) + title, head)
    head = head.replace('https://bspicesim.com/license.html', 'https://bspicesim.com/changelog.html')
    head = head.replace('https://bspicesim.com/assets/og/license.png', 'https://bspicesim.com/assets/img/og-home.png')
    parts = []
    for ver, items in rels:
        rows = ''.join(f'<li><b>{esc(a)}</b><span>{esc(b)}</span></li>' for a, b in items)
        parts.append(f'<section id="v{ver.replace(".", "-")}"><h2>{ver} <span class="muted" style="font-weight:400;font-size:.6em">'
                     f'{day_text(dates.get(ver))}</span></h2><ul class="lic-sum">{rows}</ul></section>')
    main = ('<main id="top">\n<section class="hero pg-hero">\n  <div class="wrap">\n    <p class="eyebrow">Changelog</p>\n'
            '    <h1 class="h1-sm">BetterSPICE changelog</h1>\n'
            '    <p class="lede">What each version added, newest first. Fixes are in the release notes on '
            '<a href="https://github.com/arwidcool/BetterSPICE/releases" rel="noopener">GitHub</a>.</p>\n'
            '  </div>\n</section>\n<div class="wrap lic">\n' + '\n'.join(parts) + '\n</div>\n')
    return head + main + foot


def add_links(s):
    s = s.replace('<a href="features.html">All features</a><a href="manual/index.html">Manual</a>',
                  '<a href="features.html">All features</a><a href="changelog.html">Changelog</a><a href="manual/index.html">Manual</a>')
    s = s.replace('<a href="features.html">All features</a></div>',
                  '<a href="features.html">All features</a><a href="changelog.html">Changelog</a></div>')
    return s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--site', required=True)
    a = ap.parse_args()
    site = a.site.rstrip('/\\')
    rels, dates = releases(), tag_dates()
    ver, items = rels[0]
    idx = os.path.join(site, 'index.html')
    s = open(idx, encoding='utf-8', newline='').read()
    sec = home_section(ver, items)
    if START in s:
        s = s[:s.index(START)] + sec + s[s.index(END) + len(END):]
    else:
        anchor = '\n\n</main>'
        if anchor not in s:
            sys.exit('index.html: no </main> to put the section before')
        s = s.replace(anchor, '\n' + sec + anchor, 1)
    open(idx, 'w', encoding='utf-8', newline='').write(s)
    tpl = open(os.path.join(site, 'license.html'), encoding='utf-8', newline='').read()
    open(os.path.join(site, 'changelog.html'), 'w', encoding='utf-8', newline='').write(changelog_page(tpl, rels, dates))
    n = 0
    for p in glob.glob(os.path.join(site, '**', '*.html'), recursive=True):
        t = open(p, encoding='utf-8', newline='').read()
        if 'changelog.html">Changelog' in t:
            continue
        u = add_links(t)
        if u != t:
            open(p, 'w', encoding='utf-8', newline='').write(u)
            n += 1
    sm = os.path.join(site, 'sitemap.xml')
    if os.path.exists(sm):
        x = open(sm, encoding='utf-8', newline='').read()
        if '/changelog.html<' not in x:
            x = x.replace('</urlset>', '  <url><loc>https://bspicesim.com/changelog.html</loc></url>\n</urlset>')
            open(sm, 'w', encoding='utf-8', newline='').write(x)
    print(f'home section New in {ver} ({min(HOME_N, len(items))} items), changelog.html {len(rels)} versions, links on {n} pages')


if __name__ == '__main__':
    main()
