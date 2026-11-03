// Diagnostics: every Diag with code, message and fix; click highlights parts / points via the editor API.
import { useState } from 'preact/hooks';
import { doc, editor, selection, type Diag } from '@/shell/adapters';
import { shownDiags as diags } from '@/shell/CanvasSlot';
import { eng } from '@/shell/format';
import { applyOps, root, sheetPath, topology } from '@/state/circuit';
import { viewDiags } from '@/editor/flatten';
import { pkey, gndDomain, isGroundPower } from '@/engine/types';
import { prettyNetText } from '@/editor/netname';
import { activeTool, showToast } from '@/state/ui';

type Pt = [number, number];
const SOURCES = /^(vdc|vsin|vpulse|vpwl|vsquare|vfunc|battery|idc|isin|ifunc)$/;

/** Wire ids of the shortest wire path from any start point to a target point; null when wires alone do not join them
 *  (a tie through a label or a part). */
function tiePath(wires: number[][], starts: string[], targets: Set<string>): string[] | null {
  if (!targets.size) return null;
  const adj = new Map<string, [string, number][]>();
  wires.forEach((w, i) => {
    const a = pkey(w[0], w[1]), b = pkey(w[2], w[3]);
    (adj.get(a) ?? adj.set(a, []).get(a)!).push([b, i]);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push([a, i]);
  });
  const prev = new Map<string, [string, number] | null>(starts.map(k => [k, null]));
  const queue = [...starts];
  while (queue.length) {
    const k = queue.shift()!;
    if (targets.has(k) && prev.get(k)) {
      const ids: string[] = [];
      for (let c = k, e = prev.get(c); e; c = e[0], e = prev.get(c)) ids.push(`w:${wires[e[1]].join(',')}`);
      return ids;
    }
    for (const [n, i] of adj.get(k) ?? []) if (!prev.has(n)) { prev.set(n, [k, i]); queue.push(n); }
  }
  return null;
}

/** One-click repairs for the frequent codes, each one undo step. Null when there is nothing safe to offer. */
function quickFixes(d: Diag): { label: string; title: string; run: () => void }[] {
  const parts = doc.value.parts;
  if (d.code === 'E_NO_GROUND') {
    // ground the negative pin (pin 2) of the first source, else the last pin of the first part
    const src = parts.find(p => SOURCES.test(p.type)) ?? parts.find(p => p.type !== 'gnd');
    const at = src?.pins[src.type.startsWith('v') || src.type === 'battery' ? 1 : src.pins.length - 1] as Pt | undefined;
    if (!src || !at) return [];
    return [{ label: 'Add ground', title: `Place a ground at ${src.id} pin 2`, run: () => applyOps([{ op: 'add', part: { type: 'gnd', pins: [at] } }], 'user', { summary: `Grounded ${src.id} pin 2` }) }];
  }
  if (d.code === 'E_FLOATING_NET' && d.at.length) {
    // from the net's point to a ground 4 grid away, in a direction where the bleeder touches nothing: dropped blindly
    // below the point it could cut a wire it lay on or put the ground on another net. A point that is not on the open
    // sheet (a diagnostic of a child sheet) gets no button. The spot is looked for on click (every row renders this).
    const [x, y] = d.at[0] as Pt;
    if (!topology.value.netOf.has(pkey(x, y))) return [];
    return [{ label: 'Add 1 GΩ to ground', title: 'A 1 GΩ bleeder from this net to ground gives it a DC path without loading it', run: () => {
      const t = topology.peek(), d0 = doc.peek();
      // wires and the bodies of straight two-pin parts (the line between their pins)
      const segs = [...d0.wires, ...d0.parts.filter(p => p.pins.length === 2).map(p => [p.pins[0][0], p.pins[0][1], p.pins[1][0], p.pins[1][1]])];
      const onWire = ([qx, qy]: Pt) => segs.some(w => qx >= Math.min(w[0], w[2]) && qx <= Math.max(w[0], w[2]) && qy >= Math.min(w[1], w[3]) && qy <= Math.max(w[1], w[3])
        && (w[2] - w[0]) * (qy - w[1]) === (w[3] - w[1]) * (qx - w[0]));
      const dir = ([[0, 1], [1, 0], [-1, 0], [0, -1]] as Pt[]).find(([dx, dy]) => [1, 2, 3, 4].every(k => { const q: Pt = [x + dx * k, y + dy * k]; return !t.netOf.has(pkey(q[0], q[1])) && !onWire(q); }));
      if (!dir) { showToast('No free spot next to this net for the bleeder: place a 1 GΩ resistor to ground by hand.', 5000, { kind: 'warn' }); return; }
      const g: Pt = [x + dir[0] * 4, y + dir[1] * 4];
      applyOps([
        { op: 'add', splice: false, part: { type: 'res', pins: [[x, y], g], p: { r: 1e9 } } },
        { op: 'add', splice: false, part: { type: 'gnd', pins: [g] } },
      ], 'user', { summary: 'Added a 1 GΩ bleeder to ground' });
    } }];
  }
  if (d.code === 'W_ISO_TIED') {
    // the isolated ground symbols of the joined net (the diagnostic names them)
    const gs = parts.filter(p => p.type === 'gnd' && d.parts.includes(p.id) && gndDomain(p.p));
    if (!gs.length) return [];
    const names = [...new Set(gs.map(p => gndDomain(p.p)))];
    const toMain = /main ground/.test(d.message);
    const show = { label: 'Show the tie', title: 'Select the wires and labels of the net that joins the grounds', run: () => {
      const t = topology.peek(), d0 = doc.peek(), p0 = gs[0].pins[0];
      const net = t.netOf.get(pkey(p0[0], p0[1]));
      if (net === undefined) return;
      const on = (x: number, y: number) => t.netOf.get(pkey(x, y)) === net;
      // the wires from the isolated symbols to the nearest main ground (or other domain) point: the tie itself
      const at = (p: { pins: number[][] }) => pkey(p.pins[0][0], p.pins[0][1]);
      const first = gs.filter(p => gndDomain(p.p) === names[0]);
      const path = tiePath(d0.wires, first.map(at), new Set(toMain
        ? [...parts.filter(p => p.type === 'gnd' && p.pins.length && !gndDomain(p.p)).map(at), ...(d0.power || []).filter(isGroundPower).map(pw => pkey(pw.at[0], pw.at[1]))]
        : parts.filter(p => p.type === 'gnd' && p.pins.length && gndDomain(p.p) && gndDomain(p.p) !== names[0]).map(at)));
      selection.value = path ?? [...d0.wires.filter(w => on(w[0], w[1])).map(w => `w:${w.join(',')}`), ...d0.labels.filter(l => on(l.at[0], l.at[1])).map(l => `l:${l.name}@${l.at[0]},${l.at[1]}`)];
      editor.focus(gs.map(p => p.id));
    } };
    const ids = gs.map(p => p.id);
    // tied to GND: the symbols become main grounds; two domains tied: one name for both
    const fix = toMain
      ? { label: 'Make it the main ground', title: `Clear the name of ${ids.join(', ')}: they become main grounds`, run: () => applyOps(ids.map(id => ({ op: 'set', id, key: 'net', value: '' })), 'user', { summary: `Made ${ids.join(', ')} main grounds` }) }
      : { label: `Name them all ${names[0]}`, title: `${names.join(' and ')} are one net already: give their symbols one name`, run: () => applyOps(ids.map(id => ({ op: 'set', id, key: 'net', value: names[0] })), 'user', { summary: `Renamed ${ids.join(', ')} to ${names[0]}` }) };
    return [show, fix];
  }
  if (d.code === 'E_UNCONNECTED_PIN' && d.parts.length === 1 && parts.some(p => p.id === d.parts[0])) {
    const id = d.parts[0];
    return [
      { label: 'Wire it', title: `Select ${id} and start the wire tool`, run: () => { selection.value = [id]; editor.focus([id]); activeTool.value = 'wire'; editor.setTool('wire'); } },
      { label: `Delete ${id}`, title: `Remove ${id} from the circuit`, run: () => applyOps([{ op: 'del', ids: [id] }], 'user', { summary: `Deleted ${id}` }) },
    ];
  }
  return [];
}

