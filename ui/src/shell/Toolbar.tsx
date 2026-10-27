// Toolbar: all groups from the approved design. Low-priority groups fold into a "More" menu when the window is narrow,
// so nothing is ever clipped.
import { computed, signal } from '@preact/signals';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { activeTool, openMenu } from '@/state/ui';
import { getCommand, runCommand, commandsVersion, type Command } from './commands';
import { Icon } from './icons';
import { running, speed, simTime, dt, sim } from './adapters';
import { currentSpeed, setCurrentSpeed } from '@/editor/signals';
import { fitCurrentSpeed } from './currentSpeed';
import { eng, parseEng } from './format';
import { EngInput } from './EngInput';
import { haltReason } from './CanvasSlot';
import { MenuItems } from './MenuBar';
import { analysisParams, setParam, analysisBusy, runStatus, cancelAnalysis } from '@/panels/analysis/state';
const SIMBTN_W = { width: '9.6em', justifyContent: 'center' };

function TB({ cmd, icon, on }: { cmd: string; icon: string; on?: boolean }) {
  const c = getCommand(cmd);
  const dis = c?.enabled ? !c.enabled() : false;
  const title = c ? c.label + (c.hotkey ? ` (${c.hotkey.split(' / ')[0]})` : '') : cmd;
  return <button class={'tb' + (on ? ' on' : '')} title={title} aria-label={c?.label ?? cmd} disabled={dis} onClick={() => runCommand(cmd)}><Icon name={icon} /></button>;
}

interface Group { id: string; prio: number; cmds: string[]; render: () => ComponentChildren; cls?: string }

const simTimeText = computed(() => eng(simTime.value, 's', 4));
const dtText = computed(() => eng(dt.value, 's'));
/** Timebase (simulated seconds per real second): 1 ps/s ... 10 s/s. The slider spans 1 ... 1000 of the chosen unit. */
const TB_UNITS: [string, number][] = [['ps', 1e-12], ['ns', 1e-9], ['µs', 1e-6], ['ms', 1e-3], ['s', 1]];
const TB_MIN = 1e-12, TB_MAX = 10;
/** the unit a timebase reads best in (1 ... 999 of it) */
function tbUnitFor(v: number): number {
  let u = TB_UNITS[0][1];
  for (const [, m] of TB_UNITS) if (v >= m * 0.9995) u = m;
  return u;
}
/** unit picked in the selector (or by typing a value with a prefix); kept while the timebase stays within 1 ... 1000 of it */
const tbPick = signal<number | null>(null);
const tbUnit = computed(() => {
  const v = speed.value, u = tbPick.value;
  return u !== null && v >= u * 0.9995 && v <= u * 1000.5 ? u : tbUnitFor(v);
});
const tbName = (u: number) => TB_UNITS.find(x => x[1] === u)?.[0] ?? 's';
/** clean float noise: 2e-9 stays 2e-9, not 2.0000000000000003e-9 */
const tbClean = (v: number) => Math.max(TB_MIN, Math.min(TB_MAX, Number(v.toPrecision(4))));
/** slider position (log10 of the value in the unit, 0 ... 3) -> value in the unit, snapped to 1 / 2 / 5 near each decade */
function snapMant(lg: number): number {
  const v = Math.pow(10, lg), dec = Math.pow(10, Math.floor(lg + 1e-9));
  for (const m of [1, 2, 5, 10]) if (Math.abs(v - m * dec) / (m * dec) < 0.04) return m * dec;
  return Number(v.toPrecision(2));
}
function setTimebase(v: number, unit?: number) {
  if (!(v > 0)) return;
  if (unit !== undefined) tbPick.value = unit;
  sim.setSpeed(tbClean(v));
}
/** "20" = 20 of the selected unit; "20n", "20 ns", "1e-8", "2m" are absolute and switch the unit */
function commitTimebase(text: string) {
  const t = text.replace(/\s+/g, '').replace(/\/s$/, '');
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(t)) { setTimebase(Number(t) * tbUnit.peek()); return; }
  const x = parseEng(t);
  if (x > 0) setTimebase(x, tbUnitFor(Math.max(TB_MIN, Math.min(TB_MAX, x))));
}

