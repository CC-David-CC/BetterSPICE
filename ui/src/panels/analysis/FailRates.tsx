// Rates and modes of the failure estimate (Simulation setup, Failure estimate tab): the generic table as this circuit's
// parts use it, editable per part type and per part. Edits are part notes (fit, fm) saved with the circuit.
import { useEffect, useState } from 'preact/hooks';
import { root, applyOps } from '@/state/circuit';
import { analysisDoc } from '@/shell/adapters';
import { loadWasmModule } from '@/engine/wasm';
import { TYPE_NAME } from '@/panels/inspector/params';
import type { BscDoc } from '@/engine/types';
import './failure.css';
import { rateGroups, shareOps, fitOps, resetOps, csvOps, modeText, sourceText, partList, type PartModesJ, type RateGroup } from './rateTable';

const NOTE_KEYS = ['fit', 'fm'];
const strip = (d: BscDoc): BscDoc => ({ ...d, parts: d.parts.map(p => (NOTE_KEYS.some(k => k in p) ? Object.fromEntries(Object.entries(p).filter(([k]) => !NOTE_KEYS.includes(k))) : p) as typeof p) });

/** A number box that applies on Enter or when it loses focus (Enter here never runs the estimate). */
function Num({ value, onSet, label, digits }: { value: number | null; onSet: (v: number | null) => void; label: string; digits?: number }) {
  const text = value == null ? '' : digits != null ? value.toFixed(digits) : String(+value.toPrecision(4));
  const set = (el: HTMLInputElement) => { const t = el.value.trim(); const v = t === '' ? null : Number(t); if (v === null || (isFinite(v) && v >= 0)) onSet(v); else el.value = text; };
  return <input class="input fr-num" value={text} aria-label={label} spellcheck={false}
    onChange={e => set(e.currentTarget as HTMLInputElement)}
    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); set(e.currentTarget as HTMLInputElement); } }} />;
}

export function FailRates() {
  const d = root.value;
  const [table, setTable] = useState<{ now: PartModesJ[]; generic: PartModesJ[] } | null | 'none'>(null);
  const [unused, setUnused] = useState(0);
  useEffect(() => {
    let live = true;
    loadWasmModule().then(w => {
      if (!live) return;
      if (typeof w?.fmea_modes !== 'function') { setTable('none'); return; }
      const doc = analysisDoc().doc;
      setTable({ now: JSON.parse(w.fmea_modes(JSON.stringify(doc))), generic: JSON.parse(w.fmea_modes(JSON.stringify(strip(doc)))) });
    }, () => { if (live) setTable('none'); });
    return () => { live = false; };
  }, [d]);
  if (table === 'none') return null;
  const variantOf = (id: string) => d.parts.find(p => p.id === id)?.variant;
  const groups: RateGroup[] = table ? rateGroups(table.now, table.generic, variantOf, k => TYPE_NAME[k] ?? k) : [];
  const edited = d.parts.some(p => NOTE_KEYS.some(k => k in p));
  const importCsv = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.csv,text/csv,text/plain';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f || !table) return;
      const r = csvOps(await f.text(), table.now);
      if (r.ops.length) applyOps(r.ops, 'user', { summary: `Imported failure rates from ${f.name}` } as never);
      setUnused(r.unused);
    };
    inp.click();
  };
  return (
    <div class="fail-rates">
      <div class="fr-head">
        <b>Rates and modes</b>
        <span class="setup-exp">{unused ? <b class="badtxt">{unused} {unused === 1 ? 'line' : 'lines'} not used: no such part or mode.</b> : 'Generic starting values: public MIL handbook shares, our own rates. Edit any part.'}</span>
        <button class="btn2" onClick={importCsv}>Import CSV</button>
        <button class="btn2" disabled={!edited} onClick={() => { applyOps(resetOps(d.parts as never), 'user', { summary: 'Failure rates back to generic' } as never); setUnused(0); }}>Reset to generic</button>
      </div>
      <table class="fr-t">
        <thead><tr><th>Part and mode</th><th class="n">Share</th><th class="n">Rate</th><th>Where it comes from</th></tr></thead>
        <tbody>
          {groups.map(g => {
            const sumOk = Math.abs(g.sum - 1) < 0.005;
            return [
              <tr key={g.key} class="fr-g">
                <td><b>{g.label}</b> <span class="dim">{partList(g.parts)}</span></td>
                <td class={'n' + (sumOk ? '' : ' badtxt')}><b>sum {g.sum.toFixed(2)}</b></td>
                <td class="n"><Num value={g.fit} label={`${g.label} rate in FIT`} onSet={v => applyOps(fitOps(g.parts.filter(id => !g.only.some(o => o.part === id)), v), 'user', { summary: `${g.label} rate ${v ?? 'generic'} FIT` } as never)} /> <span class="dim">FIT</span></td>
                <td class={g.fitSource === 'Edited' ? 'fr-ed' : ''}>{g.fitSource}</td>
              </tr>,
              ...g.modes.map((m, i) => (
                <tr key={`${g.key}|${i}`}>
                  <td class="fr-m">{modeText(m, table ? table.now.find(p => p.part === g.parts[0])?.kind ?? '' : '')}</td>
                  <td class="n"><Num value={m.share} digits={2} label={`${g.label} ${m.mode} share`} onSet={v => applyOps(shareOps(g, i, v ?? 0), 'user', { summary: `${g.label} ${m.mode} share ${v ?? 0}` } as never)} /></td>
                  <td />
                  <td class={g.edited ? 'fr-ed' : 'dim'}>{g.edited ? 'Edited' : sourceText(m.source)}</td>
                </tr>
              )),
              ...g.only.map(o => (
                <tr key={`${g.key}|${o.part}`}>
                  <td class="fr-m">{o.part} only</td>
                  <td />
                  <td class="n"><Num value={o.fit} label={`${o.part} rate in FIT`} onSet={v => applyOps(fitOps([o.part], v), 'user', { summary: `${o.part} rate ${v ?? 'generic'} FIT` } as never)} /> <span class="dim">FIT</span></td>
                  <td class="fr-ed">Edited</td>
                </tr>
              )),
            ];
          })}
        </tbody>
      </table>
      <p class="setup-exp fr-foot">The MIL figures are public and apply to film resistors. Replace our starting guesses in the other rows with your own data.</p>
    </div>
  );
}
