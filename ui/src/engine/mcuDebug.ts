// The MCU debugger on the UI thread: the latest state of each MCU's program (variables, pins, where it stopped) as
// the live core reports it (engine/live/core.ts, mcuDebugCore.ts). The Code tab (panels/inspector/McuDebug.tsx)
// sends the commands; a program that stops selects its MCU, opens its Code tab and says so in the Console.
import { signal, batch } from '@preact/signals';
import { doc, select } from '@/state/circuit';
import { pushConsole } from '@/state/ui';
import type { DbgMsg, DbgState } from './mcuDebugTypes';

/** Latest debugger state per MCU part id (engine ids). */
export const dbgStates = signal<Record<string, DbgState>>({});
/** The program that holds the circuit: its MCU, line and thread. */
export const dbgHalt = signal<{ part: string; line: number; thread: string; t: number; why: string } | null>(null);
/** The MCU whose Step runs the circuit on to the next statement (across a wait). */
export const dbgStepping = signal<string | null>(null);
/** A word from the debugger for one MCU (no next statement yet, an engine without a debugger). */
export const dbgNote = signal<{ part: string; text: string } | null>(null);
/** Ask the Inspector to show the Code tab of this part (a program stopped there). */
export const codeTabRequest = signal<{ id: string; n: number; t: number } | null>(null);
let reqN = 0;

/** Time in the words of the Console: ms below 1 s. */
function when(t: number): string {
  return t < 1 ? `${(t * 1e3).toFixed(3)} ms` : `${t.toFixed(4)} s`;
}

/** A message from the live core (a command's answer, or a program that stopped on its own). */
export function onDebugMsg(m: DbgMsg) {
  batch(() => {
    const st = m.state;
    if (st) dbgStates.value = { ...dbgStates.peek(), [m.part]: st };
    if (m.stepping) dbgStepping.value = m.part;
    else if (dbgStepping.peek() === m.part || (st?.halted && dbgStepping.peek())) dbgStepping.value = null;
    if (m.note === 'none') dbgNote.value = { part: m.part, text: 'No next statement yet: the program waits for a time, a pin or a byte. Press Step again, or Continue.' };
    else if (m.note === 'error') dbgNote.value = { part: m.part, text: m.error || 'The live engine cannot debug this part.' };
    else if (st && dbgNote.peek()?.part === m.part) dbgNote.value = null;
    if (st?.halted && st.line != null) {
      dbgHalt.value = { part: m.part, line: st.line, thread: st.thread ?? 'main', t: st.t, why: st.why ?? 'breakpoint' };
      if (m.halt) {
        // the stop is news: show where (the MCU selected, its Code tab open) and note it in the Console
        const view = doc.peek().parts.find(p => p.id === m.part || m.part.endsWith('/' + p.id));
        if (view) { select([view.id]); codeTabRequest.value = { id: view.id, n: ++reqN, t: Date.now() }; }
        const why = st.why === 'breakpoint' ? 'breakpoint' : st.why === 'pause' ? 'paused' : 'step';
        pushConsole(m.part, `${m.part} paused at line ${st.line} (${why}, ${st.thread ?? 'main'}) at ${when(st.t)}`, 'log', st.t);
      }
    } else if (st && dbgHalt.peek()?.part === m.part) dbgHalt.value = null;
  });
}

/** A new circuit (load): nothing is halted, no state is current. */
export function debugReset() {
  batch(() => { dbgStates.value = {}; dbgHalt.value = null; dbgStepping.value = null; dbgNote.value = null; });
}
