#!/usr/bin/env python3
"""CK helper: after build-subset.mjs (then `git checkout examples/index.json ui/public/examples/index.json`), copy the
name and description of the given slugs from their .bsc into both index.json files in place (order unchanged).
Usage: index-sync.py slug [slug...]"""
import json, sys, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
for ip in ('examples/index.json', 'ui/public/examples/index.json'):
    p = os.path.join(ROOT, ip)
    raw = open(p, encoding='utf8', newline='').read()
    idx = json.loads(raw)
    for e in idx:
        if e['slug'] in sys.argv[1:]:
            d = json.load(open(os.path.join(ROOT, 'examples', e['file']), encoding='utf8'))
            e['name'] = d['name']; e['description'] = d['description']
    out = json.dumps(idx, indent=2, ensure_ascii=False) + ('\n' if raw.endswith('\n') else '')
    open(p, 'w', encoding='utf8', newline='').write(out)