function TimebaseInput() {
  const [edit, setEdit] = useState<string | null>(null);
  const cancelled = useRef(false);
  const u = tbUnit.value;
  const idle = String(Number((speed.value / u).toPrecision(4)));
  const shown = edit ?? idle;
  return <input class="simfield speed-in" aria-label="Simulated time per real second" value={shown} spellcheck={false}
    title="Type a value in the selected unit (20), or with a unit to switch to it (500 ps, 2 µ, 10m)"
    onFocus={e => { cancelled.current = false; setEdit(shown); (e.currentTarget as HTMLInputElement).select(); }}
    onInput={e => setEdit((e.currentTarget as HTMLInputElement).value)}
    onBlur={() => { const text = edit; setEdit(null); if (cancelled.current) { cancelled.current = false; return; } if (text !== null && text.trim() && text.trim() !== idle) commitTimebase(text); }}
    onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); if (e.key === 'Escape') { cancelled.current = true; setEdit(null); (e.currentTarget as HTMLInputElement).blur(); } e.stopPropagation(); }} />;
}

function Timebase() {
  const u = tbUnit.value, hi = Math.log10(Math.min(1000, TB_MAX / u));
  return (
    <div class="speedgrp" role="group" aria-label="Simulation speed" title="Timebase: simulated time per real second (drag within the unit, pick the unit, or type a value)">
      <small>Timebase</small>
      <input type="range" class="speed-range" aria-label="Timebase slider" min={0} max={hi} step={0.005}
        value={Math.log10(speed.value / u)} onInput={e => setTimebase(snapMant(Number((e.currentTarget as HTMLInputElement).value)) * u, u)} />
      <TimebaseInput />
      <select class="simfield speed-unitsel" aria-label="Timebase unit" value={String(u)}
        onChange={e => { const nu = Number((e.currentTarget as HTMLSelectElement).value); setTimebase(Math.min(1000 * nu, Math.max(nu, (speed.peek() / u) * nu)), nu); }}>
        {TB_UNITS.map(([name, m]) => <option key={name} value={String(m)}>{name}</option>)}
      </select>
      <span class="speed-unit">/s</span>
    </div>
  );
}

function stepLabel(): string {
  const p = analysisParams.value.step;
  const n = (p.values || '').split(',').filter(s => s.trim()).length;
  return `${(p.param || '').split('.')[0]} ×${n}`;
}
function acLabel(): string {
  const p = analysisParams.value.ac;
  return `${eng(parseEng(p.fStart), 'Hz')}–${eng(parseEng(p.fStop), 'Hz')}`;
}

