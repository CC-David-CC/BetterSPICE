// File -> Export bill of materials: the parts to buy as a table, saved or copied as the CSV of `bspice bom --format csv`.
// The rows come from the desktop app's `bom_build` command (crates/bs-cli/src/bom.rs); nothing is worked out here.
import { useEffect, useState } from 'preact/hooks';
import { closeDialog, showToast, logActivity } from '@/state/ui';
import { downloadText } from '@/shell/files';
import * as C from '@/state/circuit';
import * as D from '@/agent/desktop';
import { buildBom, bomError, HEAD, cells, shownColumns, leftOutText, warningOf, type BomResult } from './bom';

export function ExportBom() {
  const base = C.exportBase();
  const [res, setRes] = useState<BomResult | null>(null);
  const [err, setErr] = useState('');
  const [why, setWhy] = useState(false);
  useEffect(() => {
    let live = true;
    buildBom(JSON.stringify(C.root.peek()), C.filePath.peek()).then(r => { if (live) setRes(r); }, e => { if (live) setErr(bomError(e)); });
    return () => { live = false; };
  }, []);
  const bom = res?.bom;
  const cols = bom ? shownColumns(bom.rows) : [];
  const warn = err || (bom ? warningOf(bom.rows) : '');
  const out = bom ? leftOutText(bom.excluded) : '';
  const save = async () => {
    if (!res) return;
    const name = base + '-bom.csv';
    try {
      if (D.isDesktop()) {
        const path = await D.saveFile(res.csv, null, name, [{ name: 'Comma-separated values', extensions: ['csv'] }]);
        if (!path) return;
        showToast(`Exported ${path.split(/[\\/]/).pop()}`);
      } else { downloadText(name, res.csv, 'text/csv'); showToast(`Exported ${name}`); }
      logActivity('user', `Exported ${name}`);
      closeDialog();
    } catch (e) { showToast(`Save failed: ${bomError(e)}`, 9000); }
  };
  const copy = async () => {
    if (!res) return;
    try { await navigator.clipboard.writeText(res.csv); showToast('Copied the bill of materials'); }
    catch (e) { showToast(`Copy failed: ${(e as Error).message}`); }
  };
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg expimg expbom" role="dialog" aria-label="Bill of materials">
        <div class="dlg-h"><h2>Bill of materials</h2><span class="x">Esc to close</span></div>
        <div class="bom-b">
          {bom && (
            <div class="bom-sum">
              {bom.counts.excluded > 0
                ? <button class="bom-tog" aria-expanded={why} onClick={() => setWhy(!why)}>{bom.counts.real} parts · {bom.counts.rows} rows · {bom.counts.excluded} left out {why ? '▾' : '▸'}</button>
                : <span class="bom-tog">{bom.counts.real} parts · {bom.counts.rows} rows</span>}
              {why && <span class="bom-why">{out}</span>}
            </div>
          )}
          {warn && <p class="bom-warn" role={err ? 'alert' : undefined}>{warn}</p>}
          <div class="bom-scroll">
            {bom && (
              <table class="bom" aria-label="Bill of materials">
                <thead><tr>{cols.map(i => <th key={i} class={i === 0 ? 'n' : ''}>{HEAD[i]}</th>)}</tr></thead>
                <tbody>{bom.rows.map(r => { const c = cells(r); return <tr key={c[1]}>{cols.map(i => <td key={i} class={i === 0 ? 'n' : i === 8 ? 'nt' : ''} title={i === 8 ? c[i] : undefined}>{c[i]}</td>)}</tr>; })}</tbody>
              </table>
            )}
          </div>
        </div>
        <div class="dlg-f"><span class="grow" /><button class="btn2" onClick={closeDialog}>Cancel</button><button class="btn2" disabled={!res} onClick={copy}>Copy</button><button class="btn2 pri" disabled={!res} onClick={save}>Save CSV</button></div>
      </div>
    </div>
  );
}
