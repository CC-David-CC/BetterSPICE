"""Step 3: BetterSPICE user manual -> SITE_ROOT/manual/ (one page per chapter, part page and look-up page).

Reads docs/manual/manual.html (the print layout the PDF is made from) and its images in docs/manual/img/print, and the
site's own header, notice bar and footer from website-playground/features.html. Writes:
  manual/index.html          contents: parts and chapters, the "How do I" shortcuts, the PDF download
  manual/start.html, quick.html, p1..p8.html, reference.html, s01..s58.html, a-z.html
  manual/manual.css, manual.js, search-index.js (headings + snippets + words), img/*.webp
Usage: python build_manual.py [--no-images]
"""
import re, sys, json, html, shutil, pathlib, hashlib
from bs4 import BeautifulSoup, NavigableString, Tag

import os as _o
ROOT = pathlib.Path(_o.path.normpath(_o.path.join(_o.path.dirname(_o.path.abspath(__file__)), '..', '..', '..', '..')))
SRC = ROOT / 'docs/manual/manual.html'
IMGSRC = ROOT / 'docs/manual/img/print'
SITE = pathlib.Path(_o.environ.get('SITE_ROOT') or __import__('sys').exit('SITE_ROOT is not set: name the staging copy of the site'))
OUT = SITE / 'manual'
HERE = pathlib.Path(__file__).resolve().parent
PDF_HREF = '../docs/BetterSPICE-User-Manual.pdf'
import os as _os
PDF_PAGES, PDF_MB = int(_os.environ.get('PDF_PAGES', '690')), _os.environ.get('PDF_MB', '20')
DO_IMAGES = '--no-images' not in sys.argv

ROMAN_KIND = {'Tutorial': 'tutorial', 'How-to': 'howto', 'Explanation': 'explanation', 'Reference': 'reference', 'Look-up': 'lookup'}

def text(el):
    return re.sub(r'\s+', ' ', el.get_text(' ') if isinstance(el, Tag) else str(el)).strip()

def esc(s):
    return html.escape(s, quote=True)

# ------------------------------------------------------------------ read the source
src = SRC.read_text(encoding='utf-8')
version = re.search(r'User manual for BetterSPICE ([\d.]+)', src).group(1)
body_html = src[src.index('<body>') + 6: src.rindex('</body>')]
soup = BeautifulSoup(body_html, 'html.parser')
tops = [c for c in soup.children if isinstance(c, Tag)]

# ------------------------------------------------------------------ units: one page each
units = []          # dicts: key, file, kind ('front'|'part'|'chapter'|'index'), title, el, ...
part_of = {}
cur_part = None
for el in tops:
    i = el.get('id')
    cls = el.get('class') or []
    if i in ('cover', 'toc', 'back'):
        continue
    if 'partpage' in cls:
        if i == 'refdiv':
            u = dict(key=i, file='reference.html', kind='part', roman='', title=text(el.find('h1')), short='Reference', el=el)
        else:
            roman = text(el.find(class_='pnum')).replace('Part', '').strip()
            u = dict(key=i, file=f'{i}.html', kind='part', roman=roman, title=text(el.find('h1')), short=f'Part {roman}', el=el)
            cur_part = u
        units.append(u)
        continue
    if i in ('start', 'quick'):
        h = el.find('h1')
        units.append(dict(key=i, file=f'{i}.html', kind='front', title=text(h), short=text(h), el=el))
        continue
    if i == 'index':
        units.append(dict(key=i, file='a-z.html', kind='index', title='Index', short='Index', el=el))
        continue
    if re.fullmatch(r's\d\d', i or ''):
        op = el.find('header', class_='opener')
        k = op.find(class_='kind')
        u = dict(key=i, file=f'{i}.html', kind='chapter', num=i[1:], title=text(op.find('h2')), part=cur_part,
                 ckind=text(k) if k else '', el=el)
        units.append(u)
        continue
    raise SystemExit(f'unexpected top-level element {el.name} id={i} class={cls}')

chapters = [u for u in units if u['kind'] == 'chapter']
assert len(chapters) == 76, len(chapters)
partpages = [u for u in units if u['kind'] == 'part']
for p in partpages:
    p['chapters'] = []
