// The start-up kick offer in the Analysis view (oscKickRun.ts): once per circuit, after a transient that sat balanced.
import { kickOffer, acceptKick, dismissKick, setAlwaysKick } from './oscKickRun';
import { analysisKind, analysisResult } from './state';
import { showToast } from '@/state/ui';

export function KickNotice() {
  const o = kickOffer.value;
  if (!o) return null;
  // the kicked run is a transient: it goes to the Transient tab (the offer stays on screen when another tab is picked)
  const kick = () => { const r = acceptKick(); if (r) { analysisKind.value = 'tran'; analysisResult.value = r; } };
  const always = () => { setAlwaysKick(true); kick(); showToast('Oscillators that sit balanced get the kick from now on. Simulate > Always kick oscillators turns it off.', 6000); };
  return (
    <div class="an-notice" role="status" aria-live="polite" data-testid="kick-offer">
      <div><b>{o.words}, so the oscillator would wait for noise.</b>{' '}
        <span class="dock-meta">A few microvolts on one input at t = 0 start it, as noise would in the real circuit. The run without the kick stays on screen until you choose.{o.growing ? ' With the kick it starts slowly: the swing still grows at the stop time.' : ''}</span></div>
      <div class="an-notice-btns">
        <button class="btn2 sm pri" data-testid="kick-it" onClick={kick}>Kick it</button>
        <button class="btn2 sm" data-testid="kick-always" onClick={always}>Always kick oscillators</button>
        <button class="btn2 sm" onClick={dismissKick}>Not now</button>
      </div>
    </div>
  );
}
