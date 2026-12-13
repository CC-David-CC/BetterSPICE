#!/usr/bin/env python3
"""No mockup marks on the published website: the blue outlines, notes layer and frozen-screen attributes of the mockup
board (~/.claude/tools/ui-notes) and the marker classes staging copies use to show what is new.
    python -I tools/release/site/mockup_marks.py <site dir>     exit 1 and a list when a page has one
    python -I tools/release/site/mockup_marks.py --selftest
website-deploy/deploy.sh runs it in check and live mode (owner 13 Dec 2026: "make sure there's none of the blue text")."""
import os, re, sys, tempfile

# what the board and staging mockups leave in a page
MARKS = [
    ('mockup outline colour', re.compile(r'#(?:4da3ff|4ea1ff|2f7de1)\b', re.I)),
    ('frozen-screen attribute', re.compile(r'\bdata-snap-[a-z-]+')),
    ('notes layer', re.compile(r'\bdata-uin\b|ui-notes|/overlay\.js\b')),
    ('mockup class', re.compile(r'class="[^"]*\b(?:lp-new|mockup[\w-]*|[\w-]+-mockup|mk-new|new-mark)\b[^"]*"')),
]
EXT = ('.html', '.htm', '.css', '.js')


def scan(root):
    hits = []
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if not x.startswith('.') and x != 'node_modules']
        for f in files:
            if not f.endswith(EXT):
                continue
            p = os.path.join(d, f)
            try:
                text = open(p, encoding='utf-8', errors='replace').read()
            except OSError:
                continue
            for what, rx in MARKS:
                m = rx.search(text)
                if m:
                    line = text.count('\n', 0, m.start()) + 1
                    hits.append(f'{os.path.relpath(p, root)}:{line}: {what}: {m.group(0)[:80]}')
    return hits


def selftest():
    cases = {
        'ok.html': ('<p class="lede">Download a language pack.</p><table class="mock-flag"></table>', False),
        'outline.css': ('.x{outline:2px solid #4da3ff}', True),
        'snap.html': ('<div data-snap-focus="">', True),
        'notes.html': ('<script src="/overlay.js"></script>', True),
        'cls.html': ('<a class="lp-new" href="languages.html">Language packs</a>', True),
        'mockup.html': ('<div class="ct mockup-new">', True),
    }
    bad = 0
    for name, (text, flagged) in cases.items():
        d = tempfile.mkdtemp(prefix='bs-mockmarks-')
        open(os.path.join(d, name), 'w', encoding='utf-8').write(text)
        got = bool(scan(d))
        print(('ok  ' if got == flagged else 'FAIL') + f' {name}: {"flagged" if got else "clean"}')
        bad += got != flagged
    print(f'{len(cases) - bad}/{len(cases)} passed')
    return 1 if bad else 0


if __name__ == '__main__':
    if sys.argv[1:] == ['--selftest']:
        sys.exit(selftest())
    if len(sys.argv) != 2 or not os.path.isdir(sys.argv[1]):
        sys.exit('usage: mockup_marks.py <site dir> | --selftest')
    found = scan(sys.argv[1])
    if found:
        print(f'mockup marks on {len(found)} page(s), nothing goes live with them:')
        print('\n'.join(found[:40]))
        sys.exit(1)
    print('mockup marks: none')
