import re, pymupdf
import os
S=os.environ['SITE_ROOT'].replace(chr(92), '/').rstrip('/') + '/'
s=open(S+'features.html',encoding='utf-8').read()
d=pymupdf.open(S+'docs/BetterSPICE-User-Manual.pdf')
ok=bad=0
for li in re.finditer(r'<li id="(f-[a-z]+-\d+)".*?</li>',s,re.S):
    b=li.group(0); m=re.search(r'manual/(s\d+)\.html(?:#(s\d+-\d+))?',b); p=re.search(r'#page=(\d+)',b)
    if not(m and p): continue
    num=(m.group(2) or m.group(1))[1:].replace('-','.').lstrip('0'); pg=int(p.group(1))
    txt=' '.join(d[pg-1].get_text().split())
    if num in txt: ok+=1
    else: bad+=1; print('check',li.group(1),num,'page',pg)
print('rows ok',ok,'not found',bad)
