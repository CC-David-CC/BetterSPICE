// Hooks used by tools/ui-audit (and handy in the dev console): window.__bs.
import { runCommand, allCommands } from './commands';
import { EDITOR_KEYS } from '@/editor/keys';
import { currentSpeed, energyView, energyAverage } from '@/editor/signals';
import * as Energy from '@/state/energy';
import { selection, applyOps, doc, sim, diags, editor } from './adapters';
import { docDiags, openDoc as openStress, probeRequest } from '@/state/circuit';
import * as C from '@/state/circuit';
import * as S from '@/state/sim';
import { openExample } from '@/panels/examples/data';
import { openDoc, probedFromSeries, analysisDoc } from './adapters';
import { loadWasmModule } from '@/engine/wasm';
import { heldNotice } from './heldKeys';
import type { BscProbe } from '@/engine/types';
import { normalizeWires } from '@/editor/docops';
import { agentPresence, logActivity, pushConsole, dialog, viewMode, scopeTab, theme, voltageColours, activity, followAI, showToast, busyNote } from '@/state/ui';
import { dockExtra } from '@/panels/dock-state';
import { openAllCategories } from '@/panels/library/Library';
import { analysisKind, runCurrentAnalysis, setParam as setAnalysisParam, analysisParams, analysisResult, analysisError } from '@/panels/analysis/state';
import type { AnalysisKind } from '@/panels/analysis/types';
import * as AnalysisState from '@/panels/analysis/state';
import { analysisProgress } from '@/panels/analysis/engineRun';
import * as ScopeOpts from '@/panels/scope/scope-options';
import * as Scopes from '@/panels/scope/scopes';
import * as Adapters from './adapters';
import { wiz, patch, empty as emptyWiz } from '@/panels/wizard/state';
import { openModelDialog } from '@/panels/model/ModelDialog';
import { importReport } from '@/panels/import/importer';
import { decoded as logicDecoded } from '@/logic/setup';
import { readDigits } from './readDigits';

function addCtrl() {
  if (!doc.value.parts.some(p => p.id === 'U3'))
    applyOps([{ op: 'add', part: { id: 'U3', type: 'ctrl', at: [30, 24], p: { inputs: 2, outputs: 2, fs: 1e5, bits: 12, vref: 3.3 } } }]);
  selection.value = ['U3'];
}

/** A transmission line (tline / tline_diff) with the given cross section, selected (inspector audit). */
function addTline(type = 'tline', variant = 'microstrip') {
  const id = type === 'tline' ? 'T9' : 'T8';
  if (!doc.value.parts.some(p => p.id === id)) applyOps([{ op: 'add', part: { id, type, variant, at: [30, 30], p: {} } }]);
  selection.value = [id];
}