for c in chapters:
    c['part']['chapters'].append(c)

# ------------------------------------------------------------------ ids: page and a readable label for each
id_page, id_label, id_title = {}, {}, {}
for key in ('toc', 'cover', 'back'):
    id_page[key] = 'index.html'; id_label[key] = 'Contents'; id_title[key] = 'Contents'
for u in units:
    el = u['el']
    if u['kind'] == 'chapter':
        base = str(int(u['num']))
        lab, ttl = base, u['title']
    else:
        lab, ttl = u['short'], u['title']
    u['subs'] = []
    for d in [el] + list(el.find_all(True)):
        if d.name == 'h3' and d.get('id'):
            hn = d.find(class_='hn')
            if u['kind'] == 'chapter':
                lab = text(hn) if hn else base
            else:
                lab = u['short']
            ttl = text(d).replace(text(hn), '', 1).strip() if hn else text(d)
            u['subs'].append(dict(id=d['id'], n=text(hn) if hn else '', title=ttl, html=''.join(str(x) for x in d.contents if not (isinstance(x, Tag) and 'hn' in (x.get('class') or [])))))
        i = d.get('id')
        if i:
            if i in id_page:
                raise SystemExit(f'duplicate id {i}')
            id_page[i] = u['file']
            id_label[i] = lab if d is not el else (base if u['kind'] == 'chapter' else u['short'])
            id_title[i] = ttl if d is not el else u['title']

def href_for(i, here):
    page = id_page.get(i)
    if page is None:
        raise SystemExit(f'link to unknown id #{i} from {here}')
    if page == here:
        return '#' + i
    top = (page == f'{i}.html') or (i in ('toc', 'cover', 'back')) or (page == 'a-z.html' and i == 'index')         or (page == 'reference.html' and i == 'refdiv')
    return page if top else f'{page}#{i}'

# ------------------------------------------------------------------ images
img_jobs = {}
def web_image(srcname):
    # img/print/<name>__<px>.jpg -> img/<name>__<px>.webp
    stem = pathlib.Path(srcname).stem
    img_jobs[stem] = IMGSRC / (stem + '.jpg')
    return f'img/{stem}.webp'

# ------------------------------------------------------------------ clean one unit for the screen
def clean(u):
    el = u['el']
    here = u['file']
    # print-only page numbers
    for s in el.find_all('span', class_=['xp', 'pg']):
        s.decompose()
    for t in el.find_all(attrs={'style': True}):
        st = t['style']
        st2 = re.sub(r'page:[^;"]*;?', '', st).strip()
        m = re.search(r'max-width:([\d.]+)mm', st2)
        if m and t.name == 'figure':
            st2 = st2.replace(m.group(0), f'max-width:{min(100, float(m.group(1)) / 174 * 100):.1f}%')
        if st2: t['style'] = st2
        else: del t['style']
    # links: page numbers become section numbers, every #id becomes page#id
    for a in el.find_all('a', href=True):
        h = a['href']
        if not h.startswith('#'):
            continue
        i = h[1:]
        a['href'] = href_for(i, here)
        t = a.get_text().strip()
        if re.fullmatch(r'\d+', t):
            a.string = id_label[i]
            a['title'] = id_title[i]
            a['class'] = (a.get('class') or []) + ['sref']
    # "p. <a>" in the glossary's refs: drop the "p."
    for g in el.find_all('span', class_='gref'):
        for n in list(g.children):
            if isinstance(n, NavigableString) and n.strip().startswith('p.'):
                n.replace_with(n.replace('p.\xa0', '').replace('p. ', ''))
    # the index: one link per section, not per page
    for pg in el.find_all('span', class_='pgs'):
        seen, keep = set(), []
        for a in pg.find_all('a'):
            k = a.get_text()
            if k in seen: continue
            seen.add(k); keep.append(a)
        pg.clear()
        for j, a in enumerate(keep):
            if j: pg.append(', ')
            pg.append(a)
    # chapter opener: Contents / Index links
    for a in el.select('.opener .eyebrow a'):
        pass
    # the task index's column is a section, not a page
    if u['key'] == 's09':
        for th in el.find_all('th'):
            if th.get_text().strip() == 'Page':
                th.string = 'Section'
    # Start here: the PDF viewer search tip
    for d in el.select('.howto-find > div'):
        if 'PDF viewer' in d.get_text():
            hf = d.find(class_='hf')
            rest = BeautifulSoup('Press <span class="chord"><kbd>/</kbd></span> on any page of this manual and type a word. The '
                                 f'<a class="xref" href="{href_for("s18", here)}">glossary</a> and the <a class="xref" href="{href_for("s09", here)}">task index</a> list the words other simulators use too.', 'html.parser')
            for n in list(d.children):
                if n is not hf: n.extract()
            d.append(rest)
    # figures: web images, the zoom viewer, a frame
    for img in el.find_all('img'):
        s = img['src']
        assert s.startswith('img/print/'), s
        img['src'] = web_image(s)
        img['data-zoom'] = ''
        img['loading'] = 'lazy'
        img['decoding'] = 'async'
        img['data-stem'] = pathlib.Path(s).stem
        par = img.parent
        if 'callout' in (par.get('class') or []):
            par['class'] = par['class'] + ['shot']
        else:
            w = soup.new_tag('div', attrs={'class': 'shot'})
            img.wrap(w)
    # wide tables scroll inside their box
    for t in el.find_all('table'):
        if t.find_parent('table'): continue
        w = soup.new_tag('div', attrs={'class': 'tscroll', 'tabindex': '0', 'role': 'region', 'aria-label': (text(t.caption) if t.caption else 'Table')})
        t.wrap(w)
    for p in el.find_all('pre'):
        p['tabindex'] = '0'
    return el

