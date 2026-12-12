// Simulation setup dialog: tabs per analysis, each field with a one-line plain-English explanation.
import { useEffect, useState } from 'preact/hooks';
import { root, applyOps } from '@/state/circuit';
import { closeDialog } from '@/state/ui';
import { revealResults } from '@/shell/reveal';
import { analysisKind, analysisParams, setParam, runCurrentAnalysis, startPick, fillSources, keepSetup, resetSetup, autoStepNow } from './state';
import { refusals, unreadable } from './setup-check';
import { isAutoText } from './autoStep';
import { stepValues } from './engineRun';
import { stepRefusals, defaultSupplyValues } from './stepRuns';
import { getCommand, hotkeyOf } from '@/shell/commands';
import { Icon } from '@/shell/icons';
import { FIELDS, KIND_HELP, KIND_LABEL, kindInText } from './fields';
import type { AnalysisKind } from './types';
import { parseEng, eng } from '@/shell/format';
import { analysisDoc } from '@/shell/adapters';
import { loadWasmModule, noWasmMessage, onWasmLoadFailure, wasmAvailable } from '@/engine/wasm';
import { isDesktop } from '@/agent/desktop';
import type { BscDoc } from '@/engine/types';
import './autostep.css';
import { thdPlan, planText, sineSource } from './thdSweep';
/** The sine source's frequency in hertz. */
const sineFreq = (x: { p?: Record<string, unknown> }) => { const v = x.p?.freq; return typeof v === 'number' ? v : parseEng(String(v ?? '')); };
import { predictorOn, predictorNote, predictorDetail } from '@/state/predictor';
import { FailRates } from './FailRates';
import { signalText, limText } from './FailView';

const KINDS: AnalysisKind[] = ['tran', 'ac', 'dc', 'op', 'tf', 'step', 'fft', 'thd', 'tol', 'sens', 'derate', 'fail', 'noise', 'pz', 'loop'];
/** The analyses that have no built-in JavaScript path (the JS fallback engine runs the live view and the operating point only). */
const NEEDS_WASM: Partial<Record<AnalysisKind, string>> = { ac: 'The AC analysis', dc: 'The DC sweep', tol: 'The tolerance analysis', fail: 'The failure estimate', noise: 'The noise analysis', pz: 'The pole-zero analysis', tf: 'The transfer function', sens: 'The sensitivity analysis', loop: 'The loop-gain analysis' };
const SOURCE = /^(vdc|vsin|vpulse|vpwl|vfunc|vsquare|idc|isin|ifunc|battery)$/;

