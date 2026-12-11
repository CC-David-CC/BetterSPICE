// The Derating tab of the Analysis view, full width: runs the derating backend on the open circuit (desktop command
// derate_circuit, the same rows as `bspice derate`) and shows them in DerateResultView.
import { signal } from '@preact/signals';
import * as C from '../../state/circuit';
import { isDesktop } from '../../agent/desktop';
import { engineInputDoc } from '../../agent/bridge';
import { DerateResultView } from './DerateResult';
import type { DerateResult } from './derate';

/** The Derating tab is showing (the analysis kinds' tabs clear it). */
export const derateOpen = signal(false);
const result = signal<DerateResult | null>(null);
const busy = signal(false);
const error = signal<string | null>(null);

const errText = (e: unknown): string => {
  if (Array.isArray(e)) return e.map((d: any) => d?.message ?? String(d)).join(' ');
  return String(e);
};

export async function runDerate(): Promise<void> {
  if (!isDesktop()) { error.value = 'Derating runs in the desktop app.'; return; }
  busy.value = true; error.value = null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    result.value = await invoke<DerateResult>('derate_circuit', { json: JSON.stringify(engineInputDoc()), path: C.filePath.peek() ?? undefined, params: { limit: 80 } });
  } catch (e) {
    error.value = errText(e);
  } finally {
    busy.value = false;
  }
}

export function DerateTab() {
  const r = result.value;
  const title = (C.filePath.value ?? 'untitled.bsc').split(/[\/]/).pop() ?? '';
  return (
    <div class="an-body der-full">
      {error.value && <div class="an-empty" role="alert"><b>{error.value}</b></div>}
      {!r && !error.value && (
        <div class="an-empty" role="status">
          <b>{busy.value ? 'Running derating' : 'No derating result yet'}</b>
          {!busy.value && <span><button class="btn2 sm pri" onClick={runDerate}>Run derating</button></span>}
        </div>
      )}
      {r && <DerateResultView result={r} title={title} />}
    </div>
  );
}
