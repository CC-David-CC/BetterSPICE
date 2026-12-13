// The Faust tab of the bottom dock: plays the program of File > Export Faust (Listen) with a test signal, an audio
// file, the circuit's own sources or a live input (a microphone or an audio interface, with the input's peak, the
// latency and a warning about feedback), its levels in volts, the output routing, the monitor level, the program's
// sliders and the output meters. A slider of a part on the open sheet writes the part too, through the inspector's
// live path (one undo step per drag). Render draws the program against the export's model and the transient analysis
// (FaustScope.tsx); Save WAV saves its outputs. The state and the audio are state/faust.ts; this is only the view.
import { useRef } from 'preact/hooks';
import {
  faustSession, faustPhase, faustMessage, faustSettings, faustControls, faustValues, faustMeter, faustPlaying, faustUpdating, faustFile,
  faustDriveInfo, faustBusy, faustLive, WAV_SECONDS,
  playFaust, stopFaust, setFaustSettings, setFaustControl, closeFaust, faustLinkedPart, loadFaustFile, renderFaustToScope, saveFaustWav,
} from '@/state/faust';
import { FaustScope } from './FaustScope';
import type { SignalKind } from '@/faust/signals';
import type { FaustControl } from '@/faust/compile';
import { dockExtra } from '@/panels/dock-state';
import { activeDoc } from '@/state/circuit';
import { liveStart, livePush, liveEnd } from '@/panels/inspector/ParamSlider';

const PHASE: Record<string, string> = {
  idle: 'Stopped', loading: 'Loading the Faust compiler…', compiling: 'Compiling…', checking: 'Checking the program offline…', playing: 'Playing', error: 'Stopped',
};
const KINDS: [SignalKind, string, string][] = [
  ['sine', 'Sine', 'A sine at the frequency and level set here'],
  ['sweep', 'Sweep', 'A logarithmic sweep from 20 Hz to 20 kHz in 4 s, in a loop'],
  ['noise', 'Noise', 'White noise, in a loop of 2 s'],
  ['impulse', 'Impulses', 'Two impulses a second'],
  ['file', 'File', 'An audio file, in a loop, its channels mixed to one'],
  ['circuit', 'Circuit', "The circuit's own input sources over its simulation time, in volts, in a loop"],
  ['live', 'Live', 'A microphone or an audio interface, as it plays, without the browser voice processing'],
];
const CHANNELS: [string, string][] = [['mix', 'Both, mixed'], ['0', 'First'], ['1', 'Second']];

function fmtV(v: number): string {
  if (v >= 1) return `${v.toFixed(2)} V`;
  if (v >= 1e-3) return `${(v * 1e3).toFixed(1)} mV`;
  return v > 0 ? `${(v * 1e6).toFixed(0)} µV` : '0 V';
}

/** A slider of the program, on a log track when the program marks it so (`[scale:log]`). */
function ControlRow({ c }: { c: FaustControl }) {
  const v = Math.min(c.max, Math.max(c.min, faustValues.value[c.label] ?? c.init));
  const log = c.scale === 'log' && c.min > 0;
  const toPos = (x: number) => (log ? Math.log(x / c.min) / Math.log(c.max / c.min) : (x - c.min) / (c.max - c.min));
  const fromPos = (t: number) => (log ? c.min * (c.max / c.min) ** t : c.min + t * (c.max - c.min));
  const shown = Math.abs(v) >= 1000 ? v.toPrecision(4) : Number(v.toPrecision(3)).toString();
  const part = faustLinkedPart(c.label);
  // the part follows the slider: one write per frame, the drag one undo step
  const set = (x: number) => { setFaustControl(c, x); if (part) livePush(part.part, part.key, x); };
  return (
    <label class="fxp-ctl" title={part ? `Moves ${part.part} in the circuit too` : `Only the program: ${c.label} is not on the open sheet of the circuit this program follows`}>
      <span class="fxp-name">{c.label}</span>
      <input type="range" min={0} max={1} step={0.001} value={toPos(v)} aria-label={`${c.label} slider`}
        onPointerDown={() => { if (part) liveStart(`faust:${part.part}.${part.key}`); }}
        onPointerUp={() => { if (part) liveEnd(); }}
        onKeyUp={() => { if (part) liveEnd(); }}
        onInput={e => set(fromPos(Number((e.currentTarget as HTMLInputElement).value)))} />
      <span class="fxp-val">{shown}{c.unit ? ` ${c.unit}` : ''}</span>
    </label>
  );
}