const GROUPS: Group[] = [
  { id: 'file', prio: 7, cmds: ['file.new', 'file.open', 'file.save', 'file.import'], render: () => <><TB cmd="file.new" icon="new" /><TB cmd="file.open" icon="open" /><TB cmd="file.save" icon="save" /><TB cmd="file.import" icon="import" /></> },
  { id: 'undo', prio: 9.8, cmds: ['edit.undo', 'edit.redo'], render: () => <><TB cmd="edit.undo" icon="undo" /><TB cmd="edit.redo" icon="redo" /></> },
  { id: 'clip', prio: 4, cmds: ['edit.cut', 'edit.copy', 'edit.paste'], render: () => <><TB cmd="edit.cut" icon="cut" /><TB cmd="edit.copy" icon="copy" /><TB cmd="edit.paste" icon="paste" /></> },
  { id: 'xform', prio: 5, cmds: ['edit.rotate', 'edit.mirror', 'edit.delete'], render: () => <><TB cmd="edit.rotate" icon="rotate" /><TB cmd="edit.mirror" icon="mirror" /><TB cmd="edit.delete" icon="del" /></> },
  { id: 'zoom', prio: 3, cmds: ['view.zoomIn', 'view.zoomOut', 'view.fit'], render: () => <><TB cmd="view.zoomIn" icon="zin" /><TB cmd="view.zoomOut" icon="zout" /><TB cmd="view.fit" icon="fit" /></> },
  // Select, Wire and Probe never fold (prio Infinity): without them the canvas cannot be used from the toolbar
  { id: 'draw', prio: Infinity, cmds: ['tool.select', 'tool.wire', 'tool.probe'], render: () => <>
    <TB cmd="tool.select" icon="select" on={activeTool.value === 'select'} /><TB cmd="tool.wire" icon="wire" on={activeTool.value === 'wire'} />
    <TB cmd="tool.probe" icon="probe" on={activeTool.value === 'probe'} /></> },
  { id: 'draw2', prio: 8, cmds: ['tool.bus', 'tool.gnd', 'tool.power'], render: () => <>
    <TB cmd="tool.bus" icon="bus" on={activeTool.value === 'bus'} /><TB cmd="tool.gnd" icon="gnd" />
    <TB cmd="tool.power" icon="power" on={activeTool.value === 'power'} /></> },
  { id: 'nets', prio: 3.5, cmds: ['tool.label', 'tool.global', 'tool.port', 'tool.busEntry'], render: () => <>
    <TB cmd="tool.label" icon="label" on={activeTool.value === 'label'} /><TB cmd="tool.global" icon="global" on={activeTool.value === 'global'} />
    <TB cmd="tool.port" icon="port" on={activeTool.value === 'port'} /><TB cmd="tool.busEntry" icon="busEntry" on={activeTool.value === 'busEntry'} /></> },
  { id: 'graphics', prio: 2.5, cmds: ['tool.text', 'tool.line', 'tool.rect', 'tool.circle'], render: () => <>
    <TB cmd="tool.text" icon="text" /><TB cmd="tool.line" icon="line" /><TB cmd="tool.rect" icon="rect" /><TB cmd="tool.circle" icon="circle" /></> },
  { id: 'run', prio: 11, cls: 'wide', cmds: ['sim.toggle', 'sim.step', 'sim.reset'], render: () => <>
    {haltReason.value
      ? <button class="run halt" aria-label={`Halted on ${haltReason.value}: open Diagnostics`} title={`The engine stopped on ${haltReason.value}: open Diagnostics`} onClick={() => runCommand('view.diagnostics')}>
          <Icon name="close" size={16} />Halted</button>
      : <button class="run" aria-label="Run or pause the live simulation (Space)" title="Live simulation: runs as you edit. Run or pause (Space)" onClick={() => runCommand('sim.toggle')}>
          <Icon name={running.value ? 'pause' : 'play'} size={16} />{running.value ? 'Pause' : 'Run'}</button>}
    <TB cmd="sim.step" icon="step" /><TB cmd="sim.reset" icon="reset" />
    <div class="read"><small>Sim time</small><span class="figure">{simTimeText}</span></div></> },
  { id: 'speed', prio: 9.5, cls: 'wide', cmds: ['sim.speed1000', 'sim.speed100', 'sim.speed10', 'sim.speed1'], render: () => <Timebase /> },
  { id: 'dots', prio: 6, cls: 'wide', cmds: ['view.currentFaster', 'view.currentSlower', 'view.currentFit', 'view.currentReset'], render: () => (
    <div class="speedgrp" role="group" aria-label="Current dot speed" title="How fast the current dots move (display only; the simulation is unchanged)">
      <small>Current</small>
      <input type="range" class="speed-range short" aria-label="Current dot speed slider" min={-2} max={2} step={0.02}
        value={Math.log10(currentSpeed.value)} onInput={e => { const lg = Number((e.currentTarget as HTMLInputElement).value); setCurrentSpeed(Math.abs(lg) < 0.04 ? 1 : Number(Math.pow(10, lg).toPrecision(2))); }}
        onDblClick={() => setCurrentSpeed(1)} />
      <span class="speed-val">{currentSpeed.value >= 10 ? Math.round(currentSpeed.value) : currentSpeed.value.toPrecision(2)}×</span>
      <button class="mini-btn" title="Fit the dot speed to the selected parts (or the whole circuit): pick a part to study its current" onClick={fitCurrentSpeed}>Fit</button>
    </div>) },
  { id: 'dt', prio: 2, cmds: [], render: () => <div class="read" style={{ minWidth: '76px' }}><small>Timestep</small><span class="figure">{dtText}</span></div> },
  { id: 'simulate', prio: 10, cmds: ['sim.simulate', 'sim.setup'], render: () => {
    const p = analysisParams.value.tran;
    return <div class="simgrp">
      <span class="simlab">Simulate for</span>
      <EngInput class="simfield" label="Simulate for" unit="s" value={p.stop} onChange={v => setParam('tran', 'stop', v)} />
      <span class="simlab">max step</span>
      <EngInput class="simfield" label="Maximum step" unit="s" value={p.maxStep} onChange={v => setParam('tran', 'maxStep', v)} />
      {analysisBusy.value
        // one width running or idle (QL-26): the toolbar does not shift when a run starts
        ? <button class="simbtn busy" style={SIMBTN_W} title={`A simulation is running (${((runStatus.value?.elapsedMs ?? 0) / 1000).toFixed(0)} s): click to cancel it`} onClick={cancelAnalysis}>
            <span class="simspin" />{runStatus.value?.percent != null ? `${runStatus.value.percent.toFixed(0)} %` : `${((runStatus.value?.elapsedMs ?? 0) / 1000).toFixed(0)} s`} · Cancel
          </button>
        : <button class="simbtn" style={SIMBTN_W} title="Simulate: an accurate transient run for the Analysis view (F5)" onClick={() => runCommand('sim.simulate')}><Icon name="simgo" size={16} />Simulate <kbd>F5</kbd></button>}
    </div>;
  } },
  { id: 'ac', prio: 1, cmds: ['analysis.ac'], render: () => <button class="anbtn" title="AC sweep setup (F7)" onClick={() => runCommand('analysis.ac')}><code>.ac</code>{acLabel()}</button> },
  { id: 'step', prio: 0, cls: 'last', cmds: ['analysis.step'], render: () => <button class="anbtn" title="Parameter step setup (Shift+F7)" onClick={() => runCommand('analysis.step')}><code>.step</code>{stepLabel()}</button> },
];

