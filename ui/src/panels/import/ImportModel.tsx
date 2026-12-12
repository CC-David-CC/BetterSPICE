// "Model found" card: what Assign model > Add model file (or File > Import model file) shows when the picked files
// are a maker's SPICE model and its symbol. The figures come from the desktop backend (modelImport.ts).
import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { closeDialog, showToast, logActivity } from '@/state/ui';
import { pending, toCard, saveModelImport, useForPart, DS_FIELDS, dsValue, parseValue, deviceRoles, nodeRoles, eng, modelTextProblem, type Card, type Diag } from './modelImport';

/** the symbol for the part type, with the pins named (BJT or MOSFET; other types show no picture) */
function Symbol({ c }: { c: Card }) {
  const stroke = 'var(--text)', pin = 'var(--accent)';
  if (c.device === 'npn' || c.device === 'pnp') return (
    <svg viewBox="0 0 120 120" class="mi-sym" aria-label="Symbol">
      <line x1="10" y1="60" x2="50" y2="60" stroke={stroke} stroke-width="2" />
      <line x1="50" y1="38" x2="50" y2="82" stroke={stroke} stroke-width="3" />
      <line x1="50" y1="50" x2="80" y2="30" stroke={stroke} stroke-width="2" /><line x1="80" y1="30" x2="80" y2="10" stroke={stroke} stroke-width="2" />
      <line x1="50" y1="70" x2="80" y2="90" stroke={stroke} stroke-width="2" /><line x1="80" y1="90" x2="80" y2="110" stroke={stroke} stroke-width="2" />
      {c.device === 'npn' ? <polygon points="80,90 68,88 74,80" fill={stroke} /> : <polygon points="52,71 64,73 58,81" fill={stroke} />}
      <circle cx="10" cy="60" r="3" fill={pin} /><circle cx="80" cy="10" r="3" fill={pin} /><circle cx="80" cy="110" r="3" fill={pin} />
      <text x="12" y="54" class="mi-pn">B</text><text x="86" y="16" class="mi-pn">C</text><text x="86" y="112" class="mi-pn">E</text>
    </svg>
  );
  if (c.device === 'nmos' || c.device === 'pmos') return (
    <svg viewBox="0 0 120 120" class="mi-sym" aria-label="Symbol">
      <line x1="10" y1="70" x2="44" y2="70" stroke={stroke} stroke-width="2" /><line x1="44" y1="40" x2="44" y2="80" stroke={stroke} stroke-width="3" />
      <line x1="54" y1="36" x2="54" y2="48" stroke={stroke} stroke-width="3" /><line x1="54" y1="54" x2="54" y2="66" stroke={stroke} stroke-width="3" /><line x1="54" y1="72" x2="54" y2="84" stroke={stroke} stroke-width="3" />
      <line x1="54" y1="42" x2="80" y2="42" stroke={stroke} stroke-width="2" /><line x1="80" y1="42" x2="80" y2="10" stroke={stroke} stroke-width="2" />
      <line x1="54" y1="78" x2="80" y2="78" stroke={stroke} stroke-width="2" /><line x1="80" y1="78" x2="80" y2="110" stroke={stroke} stroke-width="2" />
      <line x1="54" y1="60" x2="80" y2="60" stroke={stroke} stroke-width="2" /><line x1="80" y1="60" x2="80" y2="78" stroke={stroke} stroke-width="2" />
      {c.device === 'nmos' ? <polygon points="56,60 66,55 66,65" fill={stroke} /> : <polygon points="78,60 68,55 68,65" fill={stroke} />}
      <circle cx="10" cy="70" r="3" fill={pin} /><circle cx="80" cy="10" r="3" fill={pin} /><circle cx="80" cy="110" r="3" fill={pin} />
      <text x="12" y="64" class="mi-pn">G</text><text x="86" y="16" class="mi-pn">D</text><text x="86" y="112" class="mi-pn">S</text>
    </svg>
  );
  return null;
}

const ROLE = { model: 'Model', symbol: 'Symbol', picture: 'Picture', ignored: 'Left out' } as const;

function Refused({ diags, from }: { diags: Diag[]; from: string }) {
  return (
    <div class="dlg mimp" role="dialog" aria-label="No model found">
      <div class="dlg-h"><h2>No model found</h2><span class="pill">From <b>{from}</b></span><span class="x">Esc to close</span></div>
      <div class="mi-b"><ul class="mi-notes">{diags.map((d, i) => <li key={i} class={d.severity === 'Error' ? 'bad' : 'warn'}>{d.message}{d.fix ? ` ${d.fix}` : ''}</li>)}</ul></div>
      <div class="dlg-f"><span class="grow" /><button class="btn2 pri" onClick={closeDialog}>Close</button></div>
    </div>
  );
}

