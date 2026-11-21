// The first-run note about the update check (privacy, docs/PRIVACY.md): what the app asks, and the switch to turn it off.
// Shown on the Welcome card of the desktop window only; the same switch is Help > Check for updates automatically.
import { isDesktop } from '@/agent/desktop';
import { isBrowserMode } from '@/shell/browserMode';
import { autoCheck, setAutoCheck } from './Updates';

export function UpdateNote() {
  if (!isDesktop() || isBrowserMode()) return null;
  return (
    <div class="tut-privacy" data-testid="update-note">
      <label><input type="checkbox" checked={autoCheck.value} onChange={e => setAutoCheck((e.currentTarget as HTMLInputElement).checked)} /> Check for updates automatically</label>
      <span class="muted"> At most once a day, BetterSPICE reads a signed file on bspicesim.com that names the newest version. If that site does not answer, it asks GitHub instead. The request carries no circuit, file or personal data, only the program name BetterSPICE-Update. Nothing else leaves this PC. Change it any time in Help.</span>
    </div>
  );
}