export function Toolbar() {
  commandsVersion.value;
  const row = useRef<HTMLDivElement>(null);
  const widths = useRef<Record<string, number>>({});
  const [hidden, setHidden] = useState<string[]>([]);

  useLayoutEffect(() => {
    const el = row.current!;
    const fit = () => {
      for (const g of el.querySelectorAll<HTMLElement>('[data-group]')) widths.current[g.dataset.group!] = g.offsetWidth;
      const avail = el.clientWidth - 46;
      const total = GROUPS.reduce((s, g) => s + (widths.current[g.id] ?? 0), 0);
      if (total <= el.clientWidth) { if (hidden.length) setHidden([]); return; }
      const byPrio = [...GROUPS].sort((a, b) => a.prio - b.prio);
      let sum = total; let h: string[] = [];
      for (const g of byPrio) { if (sum <= avail || g.prio === Infinity) break; sum -= widths.current[g.id] ?? 0; h.push(g.id); }
      // back-fill: hiding a wide group can leave room for smaller, more important ones hidden before it
      for (const g of [...byPrio].reverse()) {
        const w = widths.current[g.id] ?? 0;
        if (h.includes(g.id) && sum + w <= avail) { sum += w; h = h.filter(x => x !== g.id); }
      }
      h = GROUPS.filter(g => h.includes(g.id)).map(g => g.id);
      if (h.join() !== hidden.join()) setHidden(h);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hidden]);

  const hiddenCmds: Command[] = GROUPS.filter(g => hidden.includes(g.id)).flatMap((g, gi) =>
    g.cmds.map(id => getCommand(id)).filter((c): c is Command => !!c).map(c => ({ ...c, group: gi })));
  const moreOpen = openMenu.value === '__toolmore';

  return (
    <div class="tool" role="toolbar" aria-label="Tools">
      <div class="tool-row" ref={row}>
        {GROUPS.map(g => hidden.includes(g.id) ? null : <div key={g.id} class={'tg ' + (g.cls ?? '')} data-group={g.id}>{g.render()}</div>)}
      </div>
      {hidden.length > 0 && (
        <div class="tool-more">
          <button class="tb" title="More tools" aria-label="More tools" aria-expanded={moreOpen} onClick={() => { openMenu.value = moreOpen ? null : '__toolmore'; }}><Icon name="more" /></button>
          {moreOpen && <div class="drop" role="menu"><MenuItems cmds={hiddenCmds} onDone={() => { openMenu.value = null; }} /></div>}
        </div>
      )}
    </div>
  );
}
