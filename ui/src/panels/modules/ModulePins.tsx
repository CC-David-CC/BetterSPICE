// The module's pin window: Inputs and Outputs in separate groups, each pin with its name, what it ties to inside (a net
// picked by name, or a click on a wire inside), what it connects to in the parent, and its live voltage and current.
// Add, remove, rename, change direction, side and order; changes show on the box at once. A second tab, Monitor, shows
// the inputs and outputs of every module on the sheet side by side with the gain between a chosen input and output.
// It lives in the dock (tab "Modules") and can pop out into its own window (panels/scope/popout.ts).
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import * as C from '@/state/circuit';
import { frameRead, readoutFrame, readoutOverride, scrubTime, running, modulePinLive, floored } from '@/state/sim';
import { eng } from '@/shell/format';
import { Icon } from '@/shell/icons';
import { showToast } from '@/state/ui';
import { pkey, sheetPinAt, type BscSheet, type PinDir, type Pt } from '@/engine/types';
import { pinRows, groupRows, innerNets, DIR_NOTE, type PinRow } from '@/editor/modules';
import { MAX_PIN_NAME, pinNameProblem, type PinSide } from '@/editor/docops';
import { popOut, dockBack, modulesOut } from '@/panels/scope/popout';
import { moduleTarget, modulesHere, modulePin, showModulePins, addPin, removePin, renamePin, setPinDir, setPinSide, movePin, tiePin, pickInside, watchModule, unwatchModule, watchedPins, probeOfPin, type ModuleTarget } from './state';

const tab = signal<'pins' | 'monitor'>('pins');
const note = signal<{ text: string; bad: boolean } | null>(null);
const say = (err: string, ok = '') => { note.value = err ? { text: err, bad: true } : ok ? { text: ok, bad: false } : null; };
/** the input and output chosen for the gain of each module (by module id of the sheet on screen) */
const gainPick = signal<Record<string, { i: string; o: string }>>({});

const SIDE: Record<PinSide, string> = { l: 'Left', r: 'Right', t: 'Top', b: 'Bottom' };
const same = (a: { id: string }[], b: { id: string }[]) => a.length === b.length && a.every((x, i) => x.id === b[i].id);

/** Voltage of a pin: from the frame on screen when the module's box is on the sheet being viewed (the live frame, the
 *  scope's playhead while paused, or a Simulate run's playhead), else from the engine's latest frame. */
function pinVoltage(t: { parentPath: { id: string }[]; sheet: BscSheet }, at: Pt): number {
  const rf = readoutFrame.value;
  if (rf && same(t.parentPath, C.sheetPath.value)) {
    const n = rf.netOfPoint.get(pkey(at[0], at[1]));
    return n === undefined ? NaN : rf.nodeV[n];
  }
  return modulePinLive(t.parentPath, t.sheet.id, at)?.v ?? NaN;
}
/** Current into a pin: from the frame on screen when the box is on the sheet being viewed (so a paused playhead shows the
 *  current of its moment); else the engine's latest frame. Unknown ("—") for a Simulate run, which does not keep pin currents. */
function pinCurrent(t: { parentPath: { id: string }[]; sheet: BscSheet }, at: Pt): number {
  if (readoutOverride.value) return NaN;
  const rf = readoutFrame.value;
  if (rf && same(t.parentPath, C.sheetPath.value)) return rf.pinCur?.get(pkey(at[0], at[1])) ?? NaN;
  if (scrubTime.value !== null && !running.value) return NaN;
  return modulePinLive(t.parentPath, t.sheet.id, at)?.i ?? NaN;
}
const show = (x: number, unit: 'V' | 'A') => (Number.isFinite(x) ? eng(floored(x, unit), unit) : 'n/a');

