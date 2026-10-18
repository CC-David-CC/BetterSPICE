// Measurements: live V / I / P for every part from the sim frame. Click selects the part.
import { doc, readings, selection } from '@/shell/adapters';
import { eng } from '@/shell/format';
import { running } from '@/shell/adapters';

function valueOf(part: { type: string; p?: Record<string, unknown> }): string {
  const p = { type: part.type, p: part.p ?? {}, model: typeof part.p?.model === 'string' ? part.p.model as string : undefined };
  const n = (k: string) => Number(p.p[k]);
  switch (p.type) {
    case 'res': return eng(n('r'), 'Ω');
    case 'cap': return eng(n('c'), 'F');
    case 'ind': return eng(n('l'), 'H');
    case 'vdc': return eng(n('v'), 'V');
    case 'vsin': return `${eng(n('amp'), 'V')} · ${eng(n('freq'), 'Hz')}`;
    case 'vpulse': return `${eng(n('v1') || 0, 'V')}–${eng(n('v2'), 'V')} · ${eng(1 / n('period'), 'Hz')}`;
    case 'idc': return eng(n('i'), 'A');
    case 'battery': return eng(n('v'), 'V');
    case 'pot': return `${eng(n('r'), 'Ω')} · ${Math.round((n('pos') || 0) * 100)} %`;
    case 'opamp': case 'comparator': case 'ctrl': case 'pwmgen': return p.model ?? (part.p?.fs ? eng(n('fs'), 'Hz') : '');
    case 'switch': return n('closed') ? 'Closed' : 'Open';
    case 'reg': return `${String(p.p.kind ?? 'ldo').toUpperCase()} ${eng(n('vset'), 'V')}`;
    case 'led': return String(p.p.color ?? 'red').replace(/^./, c => c.toUpperCase());
    default: return p.model ?? '';
  }
}

export function Measurements() {
  const parts = doc.value.parts.filter(p => p.type !== 'gnd');
  const r = readings.value;
  return (
    <section class="panel">
      <h2>Measurements <span class="pill"><i class={running.value ? '' : 'off'} />{running.value ? 'Live' : 'Paused'}</span></h2>
      {parts.length === 0 ? <div class="empty">No parts yet.</div> : (
        <table class="meas">
          <thead><tr><th>Part</th><th>Value</th><th>V</th><th>I</th><th>P</th></tr></thead>
          <tbody>
            {parts.map(p => {
              const x = r[p.id];
              return (
                <tr key={p.id} class={selection.value.includes(p.id) ? 'sel' : ''} onClick={() => { selection.value = [p.id]; }}>
                  <td class="m-id">{p.id}</td><td class="m-val">{valueOf(p)}</td>
                  <td class="fig">{x ? eng(x.v, 'V') : '–'}</td><td class="fig">{x ? eng(x.i, 'A') : '–'}</td><td class="fig">{x ? eng(x.p, 'W') : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
