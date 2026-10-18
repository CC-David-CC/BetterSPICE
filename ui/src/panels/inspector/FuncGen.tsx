// Inspector editor for the function generator sources (vfunc / ifunc): waveform buttons, a live preview drawn from
// the same waveform code the engines use (engine/funcgen.ts), and the fields that apply to the chosen waveform.
import { setParam, type Part } from '@/shell/adapters';
import { eng, parseEng } from '@/shell/format';
import { EngInput } from '@/shell/EngInput';
import { FUNC_WAVES, FUNC_LEVELS, funcShape, funcWaveOf, shapePoints, type FuncWave } from '@/engine/funcgen';
import { CATALOG } from '@/editor';

const W = 300, H = 120, PL = 46, PR = 8, PT = 10, PB = 20;

function Preview({ part, current }: { part: Part; current: boolean }) {
  const p = { ...(CATALOG[part.type]?.params ?? {}), ...(part.p ?? {}) };
  const sh = funcShape(p, part.variant, current);
  const T = sh.kind === 'sin' ? 1 / sh.freq : sh.period;
  const pts = shapePoints(sh, 0, 2, 500);
  const unit = current ? 'A' : 'V';
  let lo = Infinity, hi = -Infinity;
  for (const [, v] of pts) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  // always show 0 so "from 0" and "centred" read at a glance
  const yLo = Math.min(lo, 0), yHi = Math.max(hi, 0);
  const pad = (yHi - yLo || 1) * 0.12;
  const y0 = yLo - pad, y1 = yHi + pad;
  const X = (t: number) => PL + (t / (2 * T)) * (W - PL - PR);
  const Y = (v: number) => PT + (1 - (v - y0) / (y1 - y0)) * (H - PT - PB);
  const d = pts.map(([t, v], k) => `${k ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  return (
    <svg class="fg-prev" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Preview: ${funcWaveOf(p, part.variant)} from ${eng(lo, unit)} to ${eng(hi, unit)}, period ${eng(T, 's')}`}>
      <rect x={PL} y={PT} width={W - PL - PR} height={H - PT - PB} class="fg-frame" />
      {[1, 2, 3].map(k => <line key={k} x1={X((k * T) / 2)} x2={X((k * T) / 2)} y1={PT} y2={H - PB} class="fg-grid" />)}
      <line x1={PL} x2={W - PR} y1={Y(0)} y2={Y(0)} class="fg-zero" />
      {hi !== lo && <line x1={PL} x2={W - PR} y1={Y(hi)} y2={Y(hi)} class="fg-lvl" />}
      {hi !== lo && <line x1={PL} x2={W - PR} y1={Y(lo)} y2={Y(lo)} class="fg-lvl" />}
      <path d={d} class="fg-wave" />
      <text x={PL - 5} y={Y(hi) + 3} class="fg-t r">{eng(hi, unit)}</text>
      {Math.abs(Y(lo) - Y(hi)) > 10 && <text x={PL - 5} y={Y(lo) + 3} class="fg-t r">{eng(lo, unit)}</text>}
      {Math.abs(Y(0) - Y(hi)) > 10 && Math.abs(Y(0) - Y(lo)) > 10 && <text x={PL - 5} y={Y(0) + 3} class="fg-t r">0</text>}
      <text x={PL} y={H - 6} class="fg-t">0</text>
      <text x={X(T)} y={H - 6} class="fg-t c">{eng(T, 's')}</text>
      <text x={W - PR} y={H - 6} class="fg-t r">{eng(2 * T, 's')}</text>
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
  return (
    <div class="fg">
      <div class="fg-waves" role="radiogroup" aria-label="Waveform">
        {FUNC_WAVES.map(w => <button key={w.id} role="radio" aria-checked={wave === w.id} class={wave === w.id ? 'on' : ''} onClick={() => setWave(w.id)}>{w.label}</button>)}
      </div>
      <Preview part={part} current={current} />
      <div class="fg-sum">{eng(lo, unit)} … {eng(hi, unit)}{wave === 'square' || wave === 'triangle' ? ` · duty ${Math.round(Number(p.duty ?? 0.5) * 1000) / 10} %` : ''}</div>
      <Num part={part} k="freq" label="Frequency" unit="Hz" def={1e3} />
      <Num part={part} k={ppKey} label="Amplitude (peak to peak)" unit={unit} def={current ? 2e-3 : 5} />
      <div class="insp-field">
        <label class="insp-lab" for="fg-levels">Levels</label>
        <select id="fg-levels" class="input" value={levels} onChange={e => setParam(part.id, 'levels', (e.currentTarget as HTMLSelectElement).value)}>
          {FUNC_LEVELS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      {levels === 'custom' && <Num part={part} k="offset" label="Offset (mid level)" unit={unit} def={0} />}
      {(wave === 'square' || wave === 'triangle') && <Num part={part} k="duty" label={wave === 'square' ? 'Duty cycle (high time)' : 'Symmetry (rising part)'} unit="%" def={0.5} scale={100} />}
      {wave === 'square' && <Num part={part} k="rise" label="Rise time" unit="s" def={1e-9} />}
      {(wave === 'square' || wave === 'sawtooth') && <Num part={part} k="fall" label="Fall time" unit="s" def={wave === 'sawtooth' ? 1 / Number(p.freq || 1e3) / 1000 : 1e-9} />}
      <Num part={part} k="phase" label="Phase" unit="°" def={0} />
      <Num part={part} k="delay" label="Start delay" unit="s" def={0} />
    </div>
  );
}