for u in units:
    clean(u)

# ------------------------------------------------------------------ site chrome from features.html
feat = (SITE / 'features.html').read_text(encoding='utf-8')
notice = re.search(r'<div class="notice".*?</div></div>', feat, re.S).group(0)
header = re.search(r'<header class="top">.*?</header>', feat, re.S).group(0)
footer = re.search(r'<footer>.*?</footer>', feat, re.S).group(0)

def up(fragment):
    def fix(m):
        attr, url = m.group(1), m.group(2)
        if re.match(r'(https?:|mailto:|#|/|data:)', url): return m.group(0)
        if url.startswith('manual/'): url = url[len('manual/'):]
        else: url = '../' + url
        return f'{attr}="{url}"'
    return re.sub(r'\b(href|src)="([^"]*)"', fix, fragment)

header = up(header).replace('<a class="on" href="../features.html">', '<a href="../features.html">')
# the Manual item (online or, while the manual is not deployed, the PDF): the current page here
MAN = r'<a href="(?:index\.html|\.\./docs/BetterSPICE-User-Manual\.pdf)"(?: target="_blank" rel="noopener")?>Manual</a>'
header, n1 = re.subn(r'(<nav aria-label="Main">[\s\S]*?)' + MAN, lambda m: m.group(1) + '<a class="on" href="index.html" aria-current="page">Manual</a>', header, count=1)
header, n2 = re.subn(r'(<div class="menu-panel"[\s\S]*?)' + MAN, lambda m: m.group(1) + '<a class="on" href="index.html">Manual</a>', header, count=1)
if not n2:
    header = header.replace('>All features</a></div></div>', '>All features</a><a class="on" href="index.html">Manual</a></div></div>')
assert n1, 'features.html has no Manual nav item'
footer = re.sub(r'<a href="(?:index\.html|\.\./docs/BetterSPICE-User-Manual\.pdf)"(?: target="_blank" rel="noopener")?>User manual</a>', '<a href="index.html">User manual</a>', footer)
notice, footer = up(notice), up(footer)

# ------------------------------------------------------------------ order, sidebar
order = [u for u in units]  # start, quick, p1, s01.., refdiv, p5.., index
contents_unit = dict(key='toc', file='index.html', kind='contents', title='Contents', short='Contents')
seq = [contents_unit] + order