/** What the circuit offers for each kind of pick field (the run uses the same flat document). */
/** Text a part carries that can read as a number (a model named 1N4148 or 2N2222 reads as 1.4 n): not values to step. */
const TEXT_KEYS = new Set(['model', 'modelId', 'modelLine', 'lib', 'libSource', 'title', 'code', 'pinout']);
function picks(d: BscDoc): Record<'source' | 'node' | 'probe' | 'param' | 'measure' | 'break', string[]> {
  const names = new Set<string>();
  for (const l of [...d.labels, ...(d.globals ?? [])]) if (!l.name.startsWith('~') && !/\[/.test(l.name)) names.add(l.name);
  for (const pw of d.power ?? []) names.add(pw.net);
  return {
    source: d.parts.filter(x => SOURCE.test(x.type)).map(x => x.id),
    // loop break points: 0 V voltage sources (an injection point), then nets (a net that joins two pins)
    break: [...d.parts.filter(x => x.type === 'vdc' && !Number((x.p as any)?.v ?? 0)).map(x => x.id), ...names],
    node: [...names],
    probe: d.probes.map(x => x.label),
    measure: ((d.measurements as { name?: string }[] | undefined) ?? []).map(m => String(m.name ?? '')).filter(Boolean),
    param: d.parts.flatMap(q => Object.entries(q.p ?? {}).filter(([k, v]) => !TEXT_KEYS.has(k) && (typeof v === 'number' || (typeof v === 'string' && isFinite(parseEng(v))))).map(([k]) => `${q.id}.${k}`)),
  };
}
/** The list of a choose field: the circuit's nets as V(NET), part currents as I(PART), or its sources. */
const CURRENT = /^(res|cap|ind|vdc|vsin|vpulse|vpwl|vfunc|vsquare|idc|isin|ifunc|battery|diode)$/;
export function choices(c: 'v' | 'vi' | 'source', d: BscDoc, nets: string[], sources: string[]): string[] {
  if (c === 'source') return sources;
  const v = nets.map(n => `V(${n})`);
  return c === 'v' ? v : [...v, ...d.parts.filter(x => CURRENT.test(x.type)).map(x => `I(${x.id})`)];
}
/** The entry of `list` a saved value names: OUT names V(OUT). */
export function chosen(v: string, list: string[]): string {
  const t = v.trim();
  return list.find(o => o.toLowerCase() === t.toLowerCase()) ?? list.find(o => o.toLowerCase() === `v(${t.toLowerCase()})`) ?? t;
}
const PICK_WORD = { source: 'source', probe: 'probe', param: 'part value', measure: 'measurement' } as const;

export function SimSetup() {
  const kind = analysisKind.value;
  // an empty source field takes the circuit's only source when the tab shows (not during the render itself)
  useEffect(() => { fillSources(kind); }, [kind]);
  // the JS fallback engine has no AC, DC sweep, noise, pole-zero, loop gain or tolerance: when the WASM engine cannot load
  // (old browser, blocked wasm, offline cache gone) those tabs say so and Run is off (OR2 A6)
  const [wasmWhy, setWasmWhy] = useState<string | null>(null);
  useEffect(() => {
    if (isDesktop()) return;
    const off = onWasmLoadFailure(w => setWasmWhy(w));
    if (wasmAvailable()) loadWasmModule().catch(() => {}); else setWasmWhy('the engine package is not in this page');
    return off;
  }, []);
  const unavailable = wasmWhy !== null && !isDesktop() && NEEDS_WASM[kind] ? noWasmMessage(NEEDS_WASM[kind]!, wasmWhy) : null;
  const p = analysisParams.value[kind];
  // (an empty maximum step is Auto, not a missing number)
  const badKeys = unreadable(kind, p), bad = FIELDS[kind].filter(f => badKeys.includes(f.key));
  const auto = kind === 'tran' ? autoStepNow() : null, autoOn = kind === 'tran' && isAutoText(p.maxStep);
  // "Start saving at" at or past the stop time would keep nothing
  const late = kind === 'tran' && parseEng(p.stop ?? '') > 0 && parseEng(p.start ?? '') >= parseEng(p.stop ?? '');
  // values the run would refuse, said at the field before it starts
  const refused = refusals(kind, p, x => stepValues(x).why, q => stepRefusals(q, x => stepValues(x).why));
  const blocked = bad.length > 0 || late || Object.keys(refused).length > 0 || unavailable !== null;
  const run = () => { keepSetup(kind); closeDialog(); runCurrentAnalysis(); revealResults(); };
  // its key runs this analysis directly once the circuit has a setup for it (QL-13); F6 comes back here
  const key = getCommand(`analysis.${kind}`)?.hotkey;
  const d = analysisDoc().doc, opts = picks(d);
  const sine = kind === 'thd' ? sineSource(d as never) : null;
  // a DC sweep of a current source is in amperes
  const srcType = d.parts.find(x => x.id === (p.source ?? '').trim())?.type ?? '';
  const unitOf = (u: string | undefined) => (kind === 'dc' && u === 'V' && srcType.startsWith('i') ? 'A' : u);
  // the FFT can only use data from the first half of the transient
  const tStop = parseEng(analysisParams.value.tran.stop ?? ''), fftFrom = parseEng(p.from ?? '');
  const fftLate = kind === 'fft' && isFinite(tStop) && fftFrom > tStop * 0.5 * (1 + 1e-6); // exactly half (the clamped default) is fine
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg setup" role="dialog" aria-label="Simulation setup"
        onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON' && !blocked) { e.preventDefault(); run(); } }}>
        <div class="dlg-h"><h2>Simulation setup</h2><span class="x">{key && kind !== 'op' ? `${key} runs it from now on · ` : ''}{hotkeyOf('sim.setup') ? `${hotkeyOf('sim.setup')} opens this setup · ` : ''}Esc to close · Enter runs</span></div>
        <div class="tabs" role="tablist">
          {KINDS.map(k => <button key={k} role="tab" aria-selected={k === kind} class={k === kind ? 'on' : ''} onClick={() => { analysisKind.value = k; }}>{KIND_LABEL[k]}</button>)}
        </div>
        <div class="setup-b">
          <p class="setup-help">{KIND_HELP[kind]}</p>
          {unavailable && <p class="setup-help" role="alert"><b class="badtxt">Unavailable: {unavailable}</b></p>}
          {FIELDS[kind].filter(f => (!f.when || f.when(p)) && !f.inRow).map(f => {
            const v = p[f.key] ?? f.def;
            if (kind === 'fail' && f.key === 'prop') return <PropRow key={f.key} label={f.label} value={v} />;
            const isStep = f.key === 'maxStep' && kind === 'tran';
            const ph = isStep && auto ? `Auto: ${eng(auto.value, 's').replace(/⁠/g, '')}` : f.key === 'supplyValues' ? (defaultSupplyValues(d, p.supply) || f.ph) : f.ph;
            const tooLate = late && f.key === 'start';
            const invalid = bad.includes(f) || tooLate || !!refused[f.key];
            return (
              <div key={f.key} class="setup-row">
                <label for={`s-${f.key}`} class="setup-lab">{f.label}</label>
                <div class="setup-in">
                  {f.fixed ? <input id={`s-${f.key}`} class="input" readOnly value={f.fixed} /> : f.choose ? (() => {
                    const list = choices(f.choose, d, opts.node, opts.source), cur = chosen(v, list);
                    return <select id={`s-${f.key}`} class="input" value={cur} onChange={e => setParam(kind, f.key, (e.currentTarget as HTMLSelectElement).value)}>
                      {(list.includes(cur) ? list : [cur, ...list]).map(o => <option key={o} value={o}>{o}</option>)}
                    </select>;
                  })() : f.options ? (
                    <select id={`s-${f.key}`} class="input" value={v} onChange={e => setParam(kind, f.key, (e.currentTarget as HTMLSelectElement).value)}>
                      {f.options.map(o => <option key={o} value={o}>{kind === 'thd' && f.key === 'f0mode' && o === 'source' && sine ? `From source ${sine.id}` : f.labels?.[o] ?? o}</option>)}
                    </select>
                  ) : (
                    <input id={`s-${f.key}`} class={'input' + (invalid ? ' bad' : '') + (isStep && autoOn ? ' auto' : '')} value={isStep && autoOn ? '' : v} placeholder={ph} spellcheck={false} list={f.pick && !f.pickText ? `dl-${f.key}` : undefined} onInput={e => setParam(kind, f.key, (e.currentTarget as HTMLInputElement).value)} />
                  )}
                  {f.pick && !f.pickText && <datalist id={`dl-${f.key}`}>{opts[f.pick].map(o => <option key={o} value={o} />)}</datalist>}
                  {f.pick && f.pick !== 'param' && <button class="btn2 sm setup-pick" title={`Pick on the schematic: click ${f.pick === 'source' ? 'a source' : f.pick === 'node' ? 'a net' : f.pick === 'break' ? 'a wire of the loop' : 'a probed net or part'}`} aria-label={`Pick ${f.label} on the schematic`} onClick={() => startPick(kind, f.key, f.pick as 'source' | 'node' | 'probe' | 'break')}>{f.pickText ? 'Pick' : <Icon name="probe" size={14} />}</button>}
                  {kind === 'thd' && f.key === 'f0mode' && v === 'source' && sine && <span class="unit" style="min-width:60px">{eng(sineFreq(sine), 'Hz', 4)}</span>}
                  {kind === 'fail' && f.key === 'years' ? (
                    <select class="input fr-unit" aria-label="Mission time unit" value={p.yunit === 'hours' ? 'hours' : 'years'} onChange={e => setParam(kind, 'yunit', (e.currentTarget as HTMLSelectElement).value)}>
                      <option value="years">years</option><option value="hours">hours</option>
                    </select>
                  ) : f.unit && <span class="unit">{unitOf(f.unit)}</span>}
                  {f.to && (() => {
                    const g = FIELDS[kind].find(x => x.key === f.to)!;
                    const gv = p[g.key] ?? g.def;
                    const gph = kind === 'derate' && g.key === 'stop' ? (analysisParams.value.tran.stop || g.ph) : g.ph;
                    return <>
                      <input id={`s-${g.key}`} aria-label={g.label} class={'input' + (bad.includes(g) || refused[g.key] ? ' bad' : '')} value={gv} placeholder={gph} spellcheck={false} onInput={e => setParam(kind, g.key, (e.currentTarget as HTMLInputElement).value)} />
                      {g.unit && <span class="unit">{g.unit}</span>}
                    </>;
                  })()}
                </div>
                <span class="setup-exp">{f.to && refused[f.to] ? <b class="badtxt">{refused[f.to]}</b> : f.to && bad.some(b => b.key === f.to) ? <b class="badtxt">Not a number. Use values like 200m, 1u, 10k, 1Meg.</b> : bad.includes(f) ? <b class="badtxt">Not a number. Use values like 200m, 1u, 10k, 1Meg.</b> : refused[f.key] ? <b class="badtxt">{refused[f.key]}</b> : tooLate ? <b class="badtxt">Must be earlier than the stop time, or nothing is kept.</b>
                  : f.pick && f.pick !== 'node' && f.pick !== 'break' && v.trim() && !opts[f.pick].some(o => o.toLowerCase() === (f.pickText ? v.trim().replace(/^[vi]\((.*)\)$/i, '$1') : v.trim()).toLowerCase()) ? <b class="badtxt">No {PICK_WORD[f.pick]} "{v.trim()}" in this circuit{opts[f.pick].length ? `. Pick one: ${opts[f.pick].slice(0, 6).join(', ')}${opts[f.pick].length > 6 ? ', …' : ''}` : ''}.</b>
                  : isStep && auto ? <AutoWords on={autoOn} reason={auto.reason} value={auto.value} />
                  : kind === 'fail' && f.key === 'years' && parseEng(v) > 0 ? (p.yunit === 'hours' ? `${+(parseEng(v) / 8760).toPrecision(3)} years of use.` : `${Math.round(parseEng(v) * 8760).toLocaleString('en').replace(/,/g, ' ')} h of use.`)
                  : f.key === 'from' && fftLate ? <b class="badtxt">Past the first half of the transient (stop {eng(tStop, 's')}): the FFT uses data from {eng(tStop / 2, 's')}.</b> : f.help}</span>
              </div>
            );
          })}
          {kind === 'tran' && <PredictorRow />}
          {kind === 'thd' && <ThdRunRow p={p} />}
          {kind === 'fail' && <FailRates />}
          {/* the failure estimate and derating have their own temperature row (empty: the circuit temperature) */}
          {kind !== 'fail' && kind !== 'derate' && <TempRow stepped={kind === 'step' && (p.mode === 'temp' || p.mode === 'corners')} />}
        </div>
        <div class="dlg-f">
          <button class="btn2" onClick={() => resetSetup(kind)}>Reset tab</button>
          <span class="grow" />
          <button class="btn2" onClick={closeDialog}>Close</button>
          <button class="btn2 pri" disabled={blocked} onClick={run}>Run {kindInText(kind)}</button>
        </div>
      </div>
    </div>
  );
}

