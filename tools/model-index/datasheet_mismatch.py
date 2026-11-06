"""Check tools/model-index/datasheet-mismatch.json and mirror it to ui/src/panels/library/datasheet-mismatch.json.

A record is valid only when the datasheet is from the same vendor as the model, and every figure is outside the
datasheet by the documented threshold (a limit: more than 10 % of the limit beyond it; typical only: 2x or 0.5x).
Usage: python tools/model-index/datasheet_mismatch.py [--check]
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'datasheet-mismatch.json')
DST = os.path.normpath(os.path.join(HERE, '..', '..', 'ui', 'src', 'panels', 'library', 'datasheet-mismatch.json'))

def problems(d):
    out = []
    for r in d['records']:
        who = r['mpn']
        if r['modelVendor'].split()[0].lower() != r['datasheet']['vendor'].split()[0].lower():
            out.append(f'{who}: model vendor {r["modelVendor"]} is not the datasheet vendor {r["datasheet"]["vendor"]}')
        if not r.get('ids') and not r.get('file'): out.append(f'{who}: no id and no file')
        for f in r['figures']:
            if f['basis'] == 'max':
                lim = f['sheetMax']; ok = f['model'] > lim * 1.10
            else:
                typ = f['sheetTyp']; ok = f['model'] >= 2 * typ or f['model'] <= 0.5 * typ
            if not ok: out.append(f'{who}: {f["name"]} is inside the threshold')
            lim = f['sheetMax'] if f['basis'] == 'max' else f['sheetTyp']
            if abs(f['ratio'] - f['model'] / lim) > 0.01 * max(1, f['ratio']): out.append(f'{who}: ratio does not match')
    return out

if __name__ == '__main__':
    d = json.load(open(SRC, encoding='utf-8'))
    p = problems(d)
    if p: print('\n'.join(p)); sys.exit(1)
    text = json.dumps(d, indent=1) + '\n'
    if '--check' in sys.argv:
        if not os.path.exists(DST) or open(DST, encoding='utf-8').read() != text: print('mirror is stale'); sys.exit(1)
    else:
        open(DST, 'w', encoding='utf-8', newline='\n').write(text)
    print(f'{len(d["records"])} records ok')
