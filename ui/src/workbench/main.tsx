import {render} from 'preact';
import {signal} from '@preact/signals';
import {useEffect, useState} from 'preact/hooks';
import '../styles/tokens.css';
import {App} from '../shell/App';
import {PanelBoundary} from '../shell/ErrorBoundary';
import * as C from '../state/circuit';
import {running, disposeLiveWindow, time} from '../state/sim';
import {startOverstress} from '../state/overstress';
import {runCall, disposeAnalysisWindow} from '../panels/analysis/pool';
import {csvText} from '../panels/analysis/csvWrite';
import {assignmentDescription, binding, exportText, open, save, workspace} from './document';
import {currentImportReport, showImportReport} from '../panels/import/importer';
import './style.css';
import {pickTheme} from '../state/ui';
const dark = matchMedia('(prefers-color-scheme: dark)');
const syncTheme = () => pickTheme(dark.matches ? 'dark' : 'light');
syncTheme(); dark.addEventListener('change',syncTheme);

type Sweep = {f:number[]; series:{name:string; mag_db:number[]; phase_deg:number[]}[]};
type Reading = {frequency:number[]; gain:number[]; phase:number[]; cutoff:number|null; source:object};
const reading = signal<Reading|null>(null), busy = signal(false), message = signal(''), bench = signal(true);
function setCapacitance(n:number) {
  if (!Number.isFinite(n) || n <= 0 || !C.root.peek().parts.some(p=>p.id==='C1' && p.type==='cap')) throw Error('Enter a positive C1 capacitance.');
  if (!C.applyOps({op:'set', id:'C1', key:'c', value:n * 1e-9}, 'user', {at:[]})) throw Error('The editor rejected this change.');
  return inspect();
}
function inspect() {
  const r = reading.peek();
  return {path:binding()?.path ?? null, running:running.peek(), simulationSeconds:time.peek(), cutoffHz:r?.cutoff ?? null,
    passed:r?.cutoff != null && Math.abs(r.cutoff-800)<=8, points:r?.frequency.length ?? 0};
}
async function run() {
  if (busy.peek()) throw Error('A sweep is already running.');
  busy.value = true;
  try {
    const source = C.root.peek();
    reading.value = null;
    const result = await runCall<Sweep>('ac',[C.serialize(source,true),'V1',10,100000,80]);
    if (source !== C.root.peek()) throw Error('The schematic changed. Run the sweep again.');
    const out = result.series.find(s=>s.name.toUpperCase()==='V(OUT)');
    if (!out) throw Error('The filter exercise needs V1 and a net labeled OUT. Use the editor for other analyses.');
    const {f} = result, gain = out.mag_db, target = gain[0] - 10*Math.log10(2);
    const i = gain.findIndex((value,i)=>i>0 && gain[i-1]>target && value<=target);
    const cutoff = i<1 ? null : f[i-1] * (f[i]/f[i-1]) ** ((target-gain[i-1])/(gain[i]-gain[i-1]));
    reading.value = {frequency:f, gain, phase:out.phase_deg, cutoff, source};
    return inspect();
  } finally { busy.value = false; }
}
function exportCsv(destination?:string) {
  const r = reading.peek();
  if (!r || r.source !== C.root.peek()) throw Error('Run a sweep of this circuit first.');
  return exportText('filter-sweep.csv',csvText(r.frequency,'Frequency (Hz)',[
    {name:'V(OUT) gain (dB)',values:r.gain},{name:'V(OUT) phase (deg)',values:r.phase}]),destination);
}
function act(fn:()=>unknown) {
  message.value = '';
  void Promise.resolve().then(fn).catch(e=>{message.value=String(e?.message ?? e);});
}
function Plot({r}:{r:Reading}) {
  const [point,select] = useState<number|null>(null);
  const lo=Math.floor(Math.min(...r.gain)/10)*10, hi=Math.max(0,Math.ceil(Math.max(...r.gain)/10)*10);
  const y=(v:number)=>10+70*(hi-v)/Math.max(1,hi-lo);
  const xy=r.gain.map((g,i)=>[42+260*i/(r.gain.length-1),y(g)].join(',')).join(' ');
  return <figure><svg viewBox="0 0 320 103" role="img" aria-label="V(OUT) gain in decibels versus frequency in hertz" onPointerDown={e=>{
    const svg=e.currentTarget, pt=svg.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY;
    const x=pt.matrixTransform(svg.getScreenCTM()!.inverse()).x;
    select(Math.max(0,Math.min(r.gain.length-1,Math.round((x-42)/260*(r.gain.length-1)))));
  }}>
    <path d="M42 10V80H302" fill="none" stroke="currentColor"/>
    <polyline points={xy} fill="none" stroke="var(--plot-line)" stroke-width="2"/>
    <text x="1" y="16">{hi} dB</text><text x="1" y="79">{lo}</text>
    <text x="40" y="99">10 Hz</text><text x="155" y="99">1 kHz</text><text x="265" y="99">100 kHz</text>
    {point!==null && <circle cx={42+260*point/(r.gain.length-1)} cy={y(r.gain[point])} r="3" fill="currentColor"/>}
  </svg><figcaption>{point===null?'Tap the sweep to read a sample.':r.frequency[point].toFixed(1)+' Hz · '+r.gain[point].toFixed(2)+' dB'}</figcaption></figure>;
}
function Workbench() {
  const cap=C.root.value.parts.find(p=>p.id==='C1'&&p.type==='cap');
  const n=cap?Number((Number(cap.p?.c)*1e9).toPrecision(12)):NaN;
  const [field,edit]=useState('');
  useEffect(()=>edit(Number.isFinite(n)?String(+n.toPrecision(9)):''),[n,C.activeDoc.value]);
  const r=reading.value;
  return <><nav aria-label="Workspace files">
    <button onClick={()=>act(()=>open())}>Open</button><button onClick={()=>act(()=>save())}>Save</button>
    <button onClick={()=>act(()=>save(true))}>Save As</button><button aria-pressed={bench.value} onClick={()=>bench.value=!bench.value}>{bench.value?'Full editor':'Filter exercise'}</button>
    {currentImportReport() && <button onClick={showImportReport}>Import report</button>}
  </nav>{bench.value && <section class="exercise"><p>Put the filter cutoff within 1% of 800 Hz (792–808 Hz).</p>
    <div class="bench-controls"><label>C1 (nF) <input type="number" inputMode="decimal" value={field} disabled={!cap} onInput={e=>edit(e.currentTarget.value)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}} onBlur={e=>{const value=Number(e.currentTarget.value); if(value!==n) act(()=>setCapacitance(value));}} /></label>
    <button disabled={busy.value} onClick={()=>act(async()=>{await run();})}>{busy.value?'Running…':'Run sweep'}</button>
    <button disabled={!r} onClick={()=>act(exportCsv)}>Export CSV</button></div>
    {r && <><output>{r.cutoff===null?'No half-power crossing':r.cutoff.toFixed(1)+' Hz · '+(inspect().passed?'Pass':'Outside target')}</output><Plot r={r}/></>}
  </section>}{message.value && <p role="alert">{message.value}</p>}</>;
}
function dirty() { return C.dirty.peek() || C.docs.peek().some(tab=>tab.dirty); }
C.root.subscribe(root=>{if(reading.peek()?.source!==root) reading.value=null;});
document.addEventListener('keydown',e=>{
  if ((e.ctrlKey||e.metaKey) && ['s','o'].includes(e.key.toLowerCase())) {
    e.preventDefault();e.stopImmediatePropagation();
    act(()=>e.key.toLowerCase()==='o'?open():save(e.shiftKey));
  }
},true);
C.onChange(change => {
  if (change.kind === 'load') bench.value = change.root.description === assignmentDescription;
});
startOverstress();
async function start() {
  await open(true);
  render(<PanelBoundary name="window" label="Schematic editor"><App/></PanelBoundary>, document.getElementById('app')!);
  render(<Workbench/>,document.getElementById('workbench')!);
  workspace.ready({inspect,run,save,exportCsv,setCapacitance,dirty,dispose:()=>{disposeAnalysisWindow();disposeLiveWindow();}});
}
start().catch(e=>{workspace.message('Could not open this schematic: '+String(e.message ?? e));});
