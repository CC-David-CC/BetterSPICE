// File > Export SPICE netlist: the format (flat, or one .subckt per sheet), the netlist itself, what was written, and the
// subcircuits of a hierarchical file. Same screen as the approved board page hier-export.
import { useEffect, useState } from 'preact/hooks';
import { closeDialog, showToast, logActivity } from '@/state/ui';
import { hasSheets } from '@/editor/flatten';
import * as C from '@/state/circuit';
import { buildNetlist, netFacts, saveNetlist, netlistFailure, netlistFormat, type Netlist } from '@/shell/netlistExport';

const PREVIEW_LINES = 3000;

export function ExportNetlist() {
  const sheets = hasSheets(C.root.peek());
  const [hier, setHier] = useState(sheets && netlistFormat.peek() === 'hier');
  const [nl, setNl] = useState<Netlist | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let gone = false;
    setNl(null); setErr('');
    void buildNetlist(hier).then(n => { if (!gone) setNl(n); }, e => { if (!gone) { setErr(netlistFailure(e).replace(/^Netlist export failed: /, '')); showToast(netlistFailure(e), 9000); } });
    return () => { gone = true; };
  }, [hier]);

  const facts = nl ? netFacts(nl.text, hier) : null;
  const shown = nl ? (() => { const l = nl.text.split('\n'); return l.length > PREVIEW_LINES ? l.slice(0, PREVIEW_LINES).join('\n') + `\n* … ${l.length - PREVIEW_LINES} more lines in the file` : nl.text; })() : '';

  const save = async () => {
    if (!nl) return;
    try { if (await saveNetlist(nl)) closeDialog(); } catch (e) { showToast(`Export failed: ${(e as Error).message}`); }
  };
  const copy = async () => {
    if (!nl) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('this window has no clipboard');
      await navigator.clipboard.writeText(nl.text);
      showToast('Copied the netlist'); logActivity('user', 'Copied the SPICE netlist');
    } catch (e) { showToast(`Copy failed: ${(e as Error).message}`); }
  };

  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg expimg expnet" role="dialog" aria-label="Export SPICE netlist">
        <div class="dlg-h"><h2>Export SPICE netlist</h2><span class="x">Esc to close</span></div>
        <div class="exp-b">
          <div class="exp-opts">
            <div class="en-sec">
              <h3>Format</h3>
              <div class="seg" role="group" aria-label="Format">
                <button aria-pressed={!hier} onClick={() => setHier(false)}>Flat</button>
                <button aria-pressed={hier} disabled={!sheets} title={sheets ? undefined : 'This circuit has no sheets.'} onClick={() => setHier(true)}>Hierarchical</button>
              </div>
            </div>
            <p class="en-note">{hier ? 'One .subckt for each sheet and one X line for each place a sheet is used. A sheet used twice is one .subckt.' : 'Sheets are merged into one netlist.'}</p>
            {hier && facts && facts.rows.length > 0 && (
              <div class="en-sec">
                <h3>Subcircuits</h3>
                <table class="en-tab" aria-label="Subcircuits">
                  <thead><tr><th>Sheet</th><th>.subckt</th><th class="r">X lines</th></tr></thead>
                  <tbody>{facts.rows.map(r => <tr key={r.id}><td><b>{r.id}</b> <b>{r.name}</b></td><td><b>{r.subckt}</b></td><td class="r"><b>{r.xlines}</b></td></tr>)}</tbody>
                </table>
              </div>
            )}
            {facts && (
              <div class="en-sec">
                <h3>Written</h3>
                <p class="en-written"><b>{facts.lines}</b> lines · <b>{facts.transistors}</b> transistors{hier && <> · <b>{facts.subckts}</b> .subckt</>}</p>
              </div>
            )}
            {nl && nl.left.length > 0 && <p class="en-note">Left out, symbol only: {nl.left.join(', ')}.</p>}
            {nl && (nl.notes.out || nl.notes.gone) && <p class="en-note badtxt">{(nl.notes.out + nl.notes.gone).replace(/^ · /, '').split(' · ').join('. ')}.</p>}
          </div>
          <div class="exp-prev fx-prev">
            {err ? <p class="badtxt">{err}</p> : nl ? <pre aria-label="SPICE netlist">{shown}</pre> : <p class="muted">Exporting…</p>}
          </div>
        </div>
        <div class="dlg-f"><span>Simulate always runs the flat netlist. Vendor models stay in the flat file.</span><span class="grow" /><button class="btn2" disabled={!nl} onClick={copy}>Copy</button><button class="btn2 pri" disabled={!nl} onClick={save}>Export .cir</button><button class="btn2" onClick={closeDialog}>Close</button></div>
      </div>
    </div>
  );
}
