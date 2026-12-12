"""Step 4: the chapter heading of every manual page is an h1 (python h1post.py <manual folder>)."""
import glob, re, sys
d = sys.argv[1]; n = 0
for f in glob.glob(d + '/*.html'):
    s = open(f, encoding='utf-8').read()
    if 'class="opener"' not in s: continue
    o = s
    s = re.sub(r'(<header class="opener">.*?)<h2>(.*?)</h2>', r'\1<h1 class="ch">\2</h1>', s, count=1, flags=re.S)
    if s != o:
        open(f, 'w', encoding='utf-8').write(s); n += 1
print(d, 'h1 set on', n)
