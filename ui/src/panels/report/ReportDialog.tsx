// File > Generate report: choose the sections and whether to run the analyses that have no result yet.
import { signal } from '@preact/signals';
import { closeDialog } from '@/state/ui';
import { analysisResults } from '@/panels/analysis/state';
import { REPORT_SECTIONS, defaultChoice, sessionRan, missingSections, choiceSummary, type ReportChoice } from './options';
import { generateReport } from './report';
import './report.css';

const choice = signal<ReportChoice>(defaultChoice());

export function ReportDialog() {
  const ch = choice.value;
  const ran = sessionRan(Object.keys(analysisResults.value));
  const miss = missingSections(ch, ran).map(m => m.id);
  const toggle = (id: string) => {
    const on = ch.sections.includes(id);
    choice.value = { ...ch, sections: on ? ch.sections.filter(x => x !== id) : [...ch.sections, id] };
  };
  const go = () => { if (!ch.sections.length) return; closeDialog(); void generateReport(ch); };
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg report" role="dialog" aria-label="Generate report">
        <div class="dlg-h"><h2>Generate report</h2><span class="x">Esc to close</span></div>
        <div class="report-b">
          <p>One HTML file with the analyses you have run, each in its own section. It prints cleanly to PDF from the browser.</p>
          <div class="report-secs" role="group" aria-label="Sections">
            {REPORT_SECTIONS.map(s => (
              <label key={s.id} class="report-sec" title={s.help}>
                <input type="checkbox" checked={ch.sections.includes(s.id)} onChange={() => toggle(s.id)} />
                <span class="nm">{s.label}</span>
                {s.needs && <span class={`rs-st ${miss.includes(s.id) ? 'no' : 'ok'}`}>{miss.includes(s.id) ? 'not run yet' : 'has a result'}</span>}
              </label>
            ))}
          </div>
          <label class="report-run"><input type="checkbox" checked={ch.runMissing} onChange={() => { choice.value = { ...ch, runMissing: !ch.runMissing }; }} /><span>Run what is missing</span></label>
          <p class="report-note" role="status">{choiceSummary(ch, ran)}</p>
        </div>
        <div class="dlg-f">
          <button class="btn2" onClick={() => { choice.value = { ...ch, sections: REPORT_SECTIONS.map(s => s.id) }; }}>All sections</button>
          <span style="flex:1" />
          <button class="btn2" onClick={closeDialog}>Cancel</button>
          <button class="btn2 pri" disabled={!ch.sections.length} onClick={go}>Generate</button>
        </div>
      </div>
    </div>
  );
}
