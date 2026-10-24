// Measurements: live V / I / P for every part from the sim frame. Click selects the part.
import { Resizer } from '@/shell/Resizer';
import { Fragment } from 'preact';
import { doc, readingOf, selection, sheetPrefix } from '@/shell/adapters';
import { VirtualList } from '@/panels/library/VirtualList';
import { useMemo } from 'preact/hooks';
import { eng } from '@/shell/format';
import { potText } from '@/engine/pot';
import type { BscPart } from '@/engine/types';
import { running } from '@/shell/adapters';

function valueOf(part: { type: string; p?: Record<string, unknown> }): string {
  const p = { type: part.type, p: part.p ?? {}, model: typeof part.p?.model === 'string' ? part.p.model as string : undefined };
  const n = (k: string) => Number(p.p[k]);
  switch (p.type) {
    case 'res': return eng(n('r'), 'Ω');
    case 'cap': return eng(n('c'), 'F');
    case 'ind': return eng(n('l'), 'H');
    case 'wireseg': return `${eng(n('len') || 1, 'm')} · ${p.p.mm2 !== undefined ? n('mm2') + ' mm²' : p.p.awg !== undefined ? 'AWG ' + n('awg') : eng(n('d'), 'm')}`;
    case 'vdc': return eng(n('v'), 'V');
    case 'vsin': return `${eng(n('amp'), 'V')} · ${eng(n('freq'), 'Hz')}`;
    case 'vpulse': return `${eng(n('v1') || 0, 'V')}–${eng(n('v2'), 'V')} · ${eng(1 / n('period'), 'Hz')}`;
    case 'idc': return eng(n('i'), 'A');
    case 'vsquare': return `${eng(n('vlo') || 0, 'V')}–${eng(n('vhi'), 'V')} · ${eng(n('freq'), 'Hz')}`;
    case 'vfunc': return `${eng(n('vpp'), 'V')}pp · ${eng(n('freq'), 'Hz')}`;
    case 'ifunc': return `${eng(n('ipp'), 'A')}pp · ${eng(n('freq'), 'Hz')}`;
    case 'battery': return eng(n('v'), 'V');
    case 'pot': return potText(part as BscPart);
    case 'opamp': case 'comparator': case 'ctrl': case 'pwmgen': return p.model ?? (part.p?.fs ? eng(n('fs'), 'Hz') : '');
    case 'switch': return n('closed') ? 'Closed' : 'Open';
    case 'reg': return `${String(p.p.kind ?? 'ldo').toUpperCase()} ${eng(n('vset'), 'V')}`;
    case 'led': return String(p.p.color ?? 'red').replace(/^./, c => c.toUpperCase());
    default: return p.model ?? '';
  }
}

function MeasRow({ part, sel, prefix }: { part: { id: string; type: string; p?: Record<string, unknown> }; sel: boolean; prefix: string }) {
  const x = readingOf(part.id); // subscribes this row to the 10 Hz frame only
  return (
    <div class={'mrow2' + (sel ? ' sel' : '')} onClick={() => { selection.value = [part.id]; }}>
      <span class="m-id">{prefix}{part.id}</span><span class="m-val">{valueOf(part).split(' · ').map((t, i) => <Fragment key={i}>{i ? ' · ' : ''}<span class="m-tok">{t}</span></Fragment>)}</span>
      <span class="fig">{x ? eng(x.v, 'V') : '–'}</span><span class="fig">{x ? eng(x.i, 'A') : '–'}</span><span class="fig">{x ? eng(x.p, 'W') : '–'}</span>
    </div>
  );
}

export function Measurements() {
  const d = doc.value;
  const parts = useMemo(() => d.parts.filter(p => p.type !== 'gnd'), [d]);
  const sel = new Set(selection.value);
  return (
    <section class="panel meas-panel">
      <Resizer v="--meas-h" edge="top" min={120} max={() => window.innerHeight - 260} label="measurements" />
      <h2>Measurements <span class="pill"><i class={running.value ? '' : 'off'} />{running.value ? 'Live' : 'Paused'}</span></h2>
      {parts.length === 0 ? <div class="empty">No parts yet.</div> : <>
        <div class="mrow2 mhd"><span>Part</span><span>Value</span><span>V</span><span>I</span><span>P</span></div>
        <VirtualList items={parts} rowHeight={31} label="Measurements" class="meas-v" render={p => <MeasRow part={p} sel={sel.has(p.id)} prefix={sheetPrefix.value} />} />
      </>}
    </section>
  );
}
