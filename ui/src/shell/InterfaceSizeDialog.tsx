// View > Interface size…: one slider (90 to 150 %, steps of 10) for the size of the whole interface, desktop and web.
// The size is applied when the slider is let go (or on each arrow key): applied while dragging, the dialog itself would
// grow under the pointer. The backdrop stays clear so the new size can be judged on the whole window.
import { useEffect, useRef, useState } from 'preact/hooks';
import { closeDialog } from '@/state/ui';
import { STEPS, interfaceSize, appliedSize, setInterfaceSize, clampStep, type Step } from './interfaceSize';

const LO = STEPS[0], HI = STEPS[STEPS.length - 1];

export function InterfaceSizeDialog() {
  const saved = interfaceSize.value, applied = appliedSize.value;
  // the value under the thumb while it is dragged (shown in the readout, applied on release)
  const [drag, setDrag] = useState<Step | null>(null);
  const shown = drag ?? saved;
  const pick = (v: unknown) => { setDrag(null); setInterfaceSize(clampStep(v)); };
  // the native 'change' event (the button let go, or an arrow key): the app's JSX layer turns an onChange on an input into
  // onInput, which would apply every step of a drag
  const range = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = range.current!;
    const on = () => pick(Number(el.value));
    el.addEventListener('change', on);
    return () => el.removeEventListener('change', on);
  }, []);
  return (
    <div class="backdrop clear" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg uisize" role="dialog" aria-label="Interface size">
        <div class="dlg-h"><h2>Interface size</h2><span class="x">Esc to close</span></div>
        <div class="about-b">
          <p class="uisize-lead">Text and controls in every panel, menu and dialog. The schematic and the plots keep their own zoom (mouse wheel).</p>
          <div class="uisize-row">
            <span class="uisize-end">{LO} %</span>
            <input ref={range} type="range" class="uisize-range" aria-label="Interface size" min={LO} max={HI} step={10} value={shown}
              data-testid="uisize-range" onInput={e => setDrag(clampStep(Number((e.currentTarget as HTMLInputElement).value)))} />
            <span class="uisize-end">{HI} %</span>
            <b class="uisize-val" aria-live="polite" data-testid="uisize-val">{shown} %</b>
          </div>
          {drag === null && applied < saved && <p class="uisize-warn" data-testid="uisize-warn">This window is too small for {saved} %: it shows {applied} %. A larger window brings {saved} % back.</p>}
        </div>
        <div class="dlg-f">
          <button class="btn2" data-testid="uisize-reset" disabled={saved === 100 && drag === null} onClick={() => pick(100)}>Reset to 100 %</button>
          <span class="grow" />
          <button class="btn2 pri" onClick={closeDialog}>Close</button>
        </div>
      </div>
    </div>
  );
}
