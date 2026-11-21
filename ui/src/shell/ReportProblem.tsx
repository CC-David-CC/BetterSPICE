// Help > Report a problem: shows exactly the text that would be copied, lets the user add the part list or drop the log,
// then Copy diagnostics, or Open the issue page with the text prefilled in the address (only when it fits; else paste it).
// Nothing is sent by this dialog: the issue page is opened in the user's own browser and they press Submit there.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { closeDialog, showToast } from '@/state/ui';
import * as C from '@/state/circuit';
import { isDesktop, tauriInvoke } from '@/agent/desktop';
import { isBrowserMode } from '@/shell/browserMode';
import { buildDiagnostics, collectFacts, issueQuery, partList, plainIssueUrl, type DiagFacts } from './diagnostics';

const facts = signal<DiagFacts | null>(null);

export function ReportProblemDialog() {
  const [withParts, setWithParts] = useState(false);
  const [withLog, setWithLog] = useState(true);
  useEffect(() => { facts.value = null; void collectFacts().then(f => { facts.value = f; }); }, []);
  const f = facts.value;
  const text = f ? buildDiagnostics(f, { withParts, withLog, partsText: withParts ? partList(C.root.peek() as never) : '' }) : 'Collecting…';
  const query = f ? issueQuery(text) : null;
  const url = query === null ? null : `${plainIssueUrl()}?${query}`;

  async function copy(quiet = false): Promise<boolean> {
    try { await navigator.clipboard.writeText(text); if (!quiet) showToast('Diagnostics copied. Nothing was sent.'); return true; }
    catch { showToast('The clipboard is not available here: select the text in the box and copy it by hand.', 6000); return false; }
  }
  async function open() {
    if (!f) return;
    if (query === null) await copy(true);
    try {
      if (isDesktop() && !isBrowserMode()) await tauriInvoke('open_issue_page', { query: query ?? '' });
      else window.open(url ?? plainIssueUrl(), '_blank', 'noopener');
      showToast(url ? 'The issue page opens in your browser with the text filled in. You press Submit there.' : 'The text is too long for the address, so it is copied: paste it into the issue page.', 7000);
    } catch {
      await copy(true);
      showToast(`Could not open the browser. The text is copied: paste it at ${plainIssueUrl()}.`, 9000);
    }
  }
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg report-problem" role="dialog" aria-label="Report a problem">
        <div class="dlg-h"><h2>Report a problem</h2><span class="x">Esc to close</span></div>
        <div class="about-b">
          <p class="muted">This is everything that will be copied. Nothing is sent by BetterSPICE: you paste it, or open the issue page and press Submit yourself.</p>
          <textarea class="rp-text" readOnly rows={14} value={text} aria-label="Diagnostics text" data-testid="diag-text" onFocus={e => (e.currentTarget as HTMLTextAreaElement).select()} />
          <label class="update-auto"><input type="checkbox" checked={withParts} data-testid="diag-parts" onChange={e => setWithParts((e.currentTarget as HTMLInputElement).checked)} /> Add the open circuit's part list (names, kinds and values, no wires)</label>
          {isDesktop() && <label class="update-auto"><input type="checkbox" checked={withLog} onChange={e => setWithLog((e.currentTarget as HTMLInputElement).checked)} /> Add the last lines of the log</label>}
          <p class="muted" data-testid="diag-hint">{url ? 'The issue page opens with this text filled in.' : 'This text is too long for the address of the issue page: it is copied, and you paste it there.'}</p>
        </div>
        <div class="dlg-f">
          <button class="btn2" onClick={closeDialog}>Close</button><span class="grow" />
          <button class="btn2" data-testid="diag-open" disabled={!f} onClick={() => { void open(); }}>Open the issue page</button>
          <button class="btn2 pri" data-testid="diag-copy" disabled={!f} onClick={() => { void copy(); }}>Copy diagnostics</button>
        </div>
      </div>
    </div>
  );
}