/** A diagnostic told apart from the others: the picked row stays on it when the list changes (an index moved to another). */
const dkey = (d: Diag) => `${d.code}|${d.message}|${d.parts.join(',')}`;

export function Diagnostics() {
  const [sel, setSel] = useState<string | null>(null);
  const list = diags.value;
  if (!list.length) return <div class="empty pad">No problems. The circuit passed every pre-solve check.</div>;
  // engine diagnostics name the flattened circuit (`S1/R9`, points offset by the sheet's block): inside a sheet, the
  // highlight, the selection and the quick fixes use that sheet's own ids and points (flatten.viewDiags)
  const path = sheetPath.value, rt = root.value;
  const inView = (d: Diag): Diag | undefined => viewDiags([d], rt, path)[0];
  const pick = (d0: Diag) => {
    setSel(dkey(d0));
    const d = inView(d0);
    if (!d) { editor.highlight([], []); showToast(`${d0.code} is about ${d0.parts.join(', ') || 'a place'} in another sheet: open that sheet to see it.`); return; }
    editor.highlight(d.parts, d.at);
    // ids of an older document may not exist here: select only what does
    const here = d.parts.filter(id => doc.value.parts.some(p => p.id === id));
    if (here.length) { selection.value = [here[0]]; editor.focus(here); }
  };
  return (
    <div class="diag-list" role="list">
      {list.map((d, i) => {
        const v = inView(d), fixes = v ? quickFixes(v) : [];
        return (
          // a row holds buttons now (quick fixes), so it is no button itself; Tab and Enter still reach it
          <div key={dkey(d) + '#' + i} role="listitem" tabIndex={0} class={'diag-row' + (dkey(d) === sel ? ' on' : '') + (d.severity === 'error' ? ' err' : ' warn')} onClick={() => pick(d)}
            onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); pick(d); } }}>
            <span class="sev" aria-label={d.severity} />
            <code class="dcode">{d.code}</code>
            <span class="dmsg">{prettyNetText(d.message, root.value)}{d.time != null && <em> at t = {eng(d.time, 's')}</em>}</span>
            <span class="dfix"><b>Fix</b> {prettyNetText(d.fix, root.value)}
              {fixes.map(f => <button key={f.label} class="btn2 sm dqf" title={f.title} onClick={e => { e.stopPropagation(); f.run(); }}>{f.label}</button>)}</span>
            {d.parts.length > 0 && <span class="dparts">{d.parts.join(', ')}</span>}
          </div>
        );
      })}
    </div>
  );
}
