"""Set every "PDF, page N" / #page=N on the site's pages from the final web PDF's bookmarks, using the manual link in the
same feature row (manual/sNN.html#sNN-k) to know which section the row means. Run any number of times."""
import glob, html as H, os, re, sys
import pymupdf

SITE = os.environ['SITE_ROOT'].replace(chr(92), '/').rstrip('/')
PDF = os.environ['MANUAL_WORK'].replace(chr(92), '/').rstrip('/') + '/BetterSPICE-User-Manual-web.pdf'
WRITE = '--write' in sys.argv
norm = lambda t: re.sub(r'[^a-z0-9]+', ' ', H.unescape(re.sub(r'<[^>]+>', '', t)).lower()).strip()
toc = [(lvl, norm(re.sub(r'^[0-9.]+', '', t)), p) for lvl, t, p in pymupdf.open(PDF).get_toc()]


def chapter_title(f):
    s = open(f'{SITE}/manual/{f}', encoding='utf-8').read()
    m = re.search(r'<h1[^>]*>(.*?)</h1>', s, re.S)
    return norm(m.group(1)), s


def page_for(f, anchor):
    ct, s = chapter_title(f)
    st = None
    if anchor:
        m = re.search(r'<h[34][^>]*\bid="' + re.escape(anchor) + r'"[^>]*>(.*?)</h[34]>', s, re.S)
        if m:
            st = norm(re.sub(r'<span class="hn">.*?</span>', '', m.group(1)))
    start = next((i for i, (_, t, _) in enumerate(toc) if t == ct), None)
    if start is None:
        return None
    if not st:
        return toc[start][2]
    for _, t, p in toc[start + 1:start + 80]:
        if t == st:
            return p
    return toc[start][2]


changes = 0
for page in glob.glob(SITE + '/*.html'):
    s = open(page, encoding='utf-8', newline='').read()
    o = s

    def row(m):
        global changes
        blk = m.group(0)
        lm = re.search(r'manual/(s\d+\.html)(?:#([a-z0-9-]+))?', blk)
        if not lm or '#page=' not in blk:
            return blk
        p = page_for(lm.group(1), lm.group(2))
        if not p:
            print('no page for', lm.group(0))
            return blk
        nb = re.sub(r'#page=\d+', '#page=%d' % p, blk)
        nb = re.sub(r'PDF, page \d+', 'PDF, page %d' % p, nb)
        if nb != blk:
            changes += 1
        return nb
    s = re.sub(r'<li id="f-[a-z]+-\d+".*?</li>', row, s, flags=re.S)
    if s != o and WRITE:
        open(page, 'w', encoding='utf-8', newline='').write(s)
    if s != o:
        print('changed', os.path.basename(page))
print('rows changed', changes)
