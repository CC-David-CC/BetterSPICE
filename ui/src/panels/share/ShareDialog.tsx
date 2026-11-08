// File > Share link: the circuit inside a link to the viewer. Nothing is uploaded: the link is the circuit, compressed.
import { useEffect, useRef, useState } from 'preact/hooks';
import { closeDialog, showToast, logActivity } from '@/state/ui';
import { makeShare, exportInteractiveHtml, TemplateMissing, LINK_MAX, LINK_SHORT, type ShareInfo } from '@/share/share';
import { viewerBaseUrl, DEFAULT_VIEWER_URL } from '@/share/config';
import { normalizeViewerUrl } from '@/share/codec';
import { saveDocJson } from '@/shell/adapters';
import { saveUserFile } from '@/shell/files';
import './share.css';

async function copyText(text: string, field: HTMLInputElement | null): Promise<boolean> {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch { /* try the older way */ }
  try { field?.focus(); field?.select(); return document.execCommand('copy'); } catch { return false; }
}

/** File > Export interactive HTML: build the file, offer it for saving, say what happened. */
export async function exportHtmlWithToast() {
  try {
    showToast('Building the interactive HTML file…', 1500);
    const r = await exportInteractiveHtml();
    if (!r) return;
    showToast(`Exported ${r.name.split(/[\\/]/).pop()} (${(r.bytes / 1e6).toFixed(1)} MB). Open it in any browser, no install needed.`, 6000, { kind: 'ok' });
    logActivity('user', `Exported interactive HTML ${r.name}`);
  } catch (e) {
    showToast(e instanceof TemplateMissing ? e.message : `Interactive HTML export failed: ${(e as Error).message}`, 9000, { kind: 'error' });
  }
}

export function ShareDialog() {
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [err, setErr] = useState('');
  const [base, setBase] = useState(viewerBaseUrl());
  const [copied, setCopied] = useState<boolean | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const first = useRef(true);
  useEffect(() => {
    let live = true;
    makeShare(base).then(i => {
      if (!live) return;
      setInfo(i); setErr('');
      // the first time: copy at once, as the command promises
      if (first.current && i.size !== 'toobig' && base !== DEFAULT_VIEWER_URL) { first.current = false; copyText(i.link, field.current).then(ok => { if (live) setCopied(ok); }); }
    }).catch(e => { if (live) setErr((e as Error).message || String(e)); });
    return () => { live = false; };
  }, [base]);
  const setBaseUrl = (v: string) => {
    const t = normalizeViewerUrl(v);
    try { if (t && t !== DEFAULT_VIEWER_URL) localStorage.setItem('bs.viewerUrl', t); else localStorage.removeItem('bs.viewerUrl'); } catch { /* session only */ }
    setCopied(null);
    setBase(t || DEFAULT_VIEWER_URL);
  };
  const saveBsc = async () => {
    const p = await saveUserFile((info?.doc.name || 'circuit').replace(/[^\w.-]+/g, '_').toLowerCase() + '.bsc', saveDocJson(), { name: 'BetterSPICE circuit', extensions: ['bsc'] });
    if (p) showToast(`Saved ${p.split(/[\\/]/).pop()}`);
  };
  const n = (v: number) => v.toLocaleString('en-US');
  const placeholder = base === DEFAULT_VIEWER_URL;
  const miss = info?.missing ?? [];
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg share" role="dialog" aria-label="Share link">
        <div class="dlg-h"><h2>Share link</h2><span class="x">Esc to close</span></div>
        <div class="share-b">
          <p>Anyone who opens the link sees this circuit running in their browser, with sliders. Nothing is uploaded: the circuit is inside the link.</p>
          {err && <p class="share-note bad">The link could not be made: {err}</p>}
          {placeholder && <p class="share-note" role="status">The browser viewer is not hosted anywhere yet, so a link would have nowhere to open. Type the address where you host the viewer below, or send the circuit as <b>Interactive HTML</b>: one file that runs in any browser with nothing installed.</p>}
          {info && info.size !== 'toobig' && !placeholder && <>
            <label for="share-link">Link</label>
            <div class="share-row">
              <input id="share-link" ref={field} readOnly value={info.link} onFocus={e => (e.currentTarget as HTMLInputElement).select()} />
              <button class="btn2 pri" onClick={async () => { const ok = await copyText(info.link, field.current); setCopied(ok); showToast(ok ? 'Link copied' : 'Copy failed: select the link and press Ctrl+C'); }}>Copy link</button>
            </div>
            <p class="muted" id="share-state">{copied === true ? 'Copied to the clipboard. ' : copied === false ? 'Could not copy by itself: select the link and press Ctrl+C. ' : ''}{n(info.length)} characters{info.compressed ? '' : ', not compressed (this window cannot compress)'}.</p>
            {info.size === 'long' && <p class="share-note">This link is longer than {n(LINK_SHORT)} characters. Some chat apps and forums cut long links. If the reader sees an error, send the interactive HTML file instead.</p>}
          </>}
          {info && info.size === 'toobig' && <>
            <p class="share-note bad">This circuit is too big for a link: it needs {n(info.length)} characters and the limit is {n(LINK_MAX)}. Two other ways to share it:</p>
            <p><b>Interactive HTML</b>: one file anyone can open in a browser. Attach it to a post or an email.</p>
            <p><b>The .bsc file</b>: the viewer opens it with Open file, and the full app opens it too. Put it on any web host and a link of the form viewer-address#u=file-address opens it in the viewer.</p>
          </>}
          {info?.vendor && info.vendor.names.length > 0 && <p class="share-note">{info.vendor.names.length} part{info.vendor.names.length === 1 ? '' : 's'} use vendor models the viewer does not carry ({info.vendor.names.slice(0, 4).join(', ')}{info.vendor.names.length > 4 ? ', …' : ''}). In the viewer they run as generic devices, or not at all, so results near them are approximate.</p>}
          {miss.length > 0 && <p class="share-note bad">{miss.length === 1 ? 'The sheet' : 'These sheets'} {miss.slice(0, 3).join(', ')} {miss.length === 1 ? 'is a file that was never opened' : 'are files that were never opened'}, so the link does not hold {miss.length === 1 ? 'it' : 'them'}. Open {miss.length === 1 ? 'it' : 'them'} first.</p>}
          <label for="share-base">Viewer address</label>
          <div class="share-row">
            <input id="share-base" defaultValue={placeholder ? '' : base} placeholder="https://your-site.example/view" spellcheck={false} onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); setBaseUrl((e.currentTarget as HTMLInputElement).value); } }} onBlur={e => { const v = (e.currentTarget as HTMLInputElement).value; if (normalizeViewerUrl(v) !== (placeholder ? '' : base)) setBaseUrl(v); }} />
          </div>
          <p class="muted">{placeholder ? 'No viewer address is set yet. ' : ''}Where the viewer is hosted (the ui/dist-viewer folder on any static web host). The links made here start with this address.</p>
        </div>
        <div class="dlg-f">
          <button class="btn2" onClick={saveBsc}>Save .bsc</button>
          <button class={placeholder ? 'btn2 pri' : 'btn2'} onClick={() => { closeDialog(); void exportHtmlWithToast(); }} title="One .html file with the viewer and the circuit inside">Export interactive HTML</button>
          <span class="grow" /><button class="btn2" onClick={closeDialog}>Close</button>
        </div>
      </div>
    </div>
  );
}
