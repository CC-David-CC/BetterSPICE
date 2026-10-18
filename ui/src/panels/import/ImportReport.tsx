// Import report: matched / unmatched parts, pin maps and warnings from the importer.
import { closeDialog } from '@/state/ui';
import { importReport } from './importer';

function rowText(x: unknown): string {
  if (x == null) return '';
  if (typeof x !== 'object') return String(x);
  const o = x as Record<string, unknown>;
  const ref = o.ref ?? o.id ?? o.designator ?? '';
  const rest = Object.entries(o).filter(([k]) => !['ref', 'id', 'designator'].includes(k))
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ');
  return ref ? `${ref} · ${rest}` : rest;
}

export function ImportReport() {
  const r = importReport.value;
  if (!r) return null;
  const sections = Object.entries(r.report).filter(([, v]) => Array.isArray(v) || (v && typeof v === 'object'));
  const scalars = Object.entries(r.report).filter(([, v]) => typeof v !== 'object');
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg imp" role="dialog" aria-label="Import report">
        <div class="dlg-h"><h2>Import report</h2><span class="pill">File <b>{r.file}</b></span><span class="x">Esc to close</span></div>
        <div class="imp-b">
          {scalars.length > 0 && <table class="meas spec"><tbody>{scalars.map(([k, v]) => <tr key={k}><td class="m-id">{k}</td><td class="fig">{String(v)}</td></tr>)}</tbody></table>}
          {sections.length === 0 && <p class="muted">The importer returned no report details.</p>}
          {sections.map(([k, v]) => {
            const list = Array.isArray(v) ? v : Object.entries(v as object).map(([a, b]) => ({ ref: a, value: b }));
            return (
              <div key={k} class="fgrp"><h4>{k.replace(/([A-Z])/g, ' $1')} · {list.length}</h4>
                {list.map((x, i) => <div key={i} class="imp-row">{rowText(x)}</div>)}
              </div>
            );
          })}
        </div>
        <div class="dlg-f"><span>The imported circuit is open in a new tab.</span><span class="grow" /><button class="btn2 pri" onClick={closeDialog}>Close</button></div>
      </div>
    </div>
  );
}