export function ModulePins({ popout }: { popout?: number } = {}) {
  frameRead.value; // the live values follow the readout rate
  const t = moduleTarget.value;
  const out = modulesOut.value;
  // a note belongs to the module it was about
  const key = t ? t.path.map(r => r.id).join('/') + '|' + C.activeDoc.value : '';
  useEffect(() => { note.value = null; }, [key]);
  if (!popout && out) {
    return (
      <div class="modpins"><div class="mp-empty"><b>The module pins are in their own window.</b>
        <span><button class="linkbtn" onClick={() => out.win.focus()}>Show it</button> or <button class="linkbtn" onClick={() => dockBack(out.id)}>bring it back here</button>.</span></div></div>
    );
  }
  return (
    <div class="modpins" aria-label="Module pins">
      <div class="mp-bar">
        <div class="mp-tabs" role="tablist" aria-label="Module window">
          <button role="tab" aria-selected={tab.value === 'pins'} class={tab.value === 'pins' ? 'on' : ''} onClick={() => { tab.value = 'pins'; }}>Pins</button>
          <button role="tab" aria-selected={tab.value === 'monitor'} class={tab.value === 'monitor' ? 'on' : ''} onClick={() => { tab.value = 'monitor'; }}>Monitor</button>
        </div>
        <span class="mp-title">{t ? <><b>{t.sheet.id}</b> {t.sheet.name} <i>{t.how === 'selected' ? 'selected' : t.how === 'open' ? 'open now' : 'pinned'}{t.parentPath.length ? ` · inside ${t.parentPath.map(r => r.id).join(' / ')}` : ''}</i></> : 'No module selected'}</span>
        <span class="mp-sp" />
        {t && <button class={'tb wide-tb' + (t.how === 'pinned' ? ' on' : '')} aria-pressed={t.how === 'pinned'} title={t.how === 'pinned' ? 'The window shows this module even when the selection moves. Click to follow the selection again.' : 'Keep showing this module when the selection moves'}
          onClick={() => { modulePin.value = t.how === 'pinned' ? null : t.path; }}>{t.how === 'pinned' ? 'Pinned' : 'Pin to this module'}</button>}
        {popout ? <button class="tb wide-tb" aria-label="Dock back" title="Put the module pins back in the main window" onClick={() => dockBack(popout)}><Icon name="dockin" size={14} />Dock back</button>
          : <button class="tb" aria-label="Pop out the module pins" title="Open the module pins in their own window, to keep beside the schematic" onClick={() => popOut('modules')}><Icon name="popout" size={14} /></button>}
      </div>
      {note.value && <div class={'mp-note' + (note.value.bad ? ' bad' : '')} role={note.value.bad ? 'alert' : 'status'}>{note.value.text}<button class="linkbtn" onClick={() => { note.value = null; }}>Dismiss</button></div>}
      <div class="mp-body">
        {tab.value === 'monitor' ? <Monitor /> : t ? <Pins t={t} /> : <Empty />}
      </div>
    </div>
  );
}

function Empty() {
  const mods = modulesHere.value;
  return (
    <div class="mp-empty">
      <b>Select a module on the sheet to see its pins here.</b>
      <span>A module is a box made with Ctrl+G (Create module from selection). Click its frame, or open it with a double-click and this window follows.</span>
      {mods.length > 0 && <div class="mp-list">{mods.map(m => <button key={m.id} class="btn2 sm" onClick={() => showModulePins(m.id)}>{m.id} · {m.name} · {m.pins} pin{m.pins === 1 ? '' : 's'}</button>)}</div>}
    </div>
  );
}