def sidebar(cur):
    out = ['<nav class="mtoc" aria-label="Manual contents">']
    def item(u, label, extra=''):
        on = ' class="on" aria-current="page"' if u is cur else ''
        return f'<a href="{u["file"]}"{on}>{label}</a>{extra}'
    out.append('<ul class="mt-top">')
    out.append(f'<li>{item(contents_unit, "Contents")}</li>')
    for u in units:
        if u['kind'] == 'front':
            out.append(f'<li>{item(u, esc(u["title"]))}</li>')
    out.append('</ul>')
    for p in partpages:
        if p['key'] == 'refdiv':
            out.append(f'<div class="mt-ref"><a href="{p["file"]}"{" class=\"on\" aria-current=\"page\"" if p is cur else ""}>Reference</a></div>')
            continue
        open_ = cur is p or (cur.get('part') is p)
        out.append(f'<div class="mt-part{" open" if open_ else ""}"><a class="mt-ph{" on" if p is cur else ""}" href="{p["file"]}"{" aria-current=\"page\"" if p is cur else ""}><span class="tn">{p["roman"]}</span><span>{esc(p["title"])}</span></a><ul>')
        for c in p['chapters']:
            subs = ''
            if c is cur and c['subs']:
                subs = '<ul class="mt-subs">' + ''.join(f'<li><a href="#{s["id"]}" data-sec="{s["id"]}"><span class="hn">{s["n"]}</span><span>{esc(s["title"])}</span></a></li>' for s in c['subs']) + '</ul>'
            on = ' class="on" aria-current="page"' if c is cur else ''
            out.append(f'<li><a href="{c["file"]}"{on}><span class="tn">{c["num"]}</span><span>{esc(c["title"])}</span></a>{subs}</li>')
        out.append('</ul></div>')
    idx = next(u for u in units if u['kind'] == 'index')
    out.append(f'<ul class="mt-top mt-end"><li>{item(idx, "Index A–Z")}</li><li><a href="{PDF_HREF}" target="_blank" rel="noopener">Download the PDF</a></li></ul>')
    out.append('</nav>')
    return ''.join(out)

SEARCH = ('<div class="msearch" role="search"><label class="sr-only" for="msq">Search the manual</label>'
          '<svg class="ms-ico" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 11l3.5 3.5" stroke="currentColor" stroke-width="1.6"/></svg>'
          '<input id="msq" type="search" placeholder="Search the manual" autocomplete="off" spellcheck="false" aria-controls="msr" aria-expanded="false">'
          '<kbd class="ms-key" aria-hidden="true">/</kbd></div>'
          '<div class="msr" id="msr" role="listbox" aria-label="Search results" hidden></div>')

def page(u, main_html, title, desc):
    i = seq.index(u)
    prev_u = seq[i - 1] if i > 0 else None
    next_u = seq[i + 1] if i + 1 < len(seq) else None
    def lab(x):
        if x['kind'] == 'chapter': return f'<span class="pn-n">{x["num"]}</span>{esc(x["title"])}'
        if x['kind'] == 'part' and x['roman']: return f'<span class="pn-n">Part {x["roman"]}</span>{esc(x["title"])}'
        return esc(x['title'] if x['kind'] != 'part' else 'Reference')
    pn = '<nav class="pn" aria-label="Previous and next">'
    pn += f'<a class="pn-prev" href="{prev_u["file"]}" rel="prev"><span class="pn-k">Previous</span><span class="pn-t">{lab(prev_u)}</span></a>' if prev_u else '<span></span>'
    pn += f'<a class="pn-next" href="{next_u["file"]}" rel="next"><span class="pn-k">Next</span><span class="pn-t">{lab(next_u)}</span></a>' if next_u else '<span></span>'
    pn += '</nav>'
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<meta name="theme-color" content="#0D0D0D">
<meta name="color-scheme" content="dark">
<link rel="icon" href="../assets/icons/favicon.svg" type="image/svg+xml">
<link rel="icon" href="../assets/icons/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="../assets/icons/apple-touch-icon.png">
<link rel="stylesheet" href="../assets/site.css">
<link rel="stylesheet" href="manual.css">
</head>
<body class="manual" data-page="{u['file']}">
<a class="skip" href="#mc">Skip to the text</a>
{notice}

