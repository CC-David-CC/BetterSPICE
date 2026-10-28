// Where a run's results appear (QL-08): every way of starting an analysis (F5, Ctrl+F5, F9, Run in Simulation setup)
// shows them the same way. From the Schematic view the window splits; Split and Analysis stay as they are (F9 used to
// throw away the schematic pane of Split, and Run in the setup jumped to the full Analysis view).
import { effect } from '@preact/signals';
import { viewMode } from '@/state/ui';
import * as C from '@/state/circuit';

const G = 20;

/** Show the results of a run that is starting: Schematic -> Split, any other view kept. */
export function revealResults() {
  if (viewMode.peek() !== 'schematic') return;
  viewMode.value = 'split';
}

// any way into Split (a run, Ctrl+3, the view switch, an agent) halves the schematic pane
let lastMode = viewMode.peek();
effect(() => { const m = viewMode.value; if (m === 'split' && lastMode === 'schematic') refitIfCut(); lastMode = m; });

/** After the schematic pane shrank (entering Split), fit the sheet when parts now lie outside it: half the circuit
 *  was off screen. A sheet that still fits keeps its zoom (the fit never zooms in past its cap either). */
export function refitIfCut() {
  // two frames: the grid changes, then the canvas measures its new size
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const { w, h } = C.viewport.peek(), v = C.view.peek(), s = G * v.zoom;
    if (!w || !h) return;
    const out = C.doc.peek().parts.some(p => p.pins.some(([x, y]) => {
      const sx = (x - v.cx) * s + w / 2, sy = (y - v.cy) * s + h / 2;
      return sx < 0 || sy < 0 || sx > w || sy > h;
    }));
    if (out) C.viewFit();
  }));
}
