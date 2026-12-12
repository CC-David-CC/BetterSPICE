// File > Generate report: choose the sections and whether to run the analyses that have no result yet.
import { signal } from '@preact/signals';
import { closeDialog, openDialog, theme } from '@/state/ui';
import { analysisResults } from '@/panels/analysis/state';
import { isDesktop } from '@/agent/desktop';
import { REPORT_SECTIONS, BROWSER_SECTIONS, defaultChoice, choiceFor, sessionRan, missingSections, choiceSummary, type ReportChoice } from './options';
import { generateReport } from './report';
import './report.css';

const choice = signal<ReportChoice>(defaultChoice());
/** The section the last Add to report came from: marked in the list. */
const added = signal<string | null>(null);

/** Opens the dialog with this section ticked (the Derating tab's Add to report). */
export function addToReport(id: string) {
  const ch = choice.peek();
  if (!ch.sections.includes(id)) choice.value = { ...ch, sections: [...ch.sections, id] };
  added.value = id;
  openDialog('report');
}

export function ReportDialog() {
  const ch = choice.value;
  const desktop = isDesktop();
  const ran = sessionRan(Object.keys(analysisResults.value));
  const miss = missingSections(ch, ran).map(m => m.id);
  // a plain browser writes the short report: the sections it does not have cannot be ticked
  const can = (id: string) => desktop || BROWSER_SECTIONS.includes(id);
  const count = choiceFor(ch, desktop).sections.length;
  const toggle = (id: string) => {
    const on = ch.sections.includes(id);
    choice.value = { ...ch, sections: on ? ch.sections.filter(x => x !== id) : [...ch.sections, id] };
  };
  const go = () => { if (!count) return; closeDialog(); added.value = null; void generateReport(choiceFor(ch, desktop)); };
  const look = ch.look ?? theme.value;
  const derated = 'derate' in analysisResults.value;
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg report" role="dialog" aria-label="Generate report">
        <div class="dlg-h"><h2>Generate report</h2><span class="x">Esc to close</span></div>
        <div class="report-b">
          <p>One HTML file with the analyses you have run. Prints cleanly to PDF.</p>
          <div class="report-secs" role="group" aria-label="Sections">
            {REPORT_SECTIONS.map(s => (
              <label key={s.id} class={'report-sec' + (added.value === s.id ? ' added' : '')} title={can(s.id) ? s.help : 'Needs the desktop app: a browser writes the short report.'}>
                <input type="checkbox" checked={can(s.id) && ch.sections.includes(s.id)} disabled={!can(s.id)} onChange={() => toggle(s.id)} />
                <span class="nm">{s.label}</span>
                {!can(s.id) ? <span class="rs-st no">desktop app only</span>
                  : desktop && s.needs ? <span class={`rs-st ${miss.includes(s.id) ? 'no' : 'ok'}`}>{miss.includes(s.id) ? 'not run yet' : 'has a result'}</span>
                  : desktop && s.id === 'derate' && derated ? <span class="rs-st ok">has a result</span> : null}
              </label>
            ))}
          </div>
          <div class="report-opts">
            {desktop && <label class="report-run"><input type="checkbox" checked={ch.runMissing} onChange={() => { choice.value = { ...ch, runMissing: !ch.runMissing }; }} /><span>Run what is missing</span></label>}
            <span style="flex:1" /><span class="dim">Look</span>
            <div class="stabs" role="tablist" aria-label="Report look">
              {(['light', 'dark'] as const).map(l => <button key={l} role="tab" aria-selected={look === l} class={look === l ? 'on' : ''} onClick={() => { choice.value = { ...ch, look: l }; }}>{l === 'light' ? 'Light' : 'Dark'}</button>)}
            </div>
          </div>
          <p class="report-note" role="status">{choiceSummary(ch, ran, desktop)}</p>
        </div>
        <div class="dlg-f">
          <button class="btn2" onClick={() => { choice.value = { ...ch, sections: REPORT_SECTIONS.map(s => s.id) }; }}>All sections</button>
          <span style="flex:1" />
          <button class="btn2" onClick={closeDialog}>Cancel</button>
          <button class="btn2 pri" disabled={!count} onClick={go}>Generate</button>
        </div>
      </div>
    </div>
  );
}