/** The failure estimate's property: one of the circuit's measurements with limits. */
function PropRow({ label, value }: { label: string; value: string }) {
  const ms = (((root.value as { measurements?: { name: string; signal?: string; min?: number | null; max?: number | null }[] }).measurements) ?? []).filter(m => m && m.min != null && m.max != null);
  const m = ms.find(x => x.name === value) ?? ms[0];
  const unit = /^i\(/i.test(m?.signal ?? '') ? 'A' : 'V';
  return (
    <div class="setup-row">
      <label for="s-prop" class="setup-lab">{label}</label>
      <div class="setup-in">
        <select id="s-prop" class="input" value={m?.name ?? ''} disabled={!ms.length} onChange={e => setParam('fail', 'prop', (e.currentTarget as HTMLSelectElement).value)}>
          {ms.length ? ms.map(x => <option key={x.name} value={x.name}>{x.name}{x.signal ? `: ${signalText(x.signal)}` : ''}</option>) : <option value="">None</option>}
        </select>
      </div>
      <span class="setup-exp">{m ? `A measurement with limits: ${m.signal ? signalText(m.signal) + ' ' : ''}${limText(m.min!, m.max!, unit)}. The estimate is the chance it leaves them.` : <b class="badtxt">Add a measurement with limits.</b>}</span>
    </div>
  );
}

/** THD: the run time follows the fundamental, shown here and never typed. */
function ThdRunRow({ p }: { p: Record<string, string> }) {
  let words: string;
  try { words = planText(thdPlan(root.value as unknown as { parts: { id: string; type: string; p?: Record<string, unknown> }[] }, p)); }
  catch (e) { words = String((e as Error).message ?? e); }
  return <div class="setup-row"><span class="setup-lab">Run time</span><div class="setup-in"><b>Auto</b></div><span class="setup-exp">{words}</span></div>;
}

/** The circuit temperature (sim.temp, °C): every analysis and the live view run at it. Empty: each part's default
 *  (27 °C for diodes and transistors, 25 °C for references, regulators and op-amp drift). A temperature step or corners
 *  set their own temperature per run. */
function TempRow({ stepped }: { stepped: boolean }) {
  const cur = (root.value.sim as { temp?: unknown } | undefined)?.temp;
  const shown = cur === undefined || cur === null ? '' : String(cur);
  const [text, setText] = useState(shown);
  useEffect(() => { setText(shown); }, [shown]);
  const t = text.trim(), v = t ? parseEng(t.replace(/\s*°?C$/i, '')) : NaN;
  const bad = !!t && !(isFinite(v) && v >= -273 && v <= 1000);
  const put = (x: string) => {
    setText(x);
    const s = x.trim(), n = s ? parseEng(s.replace(/\s*°?C$/i, '')) : NaN;
    if (s && !(isFinite(n) && n >= -273 && n <= 1000)) return;
    const value = s ? n : undefined;
    if (value === cur || (value === undefined && (cur === undefined || cur === null))) return;
    applyOps({ op: 'set', id: '$doc', key: 'sim.temp', value } as never, 'user', { merge: 'sim.temp', summary: s ? `Circuit temperature ${n} °C` : 'Circuit temperature: part defaults' } as never);
  };
  return (
    <div class="setup-row" data-testid="temp-row">
      <label for="s-ctemp" class="setup-lab">Circuit temperature</label>
      <div class="setup-in">
        <input id="s-ctemp" class={'input' + (bad ? ' bad' : '')} value={text} placeholder="part defaults" spellcheck={false} onInput={e => put((e.currentTarget as HTMLInputElement).value)} />
        <span class="unit">°C</span>
      </div>
      <span class="setup-exp">{bad ? <b class="badtxt">A temperature from -273 to 1000 °C, or empty for the part defaults.</b>
        : `Every analysis and the live view run at this temperature. Empty: each part's default, 27 °C for diodes and transistors, 25 °C for references and regulators.${stepped ? ' The runs of this step set their own temperatures.' : ''}`}</span>
    </div>
  );
}

/** The Newton predictor (Simulate menu too): a choice of this viewer, not of the circuit, so it is not in the file. */
function PredictorRow() {
  const on = predictorOn.value;
  return (
    <div class="setup-row" data-testid="predictor-row">
      <label for="s-predictor" class="setup-lab">Newton predictor</label>
      <div class="setup-in">
        <select id="s-predictor" class="input" value={on ? 'on' : 'off'} onChange={e => { predictorOn.value = (e.currentTarget as HTMLSelectElement).value === 'on'; }}>
          <option value="off">Off (exact)</option>
          <option value="on">On (faster, not exact)</option>
        </select>
      </div>
      <span class="setup-exp" title={predictorDetail()}>{on ? `${predictorNote()}.` : 'Off: exact results. On: each step starts from an extrapolated point, faster but slightly different.'} Your choice for every circuit.</span>
    </div>
  );
}

/** Under the maximum step: Auto and its reason, or how to go back to Auto. */
function AutoWords({ on, reason, value }: { on: boolean; reason: string; value: number }) {
  const v = eng(value, 's').replace(/⁠/g, '');
  return on
    ? <><b class="setup-auto" data-testid="auto-step">Auto, from the circuit: {v}.</b> {reason[0].toUpperCase() + reason.slice(1)}. Type a value to set your own.</>
    : <>The solver never takes a step longer than this. Clear it to go back to Auto ({v}: {reason}).</>;
}
