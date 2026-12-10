// Guided tours: Help > Quick intro, Help > Full tour, the first-open welcome and the hook for the automated proof.
import { register } from '@/shell/commands';
import { mountTutorial } from './Tutorial';
import { maybeWelcome, startQuick, startFull, openChapters, pos, chooser, saved, exit, resetSaved, curStep, tryState, askLeave, goto } from './store';
import { practiceTab } from './practice';

/** the tours are on screen (a step, the welcome or the chapter list) */
export const tourActive = () => !!pos.peek() || !!chooser.peek();

export function registerTutorialCommands() {
  // group -1: the two tours come first in Help, before the manual and the shortcuts
  register('help.tour.quick', 'Quick intro tour (2 minutes)', undefined, () => { if (pos.peek() || chooser.peek()) exit(); void startQuick(); }, 'Help/Quick intro', { group: -1 });
  register('help.tour.full', 'Full tour', undefined, () => { if (pos.peek() || chooser.peek()) exit(); openChapters(); }, 'Help/Full tour', { group: -1, after: 'help.tour.quick' });
}

/**
 * Installed once by the app. The welcome shows on the first open of an install, and only then (`bs.tour` in localStorage).
 * Automated runs (?e2e, WebDriver) never get it unless the address says ?tour=first, so no other test meets a dialog.
 */
export function installTutorial() {
  registerTutorialCommands();
  mountTutorial();
  const q = new URLSearchParams(location.search);
  const automated = navigator.webdriver || q.has('e2e');
  (window as unknown as { __bsTour: unknown }).__bsTour = {
    state: () => ({ pos: pos.peek(), chooser: chooser.peek(), saved: saved.peek(), practice: practiceTab(), step: curStep()?.id ?? null, tryState: tryState.peek(), asking: askLeave.peek() }),
    quick: () => startQuick(), at: async (kind: 'quick' | 'full', ch: number, i: number) => { if (kind === 'quick') { await startQuick(); if (i) await goto({ kind: 'quick', ch: 0, i }); } else await startFull(ch, i); }, chapters: () => openChapters(), exit: () => exit(), reset: () => resetSaved(), welcome: () => maybeWelcome(),
  };
  if (automated && q.get('tour') !== 'first') return;
  // the app framed in a site page (?embed, see state/startGate.ts): the page's circuit shows, no Welcome over it
  if (q.has('embed') && q.get('tour') !== 'first') return;
  // after the window has settled (library, canvas); a second look in case the first open was busy
  setTimeout(() => { maybeWelcome(); }, 900);
}
