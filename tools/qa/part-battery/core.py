import json,math,os,csv,subprocess,sys
CASES=[]
def case(name,parts,T,maxstep,checks,watch=None,params=None,note=''):
    """parts: (id,type,[nets],params[,extra]) ; nets named strings, '0' = ground."""
    nets={}
    def pt(n):
        n=str(n)
        if n not in nets: nets[n]=[4*len(nets),0]
        return nets[n]
    out=[]
    for p in parts:
        pid,typ,nn,par=p[:4]
        d={"id":pid,"type":typ,"pins":[pt(n) for n in nn],"p":par}
        if len(p)>4: d.update(p[4])
        out.append(d)
    out.append({"id":"GND1","type":"gnd","pins":[pt("0")]})
    watch=watch or [n for n in nets if n!='0']
    labels=[{"name":n.upper(),"at":nets[n]} for n in nets if n!='0']
    probes=[{"label":n.upper(),"kind":"v","at":nets[n]} for n in watch if n!='0']
    c={"bsc":1,"name":name,"parts":out,"wires":[],"labels":labels,"probes":probes,"sim":{"dt":maxstep,"speed":1,"vRange":5,"simulate":{"stop":T,"maxStep":maxstep}}}
    CASES.append(dict(name=name,doc=c,T=T,maxstep=maxstep,checks=checks,watch=[n.upper() for n in watch if n!='0'],note=note))
def write():
    man=[]
    for c in CASES:
        json.dump(c['doc'],open(f"cases/{c['name']}.bsc",'w'))
        man.append(dict(name=c['name'],T=c['T'],watch=c['watch']))
    json.dump(man,open('manifest.json','w'))
# series helpers: s = {'t':[..],'NET':[..]}
def interp(s,net,t):
    ts=s['t'];v=s[net]
    lo,hi=0,len(ts)-1
    if t<=ts[0]: return v[0]
    if t>=ts[-1]: return v[-1]
    while hi-lo>1:
        m=(lo+hi)//2
        if ts[m]<=t: lo=m
        else: hi=m
    w=(t-ts[lo])/((ts[hi]-ts[lo]) or 1)
    return v[lo]+(v[hi]-v[lo])*w
def window(s,net,t0,t1):
    return [v for t,v in zip(s['t'],s[net]) if t0<=t<=t1]
def crossings(s,net,lvl,rising=True):
    ts=s['t'];v=s[net];o=[]
    for i in range(1,len(ts)):
        a,b=v[i-1],v[i]
        if rising and a<lvl<=b or (not rising) and a>=lvl>b:
            o.append(ts[i-1]+(lvl-a)/(b-a)*(ts[i]-ts[i-1]))
    return o
def freq(s,net,lvl,t0=0):
    c=[t for t in crossings(s,net,lvl) if t>=t0]
    return (len(c)-1)/(c[-1]-c[0]) if len(c)>2 else None
def bspice_exe():
    """The bspice command line to test: BSPICE_EXE, else the one built in target/release, else the installed test copy."""
    for c in (os.environ.get('BSPICE_EXE'), os.path.join(os.path.dirname(__file__),'..','..','..','target','release','bspice.exe'), 'D:/BetterSPICETest/bspice.exe'):
        if c and os.path.exists(c): return c
    raise SystemExit('no bspice.exe found: set BSPICE_EXE')
def run_cli(name,B=None):
    B=B or bspice_exe()
    env=dict(os.environ,BSPICE_PORT='1')
    r=subprocess.run([B,'tran',f'cases/{name}.bsc','--out',f'cli/{name}.csv'],capture_output=True,env=env,stdin=subprocess.DEVNULL,timeout=120)
    return r.returncode,r.stdout.decode('utf8','replace')[:300]+r.stderr.decode('utf8','replace')[:400]
def load_csv(f):
    r=list(csv.reader(open(f)));h=r[0];cols={x:[] for x in h}
    for row in r[1:]:
        for x,v in zip(h,row): cols[x].append(float(v))
    s={'t':cols['time']}
    for x in h:
        if x.startswith('V(') : s[x[2:-1]]=cols[x]
    return s

def duty(s,net,lvl,t0,t1=None):
    ts=s['t'];v=s[net];t1=t1 or ts[-1];hi=0.0;tot=0.0
    for i in range(1,len(ts)):
        a,b=max(ts[i-1],t0),min(ts[i],t1)
        if b<=a: continue
        tot+=b-a; hi+= (b-a) if v[i]>lvl else 0
    return hi/tot if tot else 0
