"""The website's release story, from the in-app What's new list (ui/src/shell/whatsnew.ts):
  - the home page section "New in <version>": the first six items of the newest version (the release email's six),
  - changelog.html: every version, newest first, with its date (the git tag's day; the newest without a tag gets [[date]],
    which fill_site_downloads.py fills),
  - a Changelog link after "All features" in the menu and the footer of every page, and its sitemap entry,
  - the CSS of both, as a style block in each of the two pages (never in site.css, which browsers keep cached).
Pictures: assets/img/new/<version>/<slug of the item title>.webp (thd-tab.webp for "THD tab"). An item with a picture is
shown as a picture card on the home page and at the top of its version on changelog.html.
Run it on the staging copy at each release:  python tools/release/site/changelog.py --site <staging folder>
"""
import argparse, datetime, glob, html, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
SRC = os.path.join(REPO, 'ui', 'src', 'shell', 'whatsnew.ts')
HOME_N = 6
# the release email (projects/launch-posts/release-email/<version>/release-<version>.html and its img/): the newest
# version is shown as that email, its top part on the home page and all of it on changelog.html
EMAIL = os.path.join(REPO, 'projects', 'launch-posts', 'release-email')
EMAIL_CLOSE = '</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table>'
START, END = '<!-- whatsnew:start -->', '<!-- whatsnew:end -->'
CSS_START, CSS_END = '/* changelog:start */', '/* changelog:end */'
CSS = CSS_START + '''
.lic .lic-sum li { padding: 12px 0; }
.lic .lic-sum li::before { content: none; }
.chg-ver { margin-top: 56px; }
.chg-ver h2 { display: flex; align-items: baseline; gap: 14px; }
.chg-date { font-size: 15px; font-weight: 400; color: var(--soft); }
.newfx { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 32px 28px; margin: 28px 0 32px; }
.newfx figure { margin: 0; }
.newfx img { display: block; width: 100%; aspect-ratio: 16 / 10; object-fit: cover; object-position: top left;
  background: var(--surface); border: 1px solid var(--rule); border-radius: var(--radius-surface); }
.newfx h4 { font-size: 15px; font-weight: 700; margin: 14px 0 6px; }
.newfx p { font-size: 15px; color: var(--soft); margin: 0; }

.relmail { margin: 28px 0 0; }
.relmail img { max-width: 100%; }
.relmail > table > tbody > tr > td { text-align: left !important; }
.relmail li::before, .lic .relmail li::before { content: none; }
@media only screen and (max-width: 480px) {
  .relmail .stack { display: block !important; width: 100% !important; padding: 0 0 14px 0 !important; }
  .relmail .col2 { max-width: 100% !important; }
  .relmail .gap { display: none !important; }
}
.relcard { max-width: 680px; margin: 28px 0 0; background: #ffffff; border-radius: 6px; overflow: hidden; color: #333333;
  font-size: 15px; line-height: 1.55; }
.relcard-head { background: #0d0d0d; padding: 22px 28px 18px; border-bottom: 4px solid #ff6b00; }
.relcard-head img { display: block; width: 260px; max-width: 100%; height: auto; }
.relcard-body { padding: 28px 28px 26px; }
.relcard h3 { font-size: 24px; line-height: 1.25; font-weight: 700; color: #1a1a1a; margin: 0 0 16px; }
.relcard p { color: #333333; margin: 0 0 16px; }
.relcard h4 { font-size: 15px; font-weight: 700; color: #1a1a1a; margin: 0 0 8px; }
.relcard ul, .lic .relcard ul { list-style: disc; margin: 0 0 24px; padding: 0 0 0 20px; max-width: none; color: #333333; border: 0; }
.relcard li, .lic .relcard li { margin: 0 0 6px; padding: 0; border: 0; position: static; color: #333333; display: list-item; }
.relcard li::before, .lic .relcard li::before { content: none; }
.relcard li b { color: #1a1a1a; font-weight: 700; }
.relcard .fx { margin: 0 0 26px; }
.relcard .fx p { margin: 0 0 12px; }
.relcard .fx img { display: block; width: 100%; height: auto; border: 1px solid #dddddd; border-radius: 4px; background: #0d0d0d; }
.relcard .btns { display: flex; flex-wrap: wrap; gap: 12px; margin: 0 0 24px; }
.relcard .rb { display: inline-block; padding: 12px 22px; border-radius: 4px; font-weight: 700; font-size: 15px; text-decoration: none;
  letter-spacing: 0; text-transform: none; }
.relcard .rb.pri { background: #ff6b00; color: #0d0d0d; }
.relcard .rb.sec { background: #ffffff; color: #1a1a1a; border: 1px solid #cccccc; font-weight: 400; padding: 11px 20px; }
.relcard .small { font-size: 14px; color: #555555; }
.relcard a:not(.rb) { color: #c45500; }
.relcard .sig { color: #333333; margin: 0; }
@media (max-width: 900px) { .newfx { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 600px) { .newfx { grid-template-columns: minmax(0, 1fr); } }
''' + CSS_END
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


