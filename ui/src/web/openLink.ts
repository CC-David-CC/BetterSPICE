// Web app only (IS_WEB_APP): opens a share link in the full editor. A short link (app.bspicesim.com/s/<id>) arrives as
// /#s=<id> and a long one as /#c=<circuit>. Both open the circuit in a new tab; the address is then cleaned so a reload
// does not open it twice.
import { decodeDoc, ShareError } from '@/share/codec';
import { openDoc } from '@/shell/adapters';
import { showToast } from '@/state/ui';
import { sessionStarted } from '@/state/session';
import { fetchShortLink, parseWebHash, ShortLinkError } from './shortLink';

export async function openFromAddress(): Promise<void> {
  const h = parseWebHash(location.hash);
  if (!h) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const text = h.kind === 's' ? await fetchShortLink(h.value) : h.value;
    const doc = await decodeDoc(text) as { name?: string };
    if (!openDoc(doc, `${doc.name || 'shared circuit'}.bsc`, { newTab: true })) throw new ShareError('The circuit could not be opened. The Diagnostics tab says why.');
    showToast(`Opened the shared circuit ${doc.name || ''}`.trim(), 4000, { kind: 'ok' });
  } catch (e) {
    const m = e instanceof ShareError || e instanceof ShortLinkError ? e.message : `The shared circuit could not be opened: ${e instanceof Error ? e.message : String(e)}`;
    showToast(m, 9000, { kind: 'error' });
  }
}

/** After the start-up session (last time's tabs) is back, so the shared circuit is the tab on top. Automated runs do not
 *  start a session, so the wait ends by itself. */
export function startOpenLinks() {
  const first = () => {
    const t0 = Date.now();
    const tick = () => {
      if (sessionStarted() || Date.now() - t0 > 4000) setTimeout(() => void openFromAddress(), 300);
      else setTimeout(tick, 100);
    };
    tick();
  };
  first();
  window.addEventListener('hashchange', () => void openFromAddress());
}
