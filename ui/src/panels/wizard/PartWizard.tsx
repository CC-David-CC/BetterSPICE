import { closeDialog } from '@/state/ui';
export function PartWizard() {
  return <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}><div class="dlg" role="dialog" aria-label="New part"><div class="dlg-h"><h2>New part</h2></div></div></div>;
}