def slug(t):
    return re.sub(r'[^a-z0-9]+', '-', t.lower()).strip('-')


def pic(site, ver, title):
    rel = f'assets/img/new/{ver}/{slug(title)}.webp'
    return rel if os.path.exists(os.path.join(site, rel)) else None


def card(site, ver, a, b):
    p = pic(site, ver, a)
    img = f'<img src="{p}" alt="{esc(a)} in BetterSPICE {ver}" loading="lazy" width="1200" height="750">' if p else ''
    return f'<figure>{img}<h4>{esc(a)}</h4><p>{esc(b)}</p></figure>'


def relcard(site, ver, items):
    """The release email as a card: each item with a picture as a block with its picture, the rest as a list."""
    shown = [(a, b, pic(site, ver, a)) for a, b in items if pic(site, ver, a)]
    rest = [(a, b) for a, b in items if not pic(site, ver, a)]
    blocks = ''.join(f'<div class="fx"><h4>{esc(a)}</h4><p>{esc(b)}</p><img src="{p}" alt="{esc(a)} in BetterSPICE {ver}" '
                     f'loading="lazy"></div>' for a, b, p in shown)
    li = ''.join(f'<li><b>{esc(a)}</b>: {esc(b)}</li>' for a, b in rest)
    more = (f"<h4>{'Also new' if shown else 'What&#39;s new'}</h4><ul>{li}</ul>") if rest else ''
    return (f'<div class="relcard"><div class="relcard-head"><img src="assets/email/wordmark-on-dark.png" alt="BetterSPICE" '
            f'width="260" height="46"></div><div class="relcard-body">'
            f'<h3>BetterSPICE {ver} is out</h3>'
            f'<p>If you have the app installed, it offers the update the next time you open it. Help &gt; Check for updates '
            f'gets it right away. The update only downloads what changed, and your circuits and settings stay as they are.</p>'
            f'{blocks}{more}'
            f'<div class="btns"><a class="rb pri" href="index.html#download">Download {ver}</a>'
            f'<a class="rb sec" href="https://app.bspicesim.com" rel="noopener">Try it in your browser</a></div>'
            f'<p class="small">Full notes on <a href="https://github.com/arwidcool/BetterSPICE/releases/tag/betterspice-v{ver}" '
            f'rel="noopener">GitHub</a>. Found a bug? Help &gt; Report a problem in the app.</p>'
            f'<p class="sig">Arwid</p></div></div>')


def email_rows(site, ver):
    """The release email's rows (header to signature, no unsubscribe row), its pictures copied into the site, or None."""
    f = os.path.join(EMAIL, ver, f'release-{ver}.html')
    if not os.path.exists(f):
        return None
    t = open(f, encoding='utf-8').read()
    body = t[t.index('<body'):t.index('</body>')]
    body = body[body.index('>') + 1:]
    lines = [l for l in body.split('\n') if l.strip() and 'display:none;max-height:0' not in l]
    lines = [l for l in lines if '{{unsubscribe_url}}' not in l and l.strip() not in ('</table>', EMAIL_CLOSE)]
    out = os.path.join(site, 'assets', 'img', 'release', ver)
    os.makedirs(out, exist_ok=True)
    for name in os.listdir(os.path.join(EMAIL, ver, 'img')):
        shutil.copyfile(os.path.join(EMAIL, ver, 'img', name), os.path.join(out, name))
    fix = lambda l: (l.replace('src="img/', f'src="assets/img/release/{ver}/').replace(', or reply to this e-mail', '')
                     .replace('<h1 ', '<h2 ').replace('</h1>', '</h2>').replace('https://bspicesim.com/#download', 'index.html#download'))
    return [fix(l) for l in lines]


def email_part(rows, upto):
    """The email from its header down to the row that holds `upto` (None: to the end), closed as the email closes."""
    keep = rows
    if upto:
        n = next(i for i, l in enumerate(rows) if upto in l)
        keep = rows[:n + 1]
    return '<div class="relmail">' + '\n'.join(keep) + EMAIL_CLOSE + '</div>'


