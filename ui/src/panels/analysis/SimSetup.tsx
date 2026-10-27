// Simulation setup dialog: tabs per analysis, each field with a one-line plain-English explanation.
import { closeDialog, viewMode } from '@/state/ui';
import { analysisKind, analysisParams, setParam, runCurrentAnalysis } from './state';
import { FIELDS, KIND_HELP, KIND_LABEL, kindInText, defaults } from './fields';
import type { AnalysisKind } from './types';
import { parseEng } from '@/shell/format';

const KINDS: AnalysisKind[] = ['tran', 'ac', 'dc', 'op', 'step', 'fft'];

export function SimSetup() {
  const kind = analysisKind.value;
  const p = analysisParams.value[kind];
  const bad = FIELDS[kind].filter(f => f.unit !== undefined && !f.options && !isFinite(parseEng(p[f.key] ?? '')));
  // "Start saving at" at or past the stop time would keep nothing
  const late = kind === 'tran' && parseEng(p.start ?? '') >= parseEng(p.stop ?? '');
  const blocked = bad.length > 0 || late;
  const run = () => { closeDialog(); runCurrentAnalysis(); if (viewMode.value === 'schematic') viewMode.value = 'analysis'; };
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg setup" role="dialog" aria-label="Simulation setup"
        onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON' && !blocked) { e.preventDefault(); run(); } }}>
        <div class="dlg-h"><h2>Simulation setup</h2><span class="x">Esc to close · Enter runs</span></div>
        <div class="tabs" role="tablist">
          {KINDS.map(k => <button key={k} role="tab" aria-selected={k === kind} class={k === kind ? 'on' : ''} onClick={() => { analysisKind.value = k; }}>{KIND_LABEL[k]}</button>)}
        </div>
        <div class="setup-b">
          <p class="setup-help">{KIND_HELP[kind]}</p>
          {FIELDS[kind].map(f => {
            const v = p[f.key] ?? f.def;
            const tooLate = late && f.key === 'start';
            const invalid = bad.includes(f) || tooLate;
            return (
              <div key={f.key} class="setup-row">
                <label for={`s-${f.key}`} class="setup-lab">{f.label}</label>
                <div class="setup-in">
                  {f.options ? (
                    <select id={`s-${f.key}`} class="input" value={v} onChange={e => setParam(kind, f.key, (e.currentTarget as HTMLSelectElement).value)}>
                      {f.options.map(o => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input id={`s-${f.key}`} class={'input' + (invalid ? ' bad' : '')} value={v} placeholder={f.ph} spellcheck={false} onInput={e => setParam(kind, f.key, (e.currentTarget as HTMLInputElement).value)} />
                  )}
                  {f.unit && <span class="unit">{f.unit}</span>}
                </div>
                <span class="setup-exp">{bad.includes(f) ? <b class="badtxt">Not a number. Use plain values or SI prefixes such as 200m, 1u, 10k, 1Meg.</b> : tooLate ? <b class="badtxt">Must be earlier than the stop time, or nothing is kept.</b> : f.help}</span>
              </div>
            );
          })}
        </div>
        <div class="dlg-f">
          <button class="btn2" onClick={() => { for (const f of FIELDS[kind]) setParam(kind, f.key, defaults(kind)[f.key]); }}>Reset tab</button>
          <span class="grow" />
          <button class="btn2" onClick={closeDialog}>Close</button>
          <button class="btn2 pri" disabled={blocked} onClick={run}>Run {kindInText(kind)}</button>
        </div>
      </div>
    </div>
  );
}