export function FaustPanel() {
  const picker = useRef<HTMLInputElement>(null);
  const s = faustSession.value;
  if (!s) {
    return <div class="fxp"><p class="muted">File &gt; Export Faust, then Listen, plays the circuit's Faust program here.</p></div>;
  }
  const set = faustSettings.value, phase = faustPhase.value, busy = phase === 'loading' || phase === 'compiling' || phase === 'checking';
  const playing = phase === 'playing', meter = faustMeter.value, pl = faustPlaying.value;
  const sig = set.signal;
  const setSig = (patch: Partial<typeof sig>) => setFaustSettings({ signal: { ...sig, ...patch } });
  const numIn = (label: string, value: number, min: number, max: number, on: (v: number) => void, unit: string) => (
    <label class="fxp-num"><span>{label}</span>
      <input class="input" type="number" value={value} min={min} max={max} step="any" aria-label={label}
        onChange={e => { const v = Number((e.currentTarget as HTMLInputElement).value); if (Number.isFinite(v) && v >= min && v <= max) on(v); }} />{unit}
    </label>
  );
  const sliders = (faustControls.value ?? []).filter(c => c.kind === 'hslider' || c.kind === 'vslider' || c.kind === 'nentry');
  const away = activeDoc.value !== s.tab;
  const file = faustFile.value;
  const pickKind = (k: SignalKind) => { if (k === 'file' && !file) picker.current?.click(); else setSig({ kind: k }); };
  const dr = faustDriveInfo.value, busyOut = faustBusy.value;
  const wavLen = sig.kind === 'file' && file ? 'the whole file' : `${WAV_SECONDS} s`;
  const lv = faustLive.value, isLive = sig.kind === 'live';
  // the input's peak against its full scale: at 1 the interface or the microphone clips
  const inFull = meter && isLive && sig.volts > 0 ? meter.input / sig.volts : 0;
  return (
    <div class="fxp" aria-label="Faust program">
      <div class="fxp-bar">
        <button class={'btn2 sm' + (playing || busy ? '' : ' pri')} onClick={() => void (playing || busy ? stopFaust() : playFaust())}>{playing || busy ? 'Stop' : 'Play'}</button>
        <b class="fxp-title" title={s.text.split('\n')[0]}>{s.base}.dsp</b>
        <span class="muted">({s.method})</span>
        <span class={phase === 'error' ? 'badtxt' : 'muted'} role="status" title={pl?.reexported ? 'A dk program holds its matrices per sample rate: it was exported again at the rate of the audio device.' : undefined}>{PHASE[phase]}{pl && playing ? ` at ${pl.sr} Hz` : ''}{playing && faustUpdating.value ? ', updating the program…' : ''}{playing && away ? ', not following: another circuit is open' : ''}</span>
        <span class="grow" />
        <button class="btn2 sm" disabled={!!busyOut} title="Render the program on the circuit's own sources. Draw it against the Rust model and the transient analysis." onClick={() => void renderFaustToScope()}>{busyOut === 'render' ? 'Rendering…' : 'Render'}</button>
        <button class="btn2 sm" disabled={!!busyOut || isLive} title={isLive ? 'Save WAV needs a test signal, a file or the circuit sources.' : `Render ${wavLen} of the program on this input. Save its outputs as a 32-bit float WAV file, 1.0 = 1 V.`} onClick={() => void saveFaustWav()}>{busyOut === 'wav' ? 'Saving…' : 'Save WAV'}</button>
        <button class="btn2 sm fxp-close" title="Close the Faust tab and release the audio device" onClick={() => { void closeFaust(); dockExtra.value = 'none'; }}>Close</button>
      </div>
      {faustMessage.value && <p class={phase === 'error' ? 'badtxt fxp-msg' : 'muted fxp-msg'}>{faustMessage.value}</p>}
      <div class="fxp-grid">
        <div class="fxp-row"><span class="fxp-k">Signal</span>
          <div class="seg" role="group" aria-label="Signal">{KINDS.map(([k, l, t]) => <button key={k} title={t} aria-pressed={sig.kind === k} onClick={() => pickKind(k)}>{l}</button>)}</div>
          {sig.kind === 'sine' && numIn('Frequency', sig.freq, 1, 20000, v => setSig({ freq: v }), 'Hz')}
          {sig.kind === 'file' && file && <span class="fxp-file" title={`${file.name}: ${(file.buffer.length / file.buffer.sampleRate).toFixed(1)} s, played in a loop, channels mixed to one`}>{file.name}</span>}
          {sig.kind === 'file' && <button class="btn2 sm" onClick={() => picker.current?.click()}>{file ? 'Other file…' : 'Choose a file…'}</button>}
          <input ref={picker} type="file" accept="audio/*,.wav,.flac,.mp3,.ogg,.m4a,.aac" hidden aria-label="Audio file"
            onChange={e => { const el = e.currentTarget as HTMLInputElement; const f = el.files?.[0]; el.value = ''; if (f) void loadFaustFile(f); }} />
          {sig.kind === 'circuit' && <span class="muted">{dr ? dr.inputs.map((id, i) => (dr.sine[i] ? `${id} holds still in the circuit: a 1 kHz sine of 1 V` : `${id} as in the circuit`)).join(', ') + `, ${(dr.seconds * 1000).toFixed(0)} ms in a loop` : "The circuit's sources, in volts"}</span>}
          {isLive && (
            <label class="fxp-num"><span>Input</span>
              <select class="input" value={set.liveDevice} aria-label="Audio input" onChange={e => setFaustSettings({ liveDevice: (e.currentTarget as HTMLSelectElement).value })}>
                <option value="">Default input</option>
                {(lv?.devices ?? []).map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </label>
          )}
          {isLive && (lv?.channels ?? 1) > 1 && (
            <label class="fxp-num"><span>Channel</span>
              <select class="input" value={String(set.liveChannel)} aria-label="Input channel" onChange={e => { const v = (e.currentTarget as HTMLSelectElement).value; setFaustSettings({ liveChannel: v === 'mix' ? 'mix' : v === '1' ? 1 : 0 }); }}>
                {CHANNELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          )}
          {sig.kind !== 'circuit' && numIn(sig.kind === 'file' || isLive ? 'Full scale' : 'Level (peak)', sig.volts, 0.0001, 100, v => setSig({ volts: v }), 'V')}
        </div>
        {isLive && (
          <div class="fxp-row"><span class="fxp-k" />
            <span class="fxp-warn">Use headphones: speakers near the microphone feed the program back into itself.</span>
            {lv && playing && <span class="muted" title="Input to output, as the browser reports it">{lv.label}, latency about {(lv.latency * 1000).toFixed(0)} ms</span>}
            {lv && lv.processing.length > 0 && <span class="fxp-warn">The browser keeps its {lv.processing.join(' and ')} on: the input is not the signal as it is.</span>}
          </div>
        )}
        {s.inputNames.length > 1 && (
          <div class="fxp-row"><span class="fxp-k">Inputs</span>
            <div class="fx-checks" role="group" aria-label="Inputs that get the signal">
              {s.inputNames.map((n, i) => (
                <label key={n}><input type="checkbox" checked={set.inputsOn[i] ?? true} onChange={e => { const on = [...set.inputsOn]; on[i] = (e.currentTarget as HTMLInputElement).checked; setFaustSettings({ inputsOn: on }); }} />{n}</label>
              ))}
            </div>
          </div>
        )}
        <div class="fxp-row"><span class="fxp-k">Outputs</span>
          {(['left', 'right'] as const).map(side => (
            <label key={side} class="fxp-num"><span>{side === 'left' ? 'Left' : 'Right'}</span>
              <select class="input" value={set[side]} aria-label={`${side} channel`} onChange={e => setFaustSettings({ [side]: Number((e.currentTarget as HTMLSelectElement).value) })}>
                {s.outputNames.map((n, k) => <option key={k} value={k}>{n}</option>)}
              </select>
            </label>
          ))}
        </div>
        <div class="fxp-row"><span class="fxp-k">Monitor</span>
          <input type="range" min={-60} max={0} step={1} value={set.monitorDb} aria-label="Monitor level"
            onInput={e => setFaustSettings({ monitorDb: Number((e.currentTarget as HTMLInputElement).value) })} />
          <span class="fxp-val" title="Full scale of the speakers per volt of the program's output. The output is clamped at full scale.">{set.monitorDb} dB per V</span>
          <span class="fxp-meter" aria-label="Output peak">{meter ? `Peak: left ${fmtV(meter.left)}, right ${fmtV(meter.right)}` : ''}</span>
          {meter && isLive && <span class={inFull >= 0.99 ? 'fxp-meter fxp-warn' : 'fxp-meter'} aria-label="Input peak" title="The live input at its peak, against the full scale set above">{`input ${fmtV(meter.input)}, ${Math.round(inFull * 100)} % of full scale`}{inFull >= 0.99 ? ': it clips, lower the gain of the input' : ''}</span>}
        </div>
      </div>
      {sliders.length > 0 && <div class="fxp-ctls" aria-label="Program sliders">{sliders.map(c => <ControlRow key={c.path} c={c} />)}</div>}
      {!faustControls.value && phase === 'idle' && s.method !== 'sos' && <p class="muted fxp-msg">The program's sliders show here after the first Play.</p>}
      <FaustScope />
    </div>
  );
}