def home_section(site, ver, items):
    cards = ''.join(card(site, ver, a, b) for a, b in items[:HOME_N])
    return (f'{START}\n<section class="s" id="new" aria-labelledby="new-h">\n  <div class="wrap">\n'
            f'    <p class="eyebrow"><b>09</b>New</p>\n    <h2 id="new-h">New in {ver}</h2>\n'
            f'    {email_part(rows, "Installed apps offer the update") if (rows := email_rows(site, ver)) else relcard(site, ver, items[:HOME_N])}\n'
            f'    <p style="margin-top:28px"><a class="btn sm" href="changelog.html">All changes, version by version</a></p>\n'
            f'  </div>\n</section>\n{END}')


def changelog_page(site, template, rels, dates):
    head_end = template.index('<main')
    foot = template[template.index('</main>'):]
    head = template[:head_end]
    title = 'BetterSPICE changelog'
    desc = 'Each BetterSPICE version lists the features it added, with its release date.'
    head = re.sub(r'<title>.*?</title>', f'<title>{title}</title>', head)
    head = re.sub(r'(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*',
                  lambda m: m.group(1) + desc, head)
    head = re.sub(r'(<meta (?:property="og:title"|property="og:image:alt"|name="twitter:title") content=")[^"]*',
                  lambda m: m.group(1) + title, head)
    head = head.replace('https://bspicesim.com/license.html', 'https://bspicesim.com/changelog.html')
    head = head.replace('https://bspicesim.com/assets/og/license.png', 'https://bspicesim.com/assets/img/og-home.png')
    parts = []
    for i, (ver, items) in enumerate(rels):
        if i == 0:
            parts.append(f'<section class="chg-ver" id="v{ver.replace(".", "-")}"><h2>{ver} <span class="chg-date">'
                         f'{day_text(dates.get(ver))}</span></h2>'
                         f'{email_part(rows, None) if (rows := email_rows(site, ver)) else relcard(site, ver, items)}</section>')
            continue
        shown = [(a, b) for a, b in items if pic(site, ver, a)]
        rest = [(a, b) for a, b in items if not pic(site, ver, a)]
        cards = f'<div class="newfx">{"".join(card(site, ver, a, b) for a, b in shown)}</div>' if shown else ''
        rows = f'<ul class="lic-sum">{"".join(f"<li><b>{esc(a)}</b><span>{esc(b)}</span></li>" for a, b in rest)}</ul>' if rest else ''
        parts.append(f'<section class="chg-ver" id="v{ver.replace(".", "-")}"><h2>{ver} <span class="chg-date">'
                     f'{day_text(dates.get(ver))}</span></h2>{cards}{rows}</section>')
    main = ('<main id="top">\n<section class="hero pg-hero">\n  <div class="wrap">\n    <p class="eyebrow">Changelog</p>\n'
            '    <h1 class="h1-sm">BetterSPICE changelog</h1>\n'
            '    <p class="lede">Each version below lists the features it added. Fixes are in the release notes on '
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
    sec = home_section(site, ver, items)
    if START in s:
        s = s[:s.index(START)] + sec + s[s.index(END) + len(END):]
    else:
        anchor = '\n\n</main>'
        if anchor not in s:
            sys.exit('index.html: no </main> to put the section before')
        s = s.replace(anchor, '\n' + sec + anchor, 1)
    open(idx, 'w', encoding='utf-8', newline='').write(s)
    tpl = open(os.path.join(site, 'license.html'), encoding='utf-8', newline='').read()
    open(os.path.join(site, 'changelog.html'), 'w', encoding='utf-8', newline='').write(changelog_page(site, tpl, rels, dates))
    # the styles go into the pages themselves: a changed site.css stays cached in browsers that saw the old one
    css = os.path.join(site, 'assets', 'site.css')
    c = open(css, encoding='utf-8', newline='').read()
    if CSS_START in c:
        c = c[:c.index(CSS_START)].rstrip('\n') + '\n' + c[c.index(CSS_END) + len(CSS_END):].lstrip('\n')
        open(css, 'w', encoding='utf-8', newline='').write(c)
    tag = f'<style id="chg-css">{CSS}</style>'
    for name in ('index.html', 'changelog.html'):
        f = os.path.join(site, name)
        t = open(f, encoding='utf-8', newline='').read()
        t = re.sub(r'<style id="chg-css">.*?</style>\n?', '', t, flags=re.S)
        t = t.replace('</head>', tag + '\n</head>', 1)
        open(f, 'w', encoding='utf-8', newline='').write(t)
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
