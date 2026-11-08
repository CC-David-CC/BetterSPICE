#!/usr/bin/env python3
# Writes examples/_src/_vendor.json: for each MPN given, the catalog entry (model name, lib file, source, id, pins) of the first
# model that works or converts, so the vendor-chip examples place the same model the library lists.
# Usage: python -I tools/validate-examples/vendor-pick.py MPN [MPN ...]   (merges into the existing file)
import json, glob, sys, os
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
out_path = os.path.join(root, 'examples', '_src', '_vendor.json')
cat = {}
for f in glob.glob(os.path.join(root, 'ui', 'public', 'catalog', 'models-*.json')):
    for m in json.load(open(f, encoding='utf8')):
        if m.get('type') == 'subckt' and not m.get('encrypted') and m.get('st') in ('w', 'c'):
            cat.setdefault(m['mpn'].upper(), []).append(m)
res = json.load(open(out_path, encoding='utf8')) if os.path.exists(out_path) else {}
for name in sys.argv[1:]:
    ms = cat.get(name.upper())
    if not ms:
        print('NONE', name); continue
    ms.sort(key=lambda m: (m['source'] != 'raw', m['st'] != 'w'))
    m = ms[0]
    res[name] = {'model': m['mpn'], 'lib': m['file'], 'libSource': m['source'], 'modelId': m['id'], 'pins': m['pins'], 'st': m['st']}
    print('ok', name, m['file'], m['st'])
json.dump(res, open(out_path, 'w', encoding='utf8'), indent=1, sort_keys=True)
