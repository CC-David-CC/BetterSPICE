// Inspector editor for the function generator sources (vfunc / ifunc): waveform buttons, a live preview drawn from
// the same waveform code the engines use (engine/funcgen.ts), and the fields that apply to the chosen waveform.
import { setParam, type Part } from '@/shell/adapters';
import * as C from '@/state/circuit';
import { eng, parseEng } from '@/shell/format';
import { EngInput } from '@/shell/EngInput';
import { FUNC_WAVES, FUNC_LEVELS, funcShape, funcWaveOf, type FuncWave } from '@/engine/funcgen';
import { sourceWave, wavePoints } from '@/engine/sourcewave';
import { CATALOG } from '@/editor';
import { ParamSlider } from './ParamSlider';

const W = 300, H = 120, PL = 46, PR = 8, PT = 10, PB = 20;

/** Live preview of a source's waveform: the same time function the engines use (engine/sourcewave.ts). */
export function WavePreview({ part }: { part: Part }) {
  const p = { ...(CATALOG[part.type]?.params ?? {}), ...(part.p ?? {}) };
  const w = sourceWave(part.type, part.variant, p);
  if (!w) return null;
  const { pts, span } = wavePoints(w, 500);
  const unit = w.unit;
  let lo = Infinity, hi = -Infinity;
  for (const [, v] of pts) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  // always show 0 so "from 0" and "centred" read at a glance
  const yLo = Math.min(lo, 0), yHi = Math.max(hi, 0);
  const pad = (yHi - yLo || Math.abs(hi) || 1) * 0.12;
  const y0 = yLo - pad, y1 = yHi + pad;
  const X = (t: number) => PL + (t / span) * (W - PL - PR);
  const Y = (v: number) => PT + (1 - (v - y0) / (y1 - y0)) * (H - PT - PB);
  const d = pts.map(([t, v], k) => `${k ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  const timed = w.kind !== 'dc';
  return (
    <svg class="fg-prev" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Waveform preview from ${eng(lo, unit)} to ${eng(hi, unit)}${timed ? ` over ${eng(span, 's')}` : ''}`}>
      <rect x={PL} y={PT} width={W - PL - PR} height={H - PT - PB} class="fg-frame" />
      {[1, 2, 3].map(k => <line key={k} x1={X((k * span) / 4)} x2={X((k * span) / 4)} y1={PT} y2={H - PB} class="fg-grid" />)}
      <line x1={PL} x2={W - PR} y1={Y(0)} y2={Y(0)} class="fg-zero" />
      {hi !== lo && <line x1={PL} x2={W - PR} y1={Y(hi)} y2={Y(hi)} class="fg-lvl" />}
      {hi !== lo && <line x1={PL} x2={W - PR} y1={Y(lo)} y2={Y(lo)} class="fg-lvl" />}
      <path d={d} class="fg-wave" />
      <text x={PL - 5} y={Y(hi) + 3} class="fg-t r">{eng(hi, unit)}</text>
      {hi !== lo && Math.abs(Y(lo) - Y(hi)) > 10 && <text x={PL - 5} y={Y(lo) + 3} class="fg-t r">{eng(lo, unit)}</text>}
      {Math.abs(Y(0) - Y(hi)) > 10 && Math.abs(Y(0) - Y(lo)) > 10 && <text x={PL - 5} y={Y(0) + 3} class="fg-t r">0</text>}
      <text x={PL} y={H - 6} class="fg-t">0</text>
      {timed && <text x={X(span / 2)} y={H - 6} class="fg-t c">{eng(span / 2, 's')}</text>}
      <text x={W - PR} y={H - 6} class="fg-t r">{timed ? eng(span, 's') : 'time'}</text>
    </svg>
  );
}

function Num({ part, k, label, unit, def, scale = 1 }: { part: Part; k: string; label: string; unit: string; def: number; scale?: number }) {
  const raw = part.p?.[k] ?? CATALOG[part.type]?.params?.[k] ?? def;
  const v = (typeof raw === 'number' ? raw : parseEng(String(raw))) * scale;
  return (
    <div class="insp-field">
      <label class="insp-lab" for={`fg-${k}`}>{label}</label>
      <EngInput id={`fg-${k}`} class="input insp-in" label={label} unit={unit} value={isFinite(v) ? String(Number(v.toPrecision(6))) : String(def * scale)}
        onChange={s => { const x = parseEng(s); if (isFinite(x)) setParam(part.id, k, x / scale); }} />
      {isFinite(v) && <ParamSlider part={part} k={k} label={label} v={v / scale} unit={unit} scale={scale} def={def} />}
    </div>
  );
}

