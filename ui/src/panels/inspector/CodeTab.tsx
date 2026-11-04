// Code tab for the `ctrl` block (Rhai) and the `mcu` part (the MCU language, or an old Rhai program):
// editor (JetBrains Mono), line numbers, colouring, E_SCRIPT error markers; for the MCU language also templates,
// the syntax list and the pin / bus warnings (what to fix in the circuit).
import { useEffect, useRef, useState } from 'preact/hooks';
import { applyOps, setParam, diags, type Part } from '@/shell/adapters';
import { parseEng } from '@/shell/format';
import { EngInput } from '@/shell/EngInput';
import { isRhai } from '@/editor/symbols/ext-pins';
import { tokenize, DEFAULT_CODE, parseScriptPos } from './rhai';
import { tokenizeMcu, SYNTAX, TEMPLATES, DEFAULT_MCU_CODE } from './mculang';
import { hinted, limitReason } from './paramHints';
import { paramRefusal } from '@/engine/wasm';

const QUICK: [string, string, string][] = [['fs', 'Update rate', 'Hz'], ['bits', 'ADC bits', ''], ['vref', 'ADC ref', 'V'], ['inputs', 'Inputs', ''], ['outputs', 'Outputs', '']];
const QDEF: Record<string, number> = { fs: 1e5, bits: 12, vref: 3.3, inputs: 2, outputs: 2 };
const QUICK_MCU: [string, string, string][] = [['vdd', 'DAC full scale', 'V'], ['tick', 'Loop tick', 's'], ['rout', 'Pin resistance', 'Ω']];
const QDEF_MCU: Record<string, number> = { vdd: 3.3, tick: 1e-3, rout: 25 };

