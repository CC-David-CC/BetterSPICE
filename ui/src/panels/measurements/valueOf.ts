// The value column of the Measurements panel: "4.7 µF", "12 V · 50 Hz", the model name.
import { eng } from '@/shell/format';
import { partNum } from '@/engine/format';
import { potText } from '@/engine/pot';
import { batteryVoc } from '@/engine/sourcewave';
import { CATALOG } from '@/editor/symbols/catalog';
import { PARAMS } from '@/panels/inspector/params';
import type { BscPart } from '@/engine/types';
import { dutyText, pulseDuty, sourceDuty } from '@/engine/duty';

/** " · 50 %" for a function generator on its square wave (the duty next to the period, V1) */
const withDuty = (part: { type: string; variant?: string; p?: Record<string, unknown> }, duty: number) => (isFinite(sourceDuty(part.type, part.variant, { ...(part.p ?? {}), duty })) ? ` · ${dutyText(duty)}` : '');

export function valueOf(part: { type: string; variant?: string; p?: Record<string, unknown> }): string {
  const p = { type: part.type, p: part.p ?? {}, model: typeof part.p?.model === 'string' ? part.p.model as string : undefined };
  // a value set as text in a file ("10k"), read as the engine reads it, or not set: the value the engine runs (the
  // Inspector's default), not the placing default of the palette (a capacitor without `c` runs 1 µF, not 10 µF)
  const n = (k: string) => partNum(p.p[k] ?? PARAMS[p.type]?.find(d => d.key === k)?.def ?? CATALOG[p.type]?.params?.[k], NaN, p.type, k);
  switch (p.type) {
    case 'res': return eng(n('r'), 'Ω');
    case 'cap': return eng(n('c'), 'F');
    case 'ind': return eng(n('l'), 'H');
    case 'wireseg': return `${eng(n('len') || 1, 'm')} · ${p.p.mm2 !== undefined ? n('mm2') + ' mm²' : p.p.awg !== undefined ? 'AWG ' + n('awg') : eng(n('d'), 'm')}`;
    case 'vdc': return eng(n('v'), 'V');
    case 'vsin': return `${eng(n('amp'), 'V')} · ${eng(n('freq'), 'Hz')}`;
    case 'vpulse': return `${eng(n('v1') || 0, 'V')}–${eng(n('v2'), 'V')} · ${eng(1 / n('period'), 'Hz')} · ${dutyText(pulseDuty({ period: n('period'), width: n('width'), rise: n('rise'), fall: n('fall') }).duty)}`;
    case 'idc': return eng(n('i'), 'A');
    case 'vsquare': return `${eng(n('vlo') || 0, 'V')}–${eng(n('vhi'), 'V')} · ${eng(n('freq'), 'Hz')} · ${dutyText(n('duty'))}`;
    case 'vfunc': return `${eng(n('vpp'), 'V')}pp · ${eng(n('freq'), 'Hz')}${withDuty(part, n('duty'))}`;
    case 'ifunc': return `${eng(n('ipp'), 'A')}pp · ${eng(n('freq'), 'Hz')}${withDuty(part, n('duty'))}`;
    // a battery with a chemistry has no `v`: its open-circuit voltage at the starting charge (the inspector's figure)
    case 'battery': return eng(batteryVoc(part.variant, { ...(CATALOG.battery?.params ?? {}), ...p.p }).v, 'V');
    case 'pot': return potText(part as BscPart);
    case 'opamp': case 'comparator': case 'ctrl': case 'pwmgen': return p.model ?? (part.p?.fs ? eng(n('fs'), 'Hz') : '');
    case 'switch': return n('closed') ? 'Closed' : 'Open';
    case 'reg': return `${String(p.p.kind ?? 'ldo').toUpperCase()} ${eng(n('vset'), 'V')}`;
    case 'led': return String(p.p.color ?? 'red').replace(/^./, c => c.toUpperCase());
    default: return p.model ?? '';
  }
}
