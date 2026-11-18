import sys,json,importlib,os
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
import core
NG=json.load(open(os.path.join(HERE,'ngst.json')))
for m in sys.argv[1:]: importlib.import_module(m)
rows=[]
ONLY=os.environ.get('CASE')
for c in core.CASES:
    if ONLY and not __import__('re').search(ONLY,c['name']): continue
    n=c['name']
    # CLI (Simulate path, native engine)
    rc,msg=core.run_cli(n)
    sim=None; simres=[]
    if rc==0 and os.path.exists(f'cli/{n}.csv'):
        sim=core.load_csv(f'cli/{n}.csv')
    liv=None
    if os.path.exists(f'live/{n}.json'):
        L=json.load(open(f'live/{n}.json'))
        if 'series' in L:
            liv={'t':L['t']}; liv.update(L['series'])
    out={'name':n,'note':c['note'],'ng':NG.get(n,['?'])[0],'ngwhy':NG.get(n,['?',None])[1]}
    for tag,s in (('sim',sim),('live',liv)):
        res=[]
        for lab,fn in c['checks']:
            if s is None: res.append((lab,None,'no data: '+(msg if tag=='sim' else 'live missing')))
            else:
                try: ok,t=fn(s); res.append((lab,ok,t))
                except Exception as e: res.append((lab,False,'err '+str(e)[:80]))
        out[tag]=res
    rows.append(out)
json.dump(rows,open('results.json','w'),default=str)
for o in rows:
    def st(r): return 'n/a' if any(x[1] is None for x in r) else ('PASS' if all(x[1] for x in r) else 'FAIL')
    print(f"{o['name']:18s} sim={st(o['sim']):5s} live={st(o['live']):5s}", '' if st(o['sim'])=='PASS' and st(o['live'])=='PASS' else ' | '.join(f"{l}: {t}" for l,ok,t in o['sim']+o['live'] if not ok)[:300])