export function CodeTab({ part }: { part: Part }) {
  const pp = part.p ?? {};
  const isMcu = part.type === 'mcu';
  const saved = typeof pp.code === 'string' && pp.code ? (pp.code as string) : isMcu ? DEFAULT_MCU_CODE : DEFAULT_CODE;
  const [text, setText] = useState(saved);
  const [lastPart, setLastPart] = useState(part.id);
  const [lastSaved, setLastSaved] = useState(saved);
  if (lastPart !== part.id) { setLastPart(part.id); setLastSaved(saved); setText(saved); }
  // the code changed behind the editor (undo, redo, an AI edit, a reload): show it, unless there are unsaved edits here
  else if (lastSaved !== saved) { setLastSaved(saved); if (text === lastSaved) setText(saved); }
  const hl = useRef<HTMLPreElement>(null);
  const gut = useRef<HTMLDivElement>(null);
  const lang = isMcu && !isRhai(text) ? 'mcu' : 'rhai';
  const tok = lang === 'mcu' ? tokenizeMcu : tokenize;
  const errs = diags.value.filter(d => d.code === 'E_SCRIPT' && d.parts.includes(part.id))
    .map(d => ({ d, pos: parseScriptPos(d.message) }));
  const warns = isMcu ? diags.value.filter(d => (d.code === 'W_MCU_PIN' || d.code === 'W_MCU_BUS') && d.parts.includes(part.id)) : [];
  const errLines = new Set(errs.map(e => e.pos?.line).filter(Boolean) as number[]);
  const lines = text.split('\n');
  const dirty = text !== saved;
  // unsaved code by part id: committed once, by blur, Ctrl+S or the unmount when another part is selected
  const pending = useRef<{ id: string; text: string } | null>(null);
  pending.current = dirty ? { id: part.id, text } : null;
  const commit = () => {
    const p = pending.current;
    pending.current = null;
    if (p) applyOps([{ op: 'set', id: p.id, key: 'code', value: p.text }], 'user', `Edited ${p.id} code`);
  };
  useEffect(() => () => commit(), []);
  const pickTemplate = (k: number) => {
    const t = TEMPLATES[k];
    if (!t) return;
    pending.current = null;
    setText(t.code);
    applyOps([{ op: 'set', id: part.id, key: 'code', value: t.code }], 'user', `${part.id} code: ${t.name} template`);
  };
  const quick = isMcu ? QUICK_MCU : QUICK, qdef = isMcu ? QDEF_MCU : QDEF;

  return (
    <div class="code-tab">
      {(!isMcu || lang === 'mcu') && (
        <div class="code-quick">
          {quick.map(([k, l, u]) => (
            <label key={k} class="cq"><span>{l}</span>
              <EngInput class="input" label={l} unit={u} value={String(pp[k] ?? qdef[k])} validate={x => limitReason(hinted(part.type, { key: k, label: l, def: qdef[k] }).limit, x, u) ?? paramRefusal(part, k, x)} onChange={s => setParam(part.id, k, parseEng(s))} />
            </label>
          ))}
        </div>
      )}
      {isMcu && (
        <div class="code-tools">
          <select class="input" aria-label="Start from a template" value="" onChange={e => { const v = (e.currentTarget as HTMLSelectElement).value; if (v !== '') pickTemplate(Number(v)); (e.currentTarget as HTMLSelectElement).value = ''; }}>
            <option value="">Template…</option>
            {TEMPLATES.map((t, k) => <option key={t.name} value={String(k)}>{t.name}</option>)}
          </select>
          <span class="code-hint">{lang === 'mcu' ? 'Each pin and bus you declare becomes a pin of the chip.' : 'Rhai program (old ctrl API, pins from pinmap).'}</span>
        </div>
      )}
      <div class="code-ed">
        <div class="code-gutter" ref={gut} aria-hidden="true">
          {lines.map((_, i) => <div key={i} class={errLines.has(i + 1) ? 'err' : ''}>{i + 1}</div>)}
        </div>
        <div class="code-area">
          <pre class="code-hl" ref={hl} aria-hidden="true">
            {lines.map((ln, i) => (
              <div key={i} class={errLines.has(i + 1) ? 'err' : ''}>{tok(ln).map((t, j) => <span key={j} class={'tk-' + t.t}>{t.s}</span>)}{'\n'}</div>
            ))}
          </pre>
          <textarea class="code-in" spellcheck={false} value={text} aria-label={`${part.id} ${lang === 'mcu' ? 'MCU' : 'Rhai'} code`} wrap="off"
            onInput={e => setText((e.currentTarget as HTMLTextAreaElement).value)}
            onBlur={commit}
            onScroll={e => { const el = e.currentTarget as HTMLTextAreaElement; if (hl.current) { hl.current.scrollTop = el.scrollTop; hl.current.scrollLeft = el.scrollLeft; } if (gut.current) gut.current.scrollTop = el.scrollTop; }}
            onKeyDown={e => {
              e.stopPropagation();
              const el = e.currentTarget as HTMLTextAreaElement;
              const ind = lang === 'mcu' ? '  ' : '    ';
              if (e.key === 'Tab') { e.preventDefault(); const s = el.selectionStart; setText(text.slice(0, s) + ind + text.slice(el.selectionEnd)); requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + ind.length; }); }
              if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); }
            }} />
        </div>
      </div>
      <div class="code-status">
        {errs.length === 0 ? <span class="ok">{dirty ? 'Edited · applies when you leave the editor or press Ctrl+S' : 'No script errors'}</span> :
          errs.map(({ d, pos }, i) => <span key={i} class="bad">{pos ? `Line ${pos.line}: ` : ''}{pos ? d.message.replace(/^.*?line \d+(?: col \d+)?: /, '').replace(/ Using the JS live engine.*$/, '') : d.message}</span>)}
        {warns.map((d, i) => <span key={'w' + i} class="warn">{d.message} {d.fix}</span>)}
      </div>
      {lang === 'mcu' && (
        <details class="code-ref">
          <summary>Syntax</summary>
          <table>
            <tbody>
              {SYNTAX.map(([c, m]) => <tr key={c}><td><code>{c}</code></td><td>{m}</td></tr>)}
            </tbody>
          </table>
          <p>Numbers take units: 10ms, 100us, 25kHz, 3.3V, 4k7, 50%. Comments start with #. Close every block with end.</p>
        </details>
      )}
    </div>
  );
}