export function ImportModel() {
  const p = pending.value;
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<Diag[] | null>(null);
  const [editPins, setEditPins] = useState(false);
  const [roles, setRoles] = useState<string[] | null>(null);
  const [dsOpen, setDsOpen] = useState(false);
  const [editSym, setEditSym] = useState(false);
  const [editText, setEditText] = useState(false);
  const [text, setText] = useState<string | null>(null);
  // the symbol: the maker's drawing, the built-in one, or the built-in one opened in the symbol editor after adding
  const [sym, setSym] = useState<'file' | 'builtin' | 'draw' | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const backdrop = (body: preact.ComponentChildren) => <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>{body}</div>;
  if (!p) return null;
  const from = p.pile.find(f => f.name.toLowerCase().endsWith('.zip'))?.name ?? p.pile[0]?.name ?? '';
  if (p.busy) return backdrop(<div class="dlg mimp" role="dialog" aria-label="Reading the model"><div class="dlg-h"><h2>Reading the model…</h2><span class="pill">From <b>{from}</b></span></div><div class="mi-b" /></div>);
  if (p.refused || !p.outcome) return backdrop(<Refused diags={p.refused ?? []} from={from} />);
  const c = toCard(p.outcome, p.pile);
  const names = (p.outcome.summary?.pins ?? []).map((x: any) => String(x.name).toUpperCase()) as string[];
  // Pins > Edit gives each SPICE node a device pin (C, B, E ...); a part with no device pin map picks among the node names
  const devRoles = deviceRoles(p.outcome.part);
  const opts = devRoles.length ? devRoles : names;
  const shown = roles ?? (devRoles.length ? nodeRoles(p.outcome.part) : names);
  if (roles) c.rows[0] = ['Pins', roles.map(r => r || '–').join('  '), 'set by you'];
  const makerSym = c.symbolFromFile;
  const modelText: string = p.outcome.part?.model?.spice?.text ?? '';
  const symChoice = sym ?? (makerSym ? 'file' : 'builtin');
  const builtin = symChoice === 'builtin';
  if (sym === 'builtin' && makerSym) { c.rows[2] = ['Symbol', `Built-in ${c.type.split(' ').pop()}`, 'chosen by you']; c.symbolFromFile = false; }
  if (sym === 'draw') { c.rows[2] = ['Symbol', 'Draw my own', 'opens after adding']; c.symbolFromFile = false; }
  const textBad = text !== null ? modelTextProblem(text, String(p.outcome.part?.model?.spice?.name ?? p.outcome.summary?.model ?? '')) : null;
  if (text !== null && text !== modelText) c.rows[1] = [c.rows[1][0], c.rows[1][1], 'edited, kept in this part'];
  const ds = (DS_FIELDS[c.device] ?? []).map(([label, key, slot, unit]) => {
    const v = dsValue(p.outcome!.part, key, slot);
    return { label, key, unit, from: typeof v === 'number' ? eng(v, unit === '°C' ? '' : unit) + (unit === '°C' ? ' °C' : '') : '' };
  });
  // a typed value counts once it reads as a number: one that does not is named, and the part waits for it
  const unread = ds.filter(f => (typed[f.key] ?? '').trim() && parseValue(typed[f.key]) === null);
  const filled = ds.filter(f => ((typed[f.key] ?? '').trim() ? parseValue(typed[f.key]) !== null : !!f.from)).length;
  const twice = shown.find((n, i) => n && shown.indexOf(n) !== i);
  if (twice) c.notes = [{ lvl: 'warn', text: `${twice} is picked twice. Pick each pin once.` }, ...c.notes];
  if (unread.length) c.notes = [...unread.map(f => ({ lvl: 'bad' as const, text: `${f.label}: not a number` })), ...c.notes];
  if (textBad) c.notes = [{ lvl: 'bad', text: textBad }, ...c.notes];
  const hold = !!twice || unread.length > 0 || !!textBad;
  const add = async (place: boolean, to: string | null = null) => {
    setSaving(true); setErr(null);
    const r = await saveModelImport(roles, typed, builtin, text !== null && text !== modelText ? text : null);
    setSaving(false);
    if (!r.ok) { setErr(r.diags); return; }
    const what = to ? await useForPart(r.id, to) : place ? `${r.name} added. Click to place it.` : `${r.name} added to My parts`;
    showToast(what, 3000, { kind: 'ok' }); logActivity('user', what); closeDialog();
    if (place) { const { placeUserPart } = await import('@/editor/userlib'); placeUserPart(r.id); }
    if (symChoice === 'draw') {
      const [{ userParts }, { openSymbolEditorFor }] = await Promise.all([import('@/editor/userlib'), import('@/panels/library/MyParts')]);
      const it = userParts.peek().find(x => x.id === r.id);
      if (it) void openSymbolEditorFor(it);
    }
  };
  return backdrop(
    <div class="dlg mimp" role="dialog" aria-label="Model found">
      <div class="dlg-h"><h2>Model found</h2><span class="pill">From <b>{c.from}</b></span><span class="x">Esc to close</span></div>
      <div class="mi-b">
        <ul class="mi-files">
          {c.files.map(f => <li key={f.name} class={'mi-f ' + f.role}><span class="mi-role">{ROLE[f.role]}</span><b>{f.name}</b>{f.size && <span class="mi-sz">{f.size}</span>}{f.note && <span class="mi-fn">{f.note}</span>}</li>)}
        </ul>
        <div class="mi-main">
          <div class="mi-left"><Symbol c={c} /><span class="mi-cap">{c.symbolFromFile ? 'Symbol from the maker' : 'Built-in symbol'}</span></div>
          <div class="mi-right">
            <div class="mi-title"><b>{c.name}</b><span>{c.type} · {c.maker}</span></div>
            <dl class="mi-rows">{c.rows.map(([k, v, s]) => <Fragment key={k}><dt>{k}</dt><dd><b>{v}</b>{s && <span> · {s}</span>}
              {k === 'Pins' && names.length > 1 && <button class="mi-ed" onClick={() => setEditPins(!editPins)}>{editPins ? 'Done' : 'Edit'}</button>}
              {k === 'Model' && modelText && <button class="mi-ed" onClick={() => { if (text === null) setText(modelText); setEditText(!editText); }}>{editText ? 'Done' : 'Edit'}</button>}
              {k === 'Symbol' && <button class="mi-ed" onClick={() => setEditSym(!editSym)}>{editSym ? 'Done' : 'Edit'}</button>}</dd>
              {k === 'Model' && editText && <div class="mi-edit mi-textw"><textarea class="mi-text" aria-label="Model text" spellcheck={false} value={text ?? modelText}
                onInput={e => setText((e.currentTarget as HTMLTextAreaElement).value)} /><span class="muted">Kept in this part. The maker's file stays as it was.</span>
                {text !== null && text !== modelText && <button class="mi-ed" onClick={() => setText(modelText)}>Undo edits</button>}</div>}
              {k === 'Symbol' && editSym && <div class="mi-edit"><label>Symbol<select value={symChoice} onChange={e => setSym((e.currentTarget as HTMLSelectElement).value as 'file' | 'builtin' | 'draw')}>
                {makerSym && <option value="file">From the maker's file</option>}<option value="builtin">Built-in</option><option value="draw">Draw my own…</option></select></label></div>}
              {k === 'Pins' && editPins && <div class="mi-edit">{shown.map((n, i) => <label key={i}>Pin {i + 1}<select value={n} onChange={e => { const r = [...shown]; r[i] = (e.currentTarget as HTMLSelectElement).value; setRoles(r); }}>{opts.length < shown.length && <option value="">None</option>}{opts.map(x => <option key={x} value={x}>{x}</option>)}</select></label>)}
                <span class="muted">Set them to the datasheet's pinout</span></div>}</Fragment>)}</dl>
            {c.live.length > 0 && <div class="mi-live"><span class="mi-lt">Live view values, from the model card</span>
              <div class="mi-chips">{c.live.map(([k, v]) => <span key={k} class="mi-c"><span>{k}</span><b>{v}</b></span>)}</div>
            </div>}
          </div>
        </div>
        {ds.length > 0 && <div class="mi-ds">
          <div class="mi-ds-h"><span>Datasheet values: {filled} of {ds.length} filled{ds.some(f => f.from) ? ' from the file' : ''}</span>
            <button class="mi-ed" onClick={() => setDsOpen(!dsOpen)}>{dsOpen ? 'Hide' : 'Add missing values'}</button></div>
          {dsOpen && <div class="mi-ds-g">{ds.map(f => <label key={f.key}><span>{f.label}</span><input class={(f.from ? 'from' : '') + (unread.includes(f) ? ' bad' : '')} value={typed[f.key] ?? f.from} placeholder={f.unit ? 'value in ' + f.unit : 'value'}
            onInput={e => setTyped({ ...typed, [f.key]: (e.currentTarget as HTMLInputElement).value })} /></label>)}</div>}
        </div>}
        {(err ?? c.notes).length > 0 && <ul class="mi-notes">{(err ? err.map(d => ({ lvl: 'bad', text: d.message })) : c.notes).map((n, i) => <li key={i} class={n.lvl}>{n.text}</li>)}</ul>}
      </div>
      <div class="dlg-f">
        <span>Saved in My parts, under {c.shelf}.</span><span class="grow" />
        <button class="btn2" onClick={closeDialog}>Cancel</button>
        <button class={'btn2' + (p.to ? '' : ' pri')} disabled={saving || hold} title="Add to My parts" onClick={() => add(false)}>{saving ? 'Adding…' : 'Add part'}</button>
        {p.to
          ? <button class="btn2 pri" disabled={saving || hold} title={`Add to My parts and use for ${p.to}`} onClick={() => add(false, p.to)}>Use for {p.to}</button>
          : <button class="btn2" disabled={saving || hold} onClick={() => add(true)}>Add and place</button>}
      </div>
    </div>
  );
}
