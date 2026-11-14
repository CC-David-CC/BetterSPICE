// Calculator commands: Ctrl+Shift+C opens the picker anywhere (also from inside the calculator window), Tools >
// Calculators, and one Ctrl+K palette entry per calculator ("Calculator: Low / high pass filter").
import { register } from '@/shell/commands';
import { dialog } from '@/state/ui';
import { CALCS } from './defs/index';
import { openCalc, openPicker, calcId } from './state';

export function registerCalcCommands() {
  register('tools.calc', 'Calculators…', 'Ctrl+Shift+C', () => openPicker(dialog.peek() === 'calc' ? 'calc' : null), 'Tools/Calculators', { group: 0, after: 'tools.myParts', 
    // ahead of the canvas (its Ctrl+C copy takes Ctrl+Shift+C too) and of the calculator window; the console keeps the key
    // for its own Copy while it has focus
    priority: () => dialog.peek() === 'calc' || !(document.activeElement instanceof Element && document.activeElement.closest('.con-wrap')) });
  register('tools.calcWindow', 'Calculator window', undefined, () => openCalc(calcId.peek()), 'Tools/Calculator window', { group: 0, after: 'tools.calc' });
  for (const d of CALCS) register(`calc.${d.id}`, `Calculator: ${d.title}`, undefined, () => openCalc(d.id));
}