function Pins({ t }: { t: ModuleTarget }) {
  const rows = pinRows(t.sheet, t.parent);
  const g = groupRows(rows);
  const child = t.sheet.doc && typeof t.sheet.doc === 'object' ? t.sheet.doc : null;
  const nets = child ? innerNets(child) : [];
  const watched = watchedPins(t.parent, t.sheet.id).length;
  const [rm, setRm] = useState<string | null>(null);
  const run = (err: string, ok = '') => say(err, ok);
  const group = (title: string, list: PinRow[], dir: PinDir) => (
    <section class="mp-group" aria-label={title}>
      <h3>{title} <span>{list.length}</span></h3>
      {list.length === 0 ? <p class="mp-none">{dir === 'in' ? 'No input yet. Add one below, or set a pin\'s direction to Input.' : dir === 'out' ? 'No output yet.' : 'No pin that is both.'}</p> : list.map(r => <PinLine key={r.name} t={t} r={r} nets={nets} rm={rm} setRm={setRm} run={run} />)}
    </section>
  );
  return (
    <>
      <div class="mp-actions">
        <button class="btn2 sm" title="Show the inputs and outputs as traces, grouped and named like the module (S1 IN, S1 OUT)" onClick={() => say('', watchModule(t))}>Put inputs and outputs on a scope</button>
        {watched > 0 && <button class="btn2 sm" onClick={() => say('', unwatchModule(t))}>Take them off the scope ({watched})</button>}
        {t.how !== 'open' && <button class="btn2 sm" title="Open the module's circuit" onClick={() => { void C.openSheet(t.sheet.id); }}>Open inside</button>}
      </div>
      {group('Inputs', g.in, 'in')}
      {group('Outputs', g.out, 'out')}
      {g.io.length > 0 && group('Both (no direction set, or bidirectional)', g.io, 'io')}
      <AddPin t={t} run={run} nets={nets} />
      <p class="mp-fine">{DIR_NOTE}</p>
    </>
  );
}

function PinLine({ t, r, nets, rm, setRm, run }: { t: ModuleTarget; r: PinRow; nets: ReturnType<typeof innerNets>; rm: string | null; setRm: (n: string | null) => void; run: (e: string, ok?: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? r.name;
  const bad = draft !== null && draft.trim() !== r.name ? pinNameProblem(draft) : null;
  // (Enter commits and then blurs the field, which commits again: the draft is taken once, here, so a refused name is said once)
  const latest = useRef<string | null>(null);
  latest.current = draft;
  const commit = () => {
    const d = latest.current;
    if (d === null) return;
    latest.current = null;
    const v = d.trim();
    setDraft(null);
    if (v && v !== r.name) run(renamePin(t, r.name, v));
  };
  const v = pinVoltage(t, r.at), i = pinCurrent(t, r.at);
  const tiedText = r.tie === 'open' ? 'Not tied inside' : `Tied by ${r.tie === 'port' ? 'a port' : r.tie === 'label' ? 'a net label' : 'a port and a net label'}`;
  const removing = rm === r.name;
  return (
    <div class={'mp-pin' + (removing ? ' rm' : '')} role="group" aria-label={`Pin ${r.name}`}>
      <div class="mp-r1">
        <input class="input mp-name" value={name} maxLength={MAX_PIN_NAME + 1} aria-label={`Name of pin ${r.name}`} aria-invalid={!!bad}
          onInput={e => setDraft((e.currentTarget as HTMLInputElement).value)} onBlur={commit}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); (e.currentTarget as HTMLInputElement).blur(); } else if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); } }} />
        <select class="input" aria-label={`Direction of pin ${r.name}`} value={r.dir} onChange={e => run(setPinDir(t, r.name, (e.currentTarget as HTMLSelectElement).value as PinDir))}>
          <option value="in">Input</option><option value="out">Output</option><option value="io">Both</option>
        </select>
        <select class="input" aria-label={`Side of pin ${r.name}`} value={r.side} onChange={e => run(setPinSide(t, r.name, (e.currentTarget as HTMLSelectElement).value as PinSide))}>
          {(['l', 'r', 't', 'b'] as PinSide[]).map(s => <option value={s}>{SIDE[s]}</option>)}
        </select>
        <button class="tb" aria-label={`Move ${r.name} up`} title="Move up on its side" onClick={() => run(movePin(t, r.name, -1))}>↑</button>
        <button class="tb" aria-label={`Move ${r.name} down`} title="Move down on its side" onClick={() => run(movePin(t, r.name, 1))}>↓</button>
        <span class="mp-live" title="Voltage at the pin, and the current that flows into the module through it"><b>{show(v, 'V')}</b><i>{show(i, 'A')}</i></span>
        <button class="tb" aria-label={`Remove pin ${r.name}`} title="Remove this pin" onClick={() => setRm(removing ? null : r.name)}><Icon name="close" size={14} /></button>
      </div>
      {bad && <div class="mp-bad" role="alert">{bad}</div>}
      <div class="mp-r2">
        <span class={'mp-tie' + (r.tie === 'open' ? ' open' : '')} title="A port on a wire inside, or a net label inside with the pin's name, joins the pin to that net">{tiedText}{r.inside ? ` → ${r.inside}` : ''}</span>
        <select class="input mp-net" aria-label={`Net inside for pin ${r.name}`} value="" onChange={e => { const n = nets.find(x => String(x.net) === (e.currentTarget as HTMLSelectElement).value); if (n) run(tiePin(t, r.name, n.at), `Tied ${r.name} to ${n.name}`); }}>
          <option value="">Tie to a net inside…</option>
          {nets.map(n => <option value={String(n.net)} selected={r.innerNet === n.net}>{n.name}</option>)}
        </select>
        <button class="btn2 sm" title="Open the module and click a wire inside to tie this pin to its net" onClick={() => { void pickInside(t, r.name, e => run(e)); }}>Pick on the sheet</button>
        <span class="mp-out" title="What the pin joins on the sheet outside the module">Outside: {r.outsideOpen ? <i>nothing yet</i> : r.outside}</span>
        {r.shared.length > 0 && <span class="mp-shared">same net inside as {r.shared.join(', ')}</span>}
      </div>
      {removing && (
        <div class="mp-rm" role="alert">
          Removing <b>{r.name}</b> cuts {r.outsideOpen ? 'nothing outside' : r.outside} from {r.inside ?? 'nothing inside'}. The wires outside stay, open at the old pin. Ctrl+Z puts it back.
          <button class="btn2 sm" onClick={() => { setRm(null); run(removePin(t, r.name), `Removed ${r.name}`); }}>Remove pin</button>
          <button class="btn2 sm" onClick={() => setRm(null)}>Keep it</button>
        </div>
      )}
    </div>
  );
}