{header}

<main class="mlayout" id="top">
  <aside class="mside" id="mside" aria-label="Manual navigation">
    <div class="mside-in">
      <div class="mside-head"><a class="mside-title" href="index.html">User manual <span>{version}</span></a><button class="mside-close" type="button" aria-label="Close contents"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4 4 14" stroke="currentColor" stroke-width="1.8"/></svg></button></div>
      {SEARCH}
      {sidebar(u)}
    </div>
  </aside>
  <div class="mmain">
    <article class="mc" id="mc">
{main_html}
    </article>
    {pn}
  </div>
</main>
<button class="mtoggle" type="button" aria-controls="mside" aria-expanded="false"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h8" stroke="currentColor" stroke-width="1.7"/></svg>Contents</button>
<div class="mscrim" hidden></div>

{footer}
<script src="../assets/zoom.js"></script>
<script src="../assets/site.js"></script>
<script src="manual.js"></script>
</body>
</html>
'''

# ------------------------------------------------------------------ render the units
def inner(el):
    return ''.join(str(c) for c in el.contents)

def chapter_html(u):
    el = u['el']
    # the eyebrow's Contents / Index links were rewritten already; the minitoc becomes "In this chapter"
    return f'<section class="chap{" tut" if "tut" in (el.get("class") or []) else ""}" id="{u["key"]}">{inner(el)}</section>'

def part_html(u):
    el = u['el']
    cls = ' refdiv' if u['key'] == 'refdiv' else ''
    return f'<div class="partpage{cls}" id="{u["key"]}">{inner(el)}</div>'

for u in units:
    if u['kind'] == 'chapter':
        body = chapter_html(u)
        title = f'{u["num"]} {u["title"]}, BetterSPICE manual'
        desc = f'BetterSPICE user manual, chapter {u["num"]}: {u["title"]}.'
    elif u['kind'] == 'part':
        body = part_html(u)
        title = (f'Part {u["roman"]}: {u["title"]}' if u['roman'] else 'Reference') + ', BetterSPICE manual'
        desc = f'BetterSPICE user manual: {u["title"]}.'
    elif u['kind'] == 'front':
        body = f'<section class="front" id="{u["key"]}">{inner(u["el"])}</section>'
        title = f'{u["title"]}, BetterSPICE manual'
        desc = f'BetterSPICE user manual: {u["title"]}.'
    else:
        body = f'<section class="chap idxpage" id="index">{inner(u["el"])}</section>'
        title = 'Index, BetterSPICE manual'
        desc = 'BetterSPICE user manual: the index, A to Z.'
    u['out'] = page(u, body, title, desc)

# ------------------------------------------------------------------ the contents page
start = next(u for u in units if u['key'] == 'start')
doors = start['el'].find(class_='doors')
KINDNAME = {'tutorial': 'Tutorial', 'howto': 'How-to', 'explanation': 'Explanation', 'reference': 'Reference', 'lookup': 'Look-up'}
parts_html = []
ref_open = False
for p in partpages:
    if p['key'] == 'refdiv':
        parts_html.append('<div class="ct-refdiv"><a href="reference.html"><span class="ct-k">Reference</span>Every window, part, field, file and command</a></div>')
        continue
    rows = ''.join(f'<li><a href="{c["file"]}"><span class="tn">{c["num"]}</span><span class="ct-t">{esc(c["title"])}</span>{f"<span class=\"kind\">{esc(c['ckind'])}</span>" if c["ckind"] else ""}</a></li>' for c in p['chapters'])
    blurb = p['el'].find('p')
    parts_html.append(f'<section class="ct-part" aria-labelledby="ct-{p["key"]}"><h2 id="ct-{p["key"]}"><a href="{p["file"]}"><span class="ct-roman">{p["roman"]}</span>{esc(p["title"])}</a></h2>'
                      f'<p class="ct-blurb">{inner(blurb) if blurb else ""}</p><ol class="ct-list">{rows}</ol></section>')
contents_main = f'''<section class="contents" id="toc">
<p class="eyebrow">BetterSPICE {version} <b>·</b> User manual</p>
<h1 class="mh1">User manual</h1>
<p class="lead">Everything the app does, how to learn it and how to get a job done: {len(chapters)} chapters in eight parts, a task index, a glossary and an index. Press <kbd>/</kbd> to search it.</p>
<div class="ct-cta">
  <a class="btn pri" href="{PDF_HREF}" target="_blank" rel="noopener" download><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1.5v7M3.5 5.5 7 9l3.5-3.5M1.5 12.5h11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"/></svg>Download the PDF <small>{PDF_PAGES} pages, {PDF_MB} MB</small></a>
  <a class="btn" href="start.html">Start here</a>
  <a class="btn" href="quick.html">Quick start</a>
