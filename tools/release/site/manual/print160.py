"""Step 1: the manual's print pictures to 160 ppi and the print layout to a PDF with Chrome (WORK/print/BetterSPICE-User-Manual.pdf)."""
import os, sys
SITE_ROOT = os.environ.get('SITE_ROOT') or sys.exit('SITE_ROOT is not set: name the staging copy of the site')
WORK = os.environ.get('MANUAL_WORK') or sys.exit('MANUAL_WORK is not set')
if SITE_ROOT.replace(chr(92), '/').rstrip('/').endswith('/website-v4'): sys.exit('SITE_ROOT must be a staging copy, not the site source')
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..')).replace(os.sep, '/')
SITE_ROOT = SITE_ROOT.replace(chr(92), '/').rstrip('/'); WORK = WORK.replace(chr(92), '/').rstrip('/')
import glob, os, re, time
from PIL import Image
from playwright.sync_api import sync_playwright
D = WORK + '/print'
n = 0
for f in glob.glob(D + '/img/print/*.jpg'):
    m = re.search(r'__(\d+)\.jpg$', f)
    im = Image.open(f); im.load()
    tgt = round(int(m.group(1)) * 160 / 220) if m else round(im.width * 0.727)
    if im.width > tgt:
        im = im.resize((tgt, round(im.height * tgt / im.width)), Image.LANCZOS)
    if im.mode not in ('RGB', 'L'): im = im.convert('RGB')
    im.save(f, 'JPEG', quality=80, optimize=True, progressive=False); n += 1
print('images', n, round(sum(os.path.getsize(x) for x in glob.glob(D + '/img/print/*.jpg')) / 1e6, 2), 'MB', flush=True)
t = time.time()
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    pg = b.new_page()
    pg.goto('file:///' + D + '/manual.html', wait_until='load', timeout=180000)
    pg.evaluate('document.fonts.ready')
    pg.pdf(path=D + '/BetterSPICE-User-Manual.pdf', print_background=True, prefer_css_page_size=True, display_header_footer=False, outline=True, tagged=True)
    b.close()
print('pdf', round(os.path.getsize(D + '/BetterSPICE-User-Manual.pdf') / 1e6, 2), 'MB', round(time.time() - t), 's', flush=True)