export function installTestHooks() {
  (window as unknown as { __bs: unknown }).__bs = {
    run: runCommand,
    /** export the netlist straight to a file or download, no dialog (tools/qa) */
    exportNetlistNow: (hier = false) => import('./netlistExport').then(m => m.exportNetlistNow(hier)),
    /** the Energy view's meter, ledger and switches (tools/qa/energy.mjs) */
    energy: { ...Energy, view: energyView, average: energyAverage },
    commands: () => allCommands().map(c => ({ id: c.id, label: c.label, hotkey: c.hotkey ?? '', scope: c.scope ?? 'shell', menu: c.menuPath?.split('/')[0] ?? '' })),
    /** the registry's own command objects, so a QA run can wrap `run` and see which command a key reached (tools/qa/ui-suite) */
    commandObjects: allCommands,
    editorKeys: () => EDITOR_KEYS,
    pause: () => sim.pause(),
    select: (ids: string[]) => { selection.value = ids; },
    openAllCategories,
    addCtrl,
    addTline,
    demoConsole: () => {
      addCtrl();
      for (let i = 0; i < 6; i++) pushConsole('U3', `duty = ${(0.42 + i * 0.01).toFixed(3)}, err = ${(0.31 - i * 0.05).toFixed(3)} V`, 'log', 1e-3 * i);
      pushConsole('U3', "U3 line 4 col 18: variable 'erro' not found", 'error', 6e-3);
      dockExtra.value = 'console';
    },
    toast: (text: string, kind?: 'info' | 'ok' | 'warn' | 'error') => showToast(text, 6000, { kind }),
    /** the busy note of a long open (state/ui.ts whileBusy), set directly for screenshots (a blocked page cannot be shot) */
    busy: (text: string | null) => { busyNote.value = text; },
    demoHeld: () => { heldNotice.value = [{ id: 'file.saveAs', label: 'Save as…', key: 'Ctrl+Shift+S' }]; },
    demoDiags: () => {
      docDiags.value = [
        { severity: 'error', code: 'E_FLOATING_NET', message: 'Net N4 (C1 pin 2, R3 pin 1) has no DC path to ground.', fix: 'Add a resistor to ground or connect C1.', parts: ['C1', 'R3'], at: [[26, 16]] },
        { severity: 'error', code: 'E_SCRIPT', message: "U3 line 4 col 18: variable 'erro' not found", fix: 'Fix the name in the U3 code tab.', parts: ['U3'], at: [] },
        { severity: 'warning', code: 'E_UNCONNECTED_PIN', message: 'LED1 pin 2 (cathode) touches nothing.', fix: 'Draw a wire from LED1 pin 2 or delete the part.', parts: ['LED1'], at: [[61, 9]] },
        { severity: 'error', code: 'E_NEWTON', message: 'Newton did not converge at t = 1.23 ms, dt = 1 ns: D2 had the largest update (V_AK 0.71 V to 3.9 V), then Q1.', fix: 'Add series resistance to D2 or reduce the maximum step.', parts: ['D2'], at: [], time: 1.23e-3 },
      ];
      dockExtra.value = 'diagnostics';
    },
    demoActivity: () => {
      logActivity('user', 'Placed R4 (res)', ['R4']);
      logActivity('ai:claude', 'Set RL to 330 Ω to reduce load current', ['RL']);
      logActivity('ai:claude', 'Raised C1 to 1000 µF to cut ripple on V rect from 1.2 V to 0.6 V peak to peak', ['C1']);
      logActivity('user', 'Ran transient in 42 ms');
      dockExtra.value = 'activity';
    },
    model: (id: string, tab: 'library' | 'quick' | 'advanced') => { selection.value = [id]; openModelDialog(id, tab); },
    importDemo: () => {
      importReport.value = { file: 'power-board.kicad_sch', report: { parts: 14, matched: [{ ref: 'U1', model: 'AP2112K-3.3', pins: '1 = in, 2 = gnd, 3 = en, 5 = out' }, { ref: 'D1', model: '1N4007' }], unmatched: [{ ref: 'J1', reason: 'connector: no simulation model, kept as a net label' }], warnings: ['Hierarchical sheet "MCU" flattened into the root sheet.'] } };
      dialog.value = 'import';
    },
    crossProbe: () => { probeRequest.value = { kind: 'v', at: [57, 4], label: 'V(R3 top)', t: Date.now() }; },
    // screenshot helpers
    openExamplePath: async (file: string) => { await openExample({ path: 'examples/' + file, name: file, category: '', description: '' }, true); },
    openDocJson: (json: unknown, name: string) => openDoc(json as object, name, { newTab: false }),
    warm: (seconds: number, run = true) => {
      sim.pause();
      const t0 = performance.now();
      while (S.time.peek() < seconds && performance.now() - t0 < 12000) S.step(500);
      if (run) sim.play();
      return S.time.peek();
    },
    dock: (tab: 'none' | 'logic' | 'console' | 'diagnostics' | 'activity') => { dockExtra.value = tab; },
    /** what the logic analyzer's decoders read now, whole (the table only renders the rows in view) */
    logicDecoded: () => logicDecoded.peek().map(d => ({ name: d.name, problem: d.problem, anns: d.anns.map(a => ({ track: a.track, kind: a.kind, text: a.text, value: a.value, t0: a.t0, t1: a.t1, err: a.err })) })),
    setAnalysisParam: (k: AnalysisKind, key: string, v: string) => setAnalysisParam(k, key, v),
    firstPartOfType: (types: string[]) => C.doc.peek().parts.find(p => types.includes(p.type))?.id ?? null,
    patchCode: (id: string, after: string, insert: string, initAdd: string) => {
      const p = C.doc.peek().parts.find(x => x.id === id);
      const code = typeof p?.p?.code === 'string' ? p.p.code as string : '';
      if (!code.includes(after)) return false;
      let c = code.replace(after, after + insert);
      if (initAdd) c = c.replace(/fn init\(s\) \{/, m => m + initAdd);
      C.applyOps({ op: 'set', id, key: 'code', value: c }, 'user', { summary: `Added log() to ${id}` });
      return true;
    },
    clickDiag: () => {
      const d = diags.peek().find(x => x.severity === 'error') ?? diags.peek()[0];
      if (!d) return null;
      editor.highlight(d.parts, d.at);
      document.querySelectorAll('.diag-row')[diags.peek().indexOf(d)]?.classList.add('on');
      return d.code;
    },
    aiOps: async () => {
      const ai = 'ai:demo';
      const step = (ms: number) => new Promise(r => setTimeout(r, ms));
      C.select(['RL'], ai); C.moveAiCursor('demo', [36, 10], 'Selecting RL');
      await step(300);
      C.applyOps({ op: 'set', id: 'RL', key: 'r', value: 330 }, ai, { summary: 'Set RL to 330 Ω to reduce the load current' });
      await step(300);
      C.applyOps({ op: 'set', id: 'C1', key: 'c', value: 0.001 }, ai, { summary: 'Raised C1 to 1000 µF to cut the ripple on V rect' });
      await step(300);
      C.applyOps({ op: 'add', part: { type: 'res', id: 'R9', pins: [[44, 20], [48, 20]], p: { r: 1000 } } }, ai, { summary: 'Added R9 as a bleeder resistor' });
      C.moveAiCursor('demo', [46, 20], 'Adding a bleeder resistor across C2');
    },
    sheetDemo: async () => {
      C.select(['C2', 'R3', 'LED1', 'R2']);
      const id = C.createSubcircuitFromSelection('Output stage');
      if (id) await C.openSheet(id);
      return id;
    },
    showImport: (name: string, doc: unknown, report: Record<string, unknown>) => {
      openDoc(doc as object, name.replace(/\.[^.]+$/, '') + '.bsc', { newTab: true });
      importReport.value = { file: name, report };
      dialog.value = 'import';
    },
    presence: () => { agentPresence.value = { name: 'claude', action: 'Raising C1 to 1000 µF to cut the ripple on V rect' }; },
    runAnalysis: async (k: AnalysisKind) => { analysisKind.value = k; await runCurrentAnalysis(); viewMode.value = 'analysis'; },
    setup: (k: AnalysisKind) => { analysisKind.value = k; dialog.value = 'simsetup'; },
    wizState: () => wiz.value,
    /** UI state a QA sweep compares before / after a command (tool, theme, toggles, dock tab, activity count, speed) */
    uiState: () => ({ tool: C.tool.peek(), theme: theme.value, vcolor: voltageColours.value, followAI: followAI.value, scopeTab: scopeTab.value, dock: dockExtra.value, activity: activity.value.length, speed: S.speed.peek(), dots: currentSpeed.peek() }),
    /** The desktop app's cross-probe path without Tauri: a full WASM transient (every net and part current, as the
     *  native run returns) plus the probed traces read from it; the final value of every series by name. */
    probedFinals: async (extra: BscProbe[], stop: number, maxStep: number) => {
      const d = analysisDoc().doc, m = await loadWasmModule();
      const r = m.tran(JSON.stringify(d), stop, maxStep);
      const series = (r.series as { name: string; unit: string; values: ArrayLike<number> }[]).map(s => ({ name: s.name, unit: s.unit, values: Float64Array.from(s.values) }));
      const missing = await probedFromSeries(series, r.t.length, extra, d);
      return { missing: missing.map(x => x.label), final: Object.fromEntries(series.map(s => [s.name, s.values[s.values.length - 1]])) };
    },
    analysis: () => ({ params: analysisParams.value, kind: analysisResult.value?.kind ?? null, error: analysisError.value }),
    /** the Analysis view's state and the shell adapters (tools/qa/analysis.mjs) */
    A: AnalysisState, adapters: Adapters, readDigits,
    /** stand in for a run's progress report (the desktop engine sends one every 250 ms; a browser run of the pool may not) */
    runProgress: (f: number | null) => { analysisProgress.value = f; }, wasm: loadWasmModule, scopeOpts: ScopeOpts, scopes: Scopes,
    /** the live view's start-up kick (state/liveKick.ts): its phase and offer (tools/qa/v1-live-kick.mjs) */
    liveKick: () => import('@/state/liveKick').then(m => ({ phase: m.liveKickPhase(), offer: m.liveKickOffer.peek(), kicks: m.liveKickCount() })),
    agent: (method: string, params: Record<string, unknown> = {}) => import('@/agent/bridge').then(b => b.callAsAgent(method, params as any, 'qa')),
    /** Part Wizard QA: a fresh part of a kind with its default pins, the dialog open at a step; fill; read the state */
    wizStart: async (kind: string, step = 1) => { const m = await import('@/panels/wizard/PartWizard'); const ok = await m.startTemplate(kind); if (ok) { patch({ step }); dialog.value = 'wizard'; } return ok; },
    wizFill: async (opts: { skipCurves?: boolean } = {}) => { const m = await import('@/panels/wizard/PartWizard'); m.fillSample(opts); },
    wizSet: (p: Record<string, unknown>) => patch(p as any),
    wizChecks: async () => { const b = await import('@/panels/wizard/build'); const { templates } = await import('@/panels/wizard/templates'); const t = templates.value.find(x => x.kind === wiz.value.template); return b.runChecks(wiz.value, t); },
    wizBuild: async () => { const b = await import('@/panels/wizard/build'); const { templates } = await import('@/panels/wizard/templates'); const t = templates.value.find(x => x.kind === wiz.value.template); return b.buildBspart(wiz.value, t); },
    wizard: (step: number, template = 'regulator.ldo', pkgName?: string) => {
      // a fresh draft (an earlier edit's part, variant or symbol must not leak into the sample)
      wiz.value = emptyWiz();
      patch({ template, step, identity: { ...wiz.value.identity, mpn: 'AP2112K-3.3TRG1', manufacturer: 'Diodes Incorporated', datasheetFile: 'AP2112.pdf' },
        values: { vout: { min: '3.25', typ: '3.3', max: '3.35', page: '4' }, vdo: { typ: '250m', max: '400m', page: '4' }, iout_max: { max: '600m' }, iq: { typ: '55u', max: '80u' }, vin: { min: '3.7', max: '6' }, cout_min: { min: '1u' } },
        pkg: { name: 'SOT-23-5', mounting: 'smd', pins: [{ number: '1', name: 'VIN', function: 'in' }, { number: '2', name: 'GND', function: 'gnd' }, { number: '3', name: 'EN', function: 'en' }, { number: '4', name: 'NC', function: 'nc' }, { number: '5', name: 'VOUT', function: 'out' }] } });
      if (pkgName !== undefined) patch({ pkg: { ...wiz.value.pkg, name: pkgName } });
      dialog.value = 'wizard';
    },
  };
}

/** ?stress=N loads AG4's RC-ladder stress circuit (same as editor/dev.tsx) for performance checks. */
export async function loadStressDoc() {
  const n = Number(new URLSearchParams(location.search).get('stress'));
  if (!n) return;
  const parts: any[] = [], wires: [number, number, number, number][] = [];
  const perRow = 16, pitch = 6, rows = Math.ceil(n / 2 / perRow);
  parts.push({ id: 'V1', type: 'vsin', pins: [[0, 0], [0, 4]], p: { amp: 10, freq: 50 } }, { id: 'GND1', type: 'gnd', pins: [[0, 4]] });
  wires.push([0, 0, 2, 0], [0, 4, 1, 4]);
  let k = 0;
  for (let r = 0; r < rows; r++) {
    const y = r * 9;
    if (r) wires.push([2, y - 9, 2, y], [1, y - 5, 1, y + 4]);
    wires.push([2, y, 4, y], [1, y + 4, 4, y + 4]);
    for (let c = 0; c < perRow && k < n; c++) {
      const x = 4 + c * pitch;
      parts.push({ id: 'R' + (++k), type: 'res', pins: [[x, y], [x + 4, y]], p: { r: 100 + k } });
      parts.push({ id: 'C' + (++k), type: 'cap', pins: [[x + 4, y], [x + 4, y + 4]], p: { c: 1e-6 } });
      wires.push([x + 4, y, x + pitch, y], [x, y + 4, x + pitch, y + 4]);
    }
  }
  const d: any = { bsc: 1, name: 'stress', sim: { dt: 50e-6, speed: 0.01, vRange: 10 }, parts, wires, labels: [], probes: [{ label: 'V in', kind: 'v', at: [0, 0] }, { label: 'V C2', kind: 'v', at: [8, 4] }] };
  d.wires = normalizeWires(d);
  openStress(d);
}
