// The report being made (File > Generate report), for the progress panel. A report that runs its analyses can take
// minutes, and before 0.3.1 the dialog closed and nothing showed until the Save dialog (or never, it seemed).
import { signal } from '@preact/signals';
import * as D from '@/agent/desktop';

export interface ReportRun {
  startedAt: number; elapsedMs: number;
  /** the step in words; `step` of `steps` (0 when not known yet) */
  stage: string; step: number; steps: number;
  /** runs done in the step (tolerance runs, step values) and how many it has, 0 when the step is one run */
  runsDone: number; runs: number;
  /** 0..1 over the whole report, null when the builder does not say (a plain browser) */
  fraction: number | null;
  cancelling: boolean;
  /** the report is ready and the Save dialog is open */
  saving: boolean;
}
export const reportRun = signal<ReportRun | null>(null);

interface NativeProgress { busy: boolean; stage: string; step: number; steps: number; runsDone: number; runs: number; fraction: number; cancelling: boolean; planned?: boolean }

/** Show the panel and keep it current until `stop` is called. `native`: poll the desktop builder's progress. */
export function trackReport(native: boolean, stage: string): () => void {
  const startedAt = Date.now();
  reportRun.value = { startedAt, elapsedMs: 0, stage, step: 0, steps: 0, runsDone: 0, runs: 0, fraction: native ? 0 : null, cancelling: false, saving: false };
  let polling = false;
  const timer = setInterval(async () => {
    const cur = reportRun.peek();
    // the clock stops when the report is ready: the Save dialog waits for the user, not for the report
    if (!cur || polling || cur.saving) return;
    let next: ReportRun = { ...cur, elapsedMs: Date.now() - startedAt };
    if (native && !cur.saving) {
      polling = true;
      try {
        const p = await D.tauriInvoke<NativeProgress>('report_progress');
        if (p.busy) next = { ...next, stage: p.stage || next.stage, step: p.step, steps: p.steps, runsDone: p.runsDone, runs: p.runs, fraction: p.planned === false ? null : p.fraction, cancelling: p.cancelling || cur.cancelling };
      } catch { /* an older desktop build without report_progress: elapsed time only */ next.fraction = null; }
      polling = false;
    }
    if (reportRun.peek()) reportRun.value = next;
  }, 250);
  return () => { clearInterval(timer); reportRun.value = null; };
}

/** The report is built: the panel says the Save dialog is open. */
export function reportSaving() {
  const cur = reportRun.peek();
  if (cur) reportRun.value = { ...cur, saving: true, fraction: 1, stage: 'Choose where to save it in the Save dialog.' };
}

/** Cancel: the builder stops at its next step or tolerance run. */
export async function cancelReport() {
  const cur = reportRun.peek();
  if (!cur || cur.saving) return;
  reportRun.value = { ...cur, cancelling: true };
  try { await D.tauriInvoke<boolean>('report_cancel'); } catch { /* a browser report runs two analyses and cannot be stopped */ }
}