export function FuncGenFields({ part }: { part: Part }) {
  const current = part.type === 'ifunc';
  const p = { ...(CATALOG[part.type]?.params ?? {}), ...(part.p ?? {}) };
  const wave = funcWaveOf(p, part.variant);
  const levels = String(p.levels ?? 'from0');
  const setWave = (w: FuncWave) => {
    // the variant is the waveform (library entries, symbol); an explicit `wave` param would override it, so drop it
    if (part.p?.wave !== undefined) setParam(part.id, 'wave', undefined);
    setParam(part.id, 'variant', w);
  };
  const ppKey = current ? 'ipp' : 'vpp', unit = current ? 'A' : 'V';
  const sh = funcShape(p, part.variant, current);
  const lo = sh.kind === 'sin' ? sh.offset - sh.amp : sh.v1, hi = sh.kind === 'sin' ? sh.offset + sh.amp : sh.v2;
  const mid = (lo + hi) / 2;
  return (
    <div class="fg">
      <div class="fg-waves" role="radiogroup" aria-label="Waveform">
        {FUNC_WAVES.map(w => <button key={w.id} role="radio" aria-checked={wave === w.id} class={wave === w.id ? 'on' : ''} onClick={() => setWave(w.id)}>{w.label}</button>)}
      </div>
      <WavePreview part={part} />
      <div class="fg-sum">{eng(lo, unit)} … {eng(hi, unit)}{wave === 'square' || wave === 'triangle' ? ` · duty ${Math.round(Number(p.duty ?? 0.5) * 1000) / 10} %` : ''}</div>
      <Num part={part} k="freq" label="Frequency" unit="Hz" def={1e3} />
      <Num part={part} k={ppKey} label="Amplitude (peak to peak)" unit={unit} def={current ? 2e-3 : 5} />
      {/* the DC offset is always there (it was hidden until Levels was set to Custom): typing one switches Levels to
          Custom in the same undo step; From 0 and Centred stay as one-click presets that set it */}
      <div class="insp-field">
        <label class="insp-lab" for="fg-offset">DC offset (mid level)</label>
        <EngInput id="fg-offset" class="input insp-in" label="DC offset" unit={unit} value={String(Number(mid.toPrecision(6)))}
          onChange={s => { const x = parseEng(s); if (isFinite(x)) C.applyOps([{ op: 'set', id: part.id, key: 'offset', value: x }, { op: 'set', id: part.id, key: 'levels', value: 'custom' }], 'user', { summary: `${part.id} DC offset ${eng(x, unit)}` }); }} />
      </div>
      <div class="insp-field">
        <label class="insp-lab" for="fg-levels">Levels</label>
        <select id="fg-levels" class="input" value={levels} onChange={e => {
          const v = (e.currentTarget as HTMLSelectElement).value;
          // Custom starts from the offset in use, so the waveform does not jump
          if (v === 'custom') C.applyOps([{ op: 'set', id: part.id, key: 'offset', value: mid }, { op: 'set', id: part.id, key: 'levels', value: v }], 'user');
          else setParam(part.id, 'levels', v);
        }}>
          {FUNC_LEVELS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      {(wave === 'square' || wave === 'triangle') && <Num part={part} k="duty" label={wave === 'square' ? 'Duty cycle (high time)' : 'Symmetry (rising part)'} unit="%" def={0.5} scale={100} />}
      {wave === 'square' && <Num part={part} k="rise" label="Rise time" unit="s" def={1e-9} />}
      {(wave === 'square' || wave === 'sawtooth') && <Num part={part} k="fall" label="Fall time" unit="s" def={wave === 'sawtooth' ? 1 / Number(p.freq || 1e3) / 1000 : 1e-9} />}
      <Num part={part} k="phase" label="Phase" unit="°" def={0} />
      <Num part={part} k="delay" label="Start delay" unit="s" def={0} />
    </div>
  );
}

type Def = [key: string, label: string, unit: string, def: number, scale?: number];
const SOURCE_DEFS: Record<string, Def[]> = {
  vdc: [['v', 'Voltage', 'V', 5]],
  battery: [['v', 'Voltage', 'V', 3.7], ['r', 'Internal resistance', 'Ω', 0.05], ['capacity_ah', 'Capacity', 'Ah', 2]],
  idc: [['i', 'Current', 'A', 1e-3]],
  vsin: [['amp', 'Amplitude (peak)', 'V', 5], ['freq', 'Frequency', 'Hz', 50], ['offset', 'DC offset', 'V', 0], ['phase', 'Phase', '°', 0]],
  isin: [['amp', 'Amplitude (peak)', 'A', 1e-3], ['freq', 'Frequency', 'Hz', 50], ['offset', 'DC offset', 'A', 0], ['phase', 'Phase', '°', 0]],
  vsquare: [['vlo', 'Low level', 'V', 0], ['vhi', 'High level', 'V', 5], ['freq', 'Frequency', 'Hz', 1e3], ['duty', 'Duty cycle', '%', 0.5, 100]],
  vpulse: [['v1', 'Low (initial)', 'V', 0], ['v2', 'High (pulsed)', 'V', 5], ['period', 'Period', 's', 1e-5], ['width', 'Pulse width', 's', 5e-6],
    ['rise', 'Rise time', 's', 1e-9], ['fall', 'Fall time', 's', 1e-9], ['delay', 'Start delay', 's', 0]],
};

/** PWL points as editable "time value" lines. */
function PwlField({ part }: { part: Part }) {
  const pts: any[] = Array.isArray(part.p?.points) ? part.p!.points as any[] : (CATALOG.vpwl?.params?.points ?? [[0, 0]]);
  // plain text ("1ms  5V") at full precision: the 3 digits of eng() rounded every point (1.2345 ms -> 1.23 ms) on each blur
  const PRE: Record<number, string> = { 12: 'T', 9: 'G', 6: 'M', 3: 'k', 0: '', [-3]: 'm', [-6]: 'u', [-9]: 'n', [-12]: 'p', [-15]: 'f' };
  const plain = (x: number, u: string) => {
    if (!x || !isFinite(x)) return `${x}${u}`;
    const e = Math.max(-15, Math.min(12, Math.floor(Math.log10(Math.abs(x)) / 3) * 3));
    return `${Number((x / 10 ** e).toPrecision(12))}${PRE[e]}${u}`;
  };
  const text = pts.map(q => `${plain(Number(q[0]), 's')}  ${plain(Number(q[1]), 'V')}`).join('\n');
  const commit = (t: string) => {
    const out: [number, number][] = [];
    for (const line of t.split(/\r?\n/)) {
      const [a, b] = line.trim().split(/[\s,;]+/);
      if (a === undefined || b === undefined) continue;
      const tt = parseEng(a.replace(/s$/, '')), vv = parseEng(b.replace(/V$/, ''));
      if (isFinite(tt) && isFinite(vv)) out.push([tt, vv]);
    }
    if (out.length) setParam(part.id, 'points', out.sort((x, y) => x[0] - y[0]));
  };
  return (
    <div class="insp-field wide-col">
      <label class="insp-lab" for="pwl-pts">Points (time value per line)</label>
      <textarea id="pwl-pts" class="input pwl-ta" rows={Math.min(10, Math.max(3, pts.length + 1))} spellcheck={false} value={text}
        onBlur={e => { const v = (e.currentTarget as HTMLTextAreaElement).value; if (v !== text) commit(v); }}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.currentTarget as HTMLTextAreaElement).blur(); }} />
      <span class="insp-note">e.g. 0 0, 1m 5, 2m 5, 3m 0 — Ctrl+Enter or click away to apply</span>
    </div>
  );
}

/** Every independent source: live preview plus all of its parameters (no "All parameters" dialog needed). */
export function SourceFields({ part }: { part: Part }) {
  if (part.type === 'vfunc' || part.type === 'ifunc') return <FuncGenFields part={part} />;
  const defs = SOURCE_DEFS[part.type];
  return (
    <div class="fg">
      <WavePreview part={part} />
      {part.type === 'vpwl' ? <PwlField part={part} /> : defs?.map(([k, label, unit, def, scale]) => <Num key={k} part={part} k={k} label={label} unit={unit} def={def} scale={scale} />)}
    </div>
  );
}