function AddPin({ t, nets, run }: { t: ModuleTarget; nets: ReturnType<typeof innerNets>; run: (e: string, ok?: string) => void }) {
  const [name, setName] = useState('');
  const [dir, setDir] = useState<PinDir>('in');
  const [side, setSide] = useState<PinSide>('l');
  const [net, setNet] = useState('');
  const bad = name.trim() ? pinNameProblem(name) : null;
  const add = () => {
    const nm = name.trim();
    if (!nm || bad) return;
    const n = nets.find(x => String(x.net) === net);
    const err = addPin(t, nm, dir, side, n ? n.at : null);
    if (!err) { setName(''); setNet(''); }
    run(err, err ? '' : `Added pin ${nm}`);
  };
  const choose = (d: PinDir) => { setDir(d); setSide(d === 'out' ? 'r' : d === 'in' ? 'l' : side); };
  return (
    <section class="mp-add" aria-label="Add a pin">
      <h3>Add a pin</h3>
      <div class="mp-r1">
        <input class="input mp-name" placeholder="Pin name" value={name} maxLength={MAX_PIN_NAME + 1} aria-label="New pin name" aria-invalid={!!bad}
          onInput={e => setName((e.currentTarget as HTMLInputElement).value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <select class="input" aria-label="New pin direction" value={dir} onChange={e => choose((e.currentTarget as HTMLSelectElement).value as PinDir)}><option value="in">Input</option><option value="out">Output</option><option value="io">Both</option></select>
        <select class="input" aria-label="New pin side" value={side} onChange={e => setSide((e.currentTarget as HTMLSelectElement).value as PinSide)}>{(['l', 'r', 't', 'b'] as PinSide[]).map(s => <option value={s}>{SIDE[s]}</option>)}</select>
        <select class="input mp-net" aria-label="Net inside the new pin ties to" value={net} onChange={e => setNet((e.currentTarget as HTMLSelectElement).value)}>
          <option value="">Tie to a net inside (optional)…</option>
          {nets.map(n => <option value={String(n.net)}>{n.name}</option>)}
        </select>
        <button class="btn2 sm pri" disabled={!name.trim() || !!bad} onClick={add}>Add pin</button>
      </div>
      {bad && <div class="mp-bad" role="alert">{bad}</div>}
    </section>
  );
}

/* ------------------------------------------------------------ monitor */
function Monitor() {
  const view = C.doc.value, path = C.sheetPath.value;
  const mods = view.sheets || [];
  if (!mods.length) return <div class="mp-empty"><b>No module on this sheet.</b><span>Make one with Ctrl+G, or open a sheet that holds modules. Each module's inputs and outputs are listed here, live, with the gain between a chosen pair.</span></div>;
  return (
    <div class="mp-mon">
      {mods.map(sh => {
        const t: ModuleTarget = { path: [...path, { id: sh.id, name: sh.name }], parentPath: path, sheet: sh, parent: view, how: 'selected' };
        const pins = (sh.pins || []);
        const ins = pins.filter(p => p.dir === 'in'), outs = pins.filter(p => p.dir === 'out');
        const pick = gainPick.value[sh.id] ?? { i: ins[0]?.name ?? '', o: outs[0]?.name ?? '' };
        const val = (n: string) => { const p = pins.find(x => x.name === n); return p ? pinVoltage(t, sheetPinAt(sh, p)) : NaN; };
        const vi = val(pick.i), vo = val(pick.o), gain = Math.abs(vi) > 1e-12 ? vo / vi : NaN;
        const set = (patch: Partial<{ i: string; o: string }>) => { gainPick.value = { ...gainPick.value, [sh.id]: { ...pick, ...patch } }; };
        const on = watchedPins(view, sh.id).length;
        const missing = pins.filter(p => (p.dir === 'in' || p.dir === 'out') && !probeOfPin(view, sh.id, p.name)).length;
        return (
          <section class="mp-card" key={sh.id} aria-label={`Monitor ${sh.id}`}>
            <h3><button class="linkbtn" title="Show this module's pins" onClick={() => showModulePins(sh.id)}>{sh.id} · {sh.name}</button>
              <button class="btn2 sm" onClick={() => say('', watchModule(t))}>{!on ? 'Put on a scope' : missing ? 'Add missing pins to the scope' : 'All pins on the scope'}</button></h3>
            {!ins.length && !outs.length ? <p class="mp-none">No pin is marked input or output. Mark them in the Pins tab. Direction is only a label.</p> : (
              <div class="mp-cols">
                <div><h4>Inputs</h4>{ins.length ? ins.map(p => <div class="mp-v" key={p.name}><span>{p.name}</span><b>{show(val(p.name), 'V')}</b></div>) : <p class="mp-none">none</p>}</div>
                <div><h4>Outputs</h4>{outs.length ? outs.map(p => <div class="mp-v" key={p.name}><span>{p.name}</span><b>{show(val(p.name), 'V')}</b></div>) : <p class="mp-none">none</p>}</div>
              </div>
            )}
            {ins.length > 0 && outs.length > 0 && (
              <div class="mp-gain">
                <label>Gain from <select class="input" aria-label={`Input of the gain of ${sh.id}`} value={pick.i} onChange={e => set({ i: (e.currentTarget as HTMLSelectElement).value })}>{ins.map(p => <option>{p.name}</option>)}</select></label>
                <label>to <select class="input" aria-label={`Output of the gain of ${sh.id}`} value={pick.o} onChange={e => set({ o: (e.currentTarget as HTMLSelectElement).value })}>{outs.map(p => <option>{p.name}</option>)}</select></label>
                <b class="mp-ratio" aria-label={`Gain of ${sh.id}`}>{Number.isFinite(gain) ? `${+gain.toPrecision(4)} V/V` : 'n/a'}{Number.isFinite(gain) && gain !== 0 ? ` · ${(20 * Math.log10(Math.abs(gain))).toFixed(2)} dB` : ''}</b>
              </div>
            )}
          </section>
        );
      })}
      <p class="mp-fine">Voltages follow what the sheet shows: the live run, the scope's playhead while paused, or the playhead of a Simulate run. {DIR_NOTE}</p>
    </div>
  );
}