</div>
<h2 class="mh2" id="howdoi">How do I…</h2>
{str(doors)}
<p class="ct-more">More jobs, in your own words: the <a class="xref" href="s09.html">task index</a>. Words with a set meaning: the <a class="xref" href="s18.html">glossary</a>. Everything else: the <a class="xref" href="a-z.html">index</a>.</p>
<h2 class="mh2" id="chapters">Contents</h2>
<div class="ct-parts">{''.join(parts_html)}</div>
<div class="ct-foot"><a href="a-z.html">Index A–Z</a><a href="{PDF_HREF}" target="_blank" rel="noopener">The whole manual as a PDF ({PDF_PAGES} pages, {PDF_MB} MB)</a></div>
</section>'''
# the doors were cleaned with start.html as "here": their links point at other pages already, fix same-page ones
contents_main = contents_main.replace('href="#', 'href="start.html#')
contents_out = page(contents_unit, contents_main, 'User manual, BetterSPICE', f'The BetterSPICE {version} user manual online: tutorials, how-to pages, troubleshooting, and the reference for every window, part and command. Also as a PDF.')

# ------------------------------------------------------------------ search index
STOP = set('the and for with that this from you your are not but can its has have was were will when what which while into then than them they there their also only each one two any all more most other some such just like very over under here been being does done how why who out off per via use used uses using about after before both same see shows show set sets get gets'.split())
entries = []
def words_of(t):
    seen, out = set(), []
    for w in re.findall(r'[a-z0-9][a-z0-9_\-\.]*[a-z0-9]|[a-z0-9]', t.lower()):
        if len(w) < 3 or w in STOP or w in seen or re.fullmatch(r'[\d.\-_]+', w): continue
        seen.add(w); out.append(w)
    return ' '.join(out[:160])
def snippet(t, n=170):
    t = re.sub(r'\s+', ' ', t).strip()
    t = re.sub(r'\s+([.,:;)])', r'\1', t).replace('( ', '(')
    return t if len(t) <= n else t[:n].rsplit(' ', 1)[0] + '…'

for u in units:
    if u['kind'] == 'index':
        continue
    raw = u['out'][u['out'].index('<article'):u['out'].index('</article>')]
    chunks = re.split(r'(?=<h3 id=")', raw)
    ctitle = (u['num'] + ' ' if u['kind'] == 'chapter' else '') + u['title']
    head_t = BeautifulSoup(chunks[0], 'html.parser')
    for n in head_t.select('nav.minitoc, .opener .eyebrow, .opener .num, .opener h2, figcaption .fn, caption'): n.decompose()
    entries.append(dict(t=u['title'], c=(f'Chapter {u["num"]}' if u['kind'] == 'chapter' else ('Part ' + u['roman'] if u['kind'] == 'part' and u['roman'] else '')),
                        u=u['file'], s=snippet(text(head_t)), k=words_of(text(head_t)), w=3))
    for ch in chunks[1:]:
        m = re.match(r'<h3 id="([^"]+)"', ch)
        sid = m.group(1)
        b = BeautifulSoup(ch, 'html.parser')
        h3 = b.find('h3')
        for n in b.select('figcaption .fn, caption, .hn'): n.decompose()
        htxt = text(h3); h3.decompose()
        body = text(b)
        entries.append(dict(t=htxt, c=ctitle, n=id_label[sid], u=f'{u["file"]}#{sid}', s=snippet(body), k=words_of(body), w=2))
# glossary terms
gl = next(u for u in units if u['key'] == 's18')
for dt in gl['el'].select('dl.gloss dt'):
    sp = dt.find('span', id=True)
    dd = dt.find_next_sibling('dd')
    entries.append(dict(t=text(dt), c='Glossary', u=f's18.html#{sp["id"]}' if sp else 's18.html', s=snippet(text(dd)), k='', w=2))
# index terms: the first place each is explained
idxu = next(u for u in units if u['kind'] == 'index')
have = {e['t'].lower() for e in entries}
last_main = ''
for e in idxu['el'].select('.idx .e'):
    a = e.find('a', href=True)
    if not a: continue
    head = []
    for n in e.contents:
        if isinstance(n, Tag) and ((n.name == 'a' and 'code' not in (n.get('class') or [])) or set(n.get('class') or []) & {'pgs', 'seex'}): break
        head.append(n.get_text() if isinstance(n, Tag) else str(n))
    c = ''.join(head)
    term = re.sub(r'[\s,.]+$', '', re.sub(r'\s+', ' ', c).strip())
    if 'sub' in (e.get('class') or []):
        term = f'{last_main}, {term}'
    else:
        last_main = term
    if not term or term.lower() in have: continue
    have.add(term.lower())
    h = a['href']
    entries.append(dict(t=term, c='Index', n=a.get_text(), u=h if not h.startswith('#') else 'a-z.html' + h, s='', k='', w=1))
for e in entries:
    for k in [k for k, v in e.items() if v == '']: del e[k]

# ------------------------------------------------------------------ write
OUT.mkdir(parents=True, exist_ok=True)
(OUT / 'img').mkdir(exist_ok=True)
for u in units:
    (OUT / u['file']).write_text(u['out'], encoding='utf-8')
(OUT / 'index.html').write_text(contents_out, encoding='utf-8')
payload = json.dumps({'v': version, 'e': entries}, ensure_ascii=False, separators=(',', ':'))
(OUT / 'search-index.js').write_text('window.BSManualIndex=' + payload + ';\n', encoding='utf-8')
shutil.copy(HERE / 'manual.css', OUT / 'manual.css')
shutil.copy(HERE / 'manual.js', OUT / 'manual.js')
print(f'{len(units) + 1} pages, {len(entries)} search entries, search index {len(payload) / 1024:.0f} KiB')

# images: webp, sizes into the pages
if DO_IMAGES or not all((OUT / 'img' / f'{s}.webp').exists() for s in img_jobs):
    from PIL import Image
    n = 0
    for stem, src_p in img_jobs.items():
        out = OUT / 'img' / f'{stem}.webp'
        if out.exists() and out.stat().st_mtime > src_p.stat().st_mtime: continue
        im = Image.open(src_p).convert('RGB')
        im.save(out, 'WEBP', quality=82, method=6)
        n += 1
    print(f'{n} images converted ({len(img_jobs)} used)')
# drop images no page uses
for f in (OUT / 'img').iterdir():
    if f.stem not in img_jobs: f.unlink(); print('dropped', f.name)
# width and height on every img (no layout shift)
from PIL import Image
dims = {s: Image.open(OUT / 'img' / f'{s}.webp').size for s in img_jobs}
for f in list(OUT.glob('*.html')):
    s = f.read_text(encoding='utf-8')
    s = re.sub(r'<img ([^>]*?)data-stem="([^"]+)"([^>]*)>', lambda m: f'<img {m.group(1)}width="{dims[m.group(2)][0]}" height="{dims[m.group(2)][1]}"{m.group(3)}>', s)
    s = s.replace(' data-zoom=""', ' data-zoom')
    f.write_text(s, encoding='utf-8')
tot = sum(p.stat().st_size for p in OUT.rglob('*') if p.is_file())
big = max((p for p in OUT.rglob('*') if p.is_file()), key=lambda p: p.stat().st_size)
print(f'total {tot / 1e6:.1f} MB, largest file {big.name} {big.stat().st_size / 1e6:.2f} MB')
