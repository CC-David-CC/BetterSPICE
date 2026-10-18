// Toolbar: all groups from the approved design. Low-priority groups fold into a "More" menu when the window is narrow,
// so nothing is ever clipped.
import { computed } from '@preact/signals';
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
import { analysisParams, setParam } from '@/panels/analysis/state';

function TB({ cmd, icon, on }: { cmd: string; icon: string; on?: boolean }) {
  const c = getCommand(cmd);
  const dis = c?.enabled ? !c.enabled() : false;
  const title = c ? c.label + (c.hotkey ? ` (${c.hotkey.split(' / ')[0]})` : '') : cmd;
  return <button class={'tb' + (on ? ' on' : '')} title={title} aria-label={c?.label ?? cmd} disabled={dis} onClick={() => runCommand(cmd)}><Icon name={icon} /></button>;
}

interface Group { id: string; prio: number; cmds: string[]; render: () => ComponentChildren; cls?: string }

const simTimeText = computed(() => eng(simTime.value, 's', 4));
const dtText = computed(() => eng(dt.value, 's'));
/** timebase slider range, log10 of simulated seconds per real second: 1 µs/s ... 10 s/s */
const SPEED_LO = -6, SPEED_HI = 1;
/** slider position -> speed, snapped to 1 / 2 / 5 steps near each decade so values read cleanly */
function snapSpeed(lg: number): number {
  const v = Math.pow(10, lg), dec = Math.pow(10, Math.floor(lg));
  for (const m of [1, 2, 5, 10]) if (Math.abs(v - m * dec) / (m * dec) < 0.04) return m * dec;
  return Number(v.toPrecision(2));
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
  { id: 'undo', prio: 8, cmds: ['edit.undo', 'edit.redo'], render: () => <><TB cmd="edit.undo" icon="undo" /><TB cmd="edit.redo" icon="redo" /></> },
  { id: 'clip', prio: 4, cmds: ['edit.cut', 'edit.copy', 'edit.paste'], render: () => <><TB cmd="edit.cut" icon="cut" /><TB cmd="edit.copy" icon="copy" /><TB cmd="edit.paste" icon="paste" /></> },
  { id: 'xform', prio: 5, cmds: ['edit.rotate', 'edit.mirror', 'edit.delete'], render: () => <><TB cmd="edit.rotate" icon="rotate" /><TB cmd="edit.mirror" icon="mirror" /><TB cmd="edit.delete" icon="del" /></> },
  { id: 'zoom', prio: 3, cmds: ['view.zoomIn', 'view.zoomOut', 'view.fit'], render: () => <><TB cmd="view.zoomIn" icon="zin" /><TB cmd="view.zoomOut" icon="zout" /><TB cmd="view.fit" icon="fit" /></> },
  { id: 'draw', prio: 9, cmds: ['tool.select', 'tool.wire', 'tool.bus', 'tool.gnd', 'tool.power', 'tool.probe'], render: () => <>
    <TB cmd="tool.select" icon="select" on={activeTool.value === 'select'} /><TB cmd="tool.wire" icon="wire" on={activeTool.value === 'wire'} />
    <TB cmd="tool.bus" icon="bus" on={activeTool.value === 'bus'} /><TB cmd="tool.gnd" icon="gnd" />
    <TB cmd="tool.power" icon="power" on={activeTool.value === 'power'} /><TB cmd="tool.probe" icon="probe" on={activeTool.value === 'probe'} /></> },
  { id: 'nets', prio: 3.5, cmds: ['tool.label', 'tool.global', 'tool.port', 'tool.busEntry'], render: () => <>
    <TB cmd="tool.label" icon="label" on={activeTool.value === 'label'} /><TB cmd="tool.global" icon="global" on={activeTool.value === 'global'} />
    <TB cmd="tool.port" icon="port" on={activeTool.value === 'port'} /><TB cmd="tool.busEntry" icon="busEntry" on={activeTool.value === 'busEntry'} /></> },
  { id: 'graphics', prio: 2.5, cmds: ['tool.text', 'tool.line', 'tool.rect', 'tool.circle'], render: () => <>
    <TB cmd="tool.text" icon="text" /><TB cmd="tool.line" icon="line" /><TB cmd="tool.rect" icon="rect" /><TB cmd="tool.circle" icon="circle" /></> },
  { id: 'run', prio: 11, cls: 'wide', cmds: ['sim.toggle', 'sim.step', 'sim.reset'], render: () => <>
    {haltReason.value
      ? <button class="run halt" aria-label={`Halted on ${haltReason.value}: open Diagnostics`} title={`The engine stopped on ${haltReason.value}: open Diagnostics`} onClick={() => runCommand('view.diagnostics')}>
          <Icon name="close" size={16} />Halted</button>
      : <button class="run" aria-label="Run or pause (Space)" title="Run or pause (Space)" onClick={() => runCommand('sim.toggle')}>
          <Icon name={running.value ? 'pause' : 'play'} size={16} />{running.value ? 'Pause' : 'Run'}</button>}
    <TB cmd="sim.step" icon="step" /><TB cmd="sim.reset" icon="reset" />
    <div class="read"><small>Sim time</small><span class="figure">{simTimeText}</span></div></> },
  { id: 'speed', prio: 9.5, cls: 'wide', cmds: ['sim.speed1000', 'sim.speed100', 'sim.speed10', 'sim.speed1'], render: () => (
    <div class="speedgrp" role="group" aria-label="Simulation speed" title="Timebase: simulated time per real second (drag, or type a value)">
      <small>Timebase</small>
      <input type="range" class="speed-range" aria-label="Timebase slider" min={SPEED_LO} max={SPEED_HI} step={0.01}
        value={Math.log10(speed.value)} onInput={e => sim.setSpeed(snapSpeed(Number((e.currentTarget as HTMLInputElement).value)))} />
      <EngInput class="simfield speed-in" label="Simulated time per real second" unit="s" value={String(speed.value)} onChange={v => { const x = parseEng(v); if (x > 0) sim.setSpeed(x); }} />
      <span class="speed-unit">/s</span>
    </div>) },
  { id: 'dots', prio: 8.5, cls: 'wide', cmds: ['view.currentFaster', 'view.currentSlower', 'view.currentFit', 'view.currentReset'], render: () => (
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
      <button class="simbtn" title="Run an accurate transient (F5)" onClick={() => runCommand('sim.simulate')}><Icon name="simgo" size={16} />Simulate <kbd>F5</kbd></button>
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
      let sum = total; const h: string[] = [];
      for (const g of byPrio) { if (sum <= avail) break; sum -= widths.current[g.id] ?? 0; h.push(g.id); }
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
