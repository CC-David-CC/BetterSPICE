// Inspector: selected part header, live V / I / P, parameters with units and sliders, model picker, AI badge.
import { useState } from 'preact/hooks';
import { selection, doc, readingOf, setParam, editor, lastAuthor as docAuthor, type Part } from '@/shell/adapters';
import { gndDomain } from '@/engine/types';
import { floored } from '@/state/sim';
import { lastAuthor } from '@/state/ui';
import { eng, parseEng } from '@/shell/format';
import { potSplit } from '@/engine/pot';
import { EngInput } from '@/shell/EngInput';
import { Sym } from '@/panels/library/symbols';
import { models } from '@/panels/library/catalog';
import { PARAMS, TYPE_NAME, TYPE_SYM, basicDefs, type ParamDef } from './params';
import { openModelDialog } from '@/panels/model/ModelDialog';
import { quickKindOf } from '@/panels/model/quick';
import { TlineExtra, TlineGeo, tlineDefs } from './tline';
import { ParamSlider } from './ParamSlider';

function advancedCount(part: Part, defs: ParamDef[]) {
  const keys = new Set([...defs.map(d => d.key), ...Object.keys(CATALOG[part.type]?.params ?? {}), ...Object.keys(part.p ?? {})]);
  ['model', 'code', 'pinmap'].forEach(k => keys.delete(k));
  return keys.size;
}
import { CodeTab } from './CodeTab';
import { basicDefaultsFor } from './basicDefaults';
import { applyOps, describeIds, parseWireId } from '@/state/circuit';
import { readoutFrame, pointV, probeValue } from '@/state/sim';
import { CATALOG } from '@/editor';
import { SOURCE_TYPES, isSourceType } from '@/editor/retype';
import { SourceFields } from './FuncGen';
import { LiveValues } from './LiveValues';
import { WireFields } from './WireFields';
import { PREVIEW_TYPES } from '@/engine/sourcewave';

/** Fields for types without a hand-written definition: numeric defaults from the editor catalog. */
function catalogDefs(type: string): ParamDef[] {
  const p = CATALOG[type]?.params ?? {};
  return Object.entries(p).filter(([, v]) => typeof v === 'number' || typeof v === 'string' && v.length < 40)
    .map(([key, v]) => ({ key, label: key.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()), def: v as number | string, ...(typeof v === 'string' ? { text: true } : {}) }));
}
import { addToScope } from '@/panels/scope/scope-state';


function Field({ part, d, all }: { part: Part; d: ParamDef; all?: Part[] }) {
  const typical = basicDefaultsFor(part.type, part.variant);
  const rawOf = (p: Part) => p.p?.[d.key] ?? typical?.[d.key] ?? d.def;
  const raw = rawOf(part);
  // several parts of one type selected: the field edits all of them (one undo step) and says "mixed" where they differ
  const many = all && all.length > 1 ? all : null;
  const mixed = !!many && many.some(p => String(rawOf(p)) !== String(raw));
  const set = (value: unknown) => {
    if (!many) { setParam(part.id, d.key, value); return; }
    applyOps(many.map(p => ({ op: 'set', id: p.id, key: d.key, value })), 'user', { summary: `${d.label} of ${many.map(p => p.id).join(', ')}` });
  };
  if (d.options) {
    return (
      <div class="insp-field">
        <label class="insp-lab" for={`f-${d.key}`}>{d.label}</label>
        <select id={`f-${d.key}`} class="input" value={mixed ? '' : String(raw)} onChange={e => { const v = (e.currentTarget as HTMLSelectElement).value; if (v !== '') set(isFinite(Number(v)) ? Number(v) : v); }}>
          {mixed && <option value="">mixed</option>}
          {d.options.map(o => <option key={o} value={o}>{o === '0' ? 'No' : o === '1' ? 'Yes' : o}</option>)}
        </select>
        {d.note && <span class="insp-note">{d.note}</span>}
      </div>
    );
  }
  if (d.text || (typeof raw === 'string' && !isFinite(parseEng(raw)))) {
    // a ground's name: suggest the isolated domains in use and the next free one
    const doms = part.type === 'gnd' && d.key === 'net' ? groundNames() : null;
    return (
      <div class="insp-field">
        <label class="insp-lab" for={`f-${d.key}`}>{d.label}</label>
        <input id={`f-${d.key}`} class="input insp-in" value={mixed ? '' : String(raw)} placeholder={mixed ? 'mixed' : doms ? 'main ground' : undefined} list={doms ? 'f-gnd-names' : undefined} onChange={e => set((e.currentTarget as HTMLInputElement).value.trim())} />
        {doms && <datalist id="f-gnd-names">{doms.map(n => <option key={n} value={n} />)}</datalist>}
        {d.note && <span class="insp-note">{d.note}</span>}
      </div>
    );
  }
  const v = typeof raw === 'number' ? raw : parseEng(String(raw));
  return (
    <div class={'insp-field' + (d.main ? ' main' : '')}>
      <label class="insp-lab" for={`f-${d.key}`}>{d.label}</label>
      <EngInput id={`f-${d.key}`} class="input insp-in" label={d.label} unit={d.unit} value={mixed ? 'mixed' : isFinite(v) ? String(v) : '∞'} onChange={s => set(parseEng(s))} />
      {isFinite(v) && !many && <ParamSlider part={part} k={d.key} label={d.label} v={v} unit={d.unit} dmin={d.min} dmax={d.max} def={typeof (typical?.[d.key] ?? d.def) === 'number' ? Number(typical?.[d.key] ?? d.def) : undefined} />}
    </div>
  );
}

/** Isolated ground names in the circuit, then the next free ISOn (a new domain). */
function groundNames(): string[] {
  const used = [...new Set(doc.value.parts.filter(p => p.type === 'gnd').map(p => gndDomain(p.p)).filter(Boolean))];
  let k = 1;
  while (used.includes(`ISO${k}`)) k++;
  return [...used, `ISO${k}`];
}

function ModelPicker({ part }: { part: Part }) {
  const list = models.value.filter(m => m.type === part.type).slice(0, 400);
  const model = typeof part.p?.model === 'string' ? (part.p.model as string) : '';
  if (!list.length && !model) return null;
  return (
    <div class="insp-field">
      <label class="insp-lab" for="f-model">Model</label>
      <select id="f-model" class="input" value={model} onChange={e => setParam(part.id, 'model', (e.currentTarget as HTMLSelectElement).value || undefined)}>
        <option value="">Ideal / parameters below</option>
        {model && !list.some(m => m.mpn === model) && <option value={model}>{model}</option>}
        {list.map(m => <option key={m.mpn} value={m.mpn}>{m.mpn} · {m.desc}</option>)}
      </select>
    </div>
  );
}

/** A potentiometer's two resistances at the wiper, as the engine uses them. */
function PotSplit({ part }: { part: Part }) {
  const { ra, rb } = potSplit(part);
  return (
    <div class="insp-read">
      <div class="stat"><div class="stat-lab">A → wiper</div><div class="stat-fig">{eng(ra, 'Ω')}</div></div>
      <div class="stat"><div class="stat-lab">Wiper → B</div><div class="stat-fig">{eng(rb, 'Ω')}</div></div>
    </div>
  );
}

/** Live V / I / P: its own component so only it re-renders at 10 Hz. */
function Readouts({ id }: { id: string }) {
  const r = readingOf(id);
  return (
    <div class="insp-read">
      <div class="stat" title={r ? eng(r.v, 'V', 6) : undefined}><div class="stat-lab">Voltage</div><div class="stat-fig">{r ? eng(floored(r.v, 'V'), 'V') : '–'}</div></div>
      <div class="stat" title={r ? eng(r.i, 'A', 6) : undefined}><div class="stat-lab">Current</div><div class="stat-fig">{r ? eng(floored(r.i, 'A'), 'A') : '–'}</div></div>
      <div class="stat" title={r ? eng(r.p, 'W', 6) : undefined}><div class="stat-lab">Power</div><div class="stat-fig">{r ? eng(floored(r.p, 'W'), 'W') : '–'}</div></div>
    </div>
  );
}

export function Inspector() {
  const [tab, setTab] = useState<'params' | 'code'>('params');
  const sel = selection.value;
  const id = sel.find(i => doc.value.parts.some(p => p.id === i)) ?? sel[0];
  const part = id ? doc.value.parts.find(p => p.id === id) : undefined;
  if (!part && sel.length) return <OtherSelection ids={sel} />;
  if (!part) return <div class="empty">Select a part to edit it while the simulation runs.</div>;
  const who = docAuthor.value[part.id] ?? lastAuthor.value[part.id];
  const tl = tlineDefs(part);
  const defs = tl ?? PARAMS[part.type] ?? catalogDefs(part.type);
  const isCtrl = part.type === 'ctrl';
  // every selected element is a part of this type: edit them together (plain parameter fields only)
  const selParts = sel.map(i => doc.value.parts.find(p => p.id === i)).filter((p): p is Part => !!p);
  const group = sel.length > 1 && selParts.length === sel.length && selParts.every(p => p.type === part.type && p.variant === part.variant)
    && !tl && part.type !== 'wireseg' && !PREVIEW_TYPES.has(part.type) && !isCtrl ? selParts : null;
  // ground, flags, labels and other parts with nothing to set: no model or parameter rows
  const bare = defs.length === 0 && Object.keys(part.p ?? {}).length === 0 && !Object.keys(CATALOG[part.type]?.params ?? {}).length;
  // an isolated ground's isolation belongs to its domain: shown and set for every symbol of it; the main ground has none
  const dom = part.type === 'gnd' ? gndDomain(part.p) : '';
  const domParts = dom ? doc.value.parts.filter(p => p.type === 'gnd' && gndDomain(p.p) === dom) : null;
  const shownDefs = (ds: ParamDef[]) => (part.type === 'gnd' && !dom ? ds.filter(d => d.key !== 'r_iso' && d.key !== 'c_iso') : ds);
  // keyed by part: a field being typed in belongs to its part, never to the next one selected (an AI select, a reload)
  return (
    <div class="insp" key={group ? sel.join(' ') : part.id}>
      <div class="insp-head">
        <span class="insp-icon"><Sym name={part.type === 'gnd' && gndDomain(part.p) ? 'gndIso' : TYPE_SYM[part.type] ?? 'reg'} w={30} h={22} /></span>
        <div class="insp-t">
          <div class="insp-title">{group ? `${group.length} × ${TYPE_NAME[part.type] ?? CATALOG[part.type]?.name ?? part.type}` : part.id}{!group && who && who.startsWith('ai:') && <span class="ai-badge" title={`Last edited by ${who.slice(3)}`}>AI · {who.slice(3)}</span>}</div>
          <div class="insp-type">{part.type === 'gnd' ? (gndDomain(part.p) ? `Isolated ground · ${gndDomain(part.p)}` : 'Main ground') : <>{TYPE_NAME[part.type] ?? CATALOG[part.type]?.name ?? part.type}{part.variant ? ` · ${part.variant}` : ''}</>}{typeof part.p?.model === 'string' ? ` · ${part.p.model}` : ''}</div>
        </div>
      </div>
      {group ? <div class="insp-note multi">Editing {group.map(p => p.id).join(', ')} together; a value set here goes to all of them.</div>
        : selection.value.length > 1 && <div class="insp-note multi">{selection.value.length} parts selected; showing {part.id}.</div>}
      {/* the main ground is 0 V by definition: no readouts and nothing to add to a scope */}
      {!group && !(part.type === 'gnd' && !dom) && <Readouts id={part.id} />}
      {!group && <LiveValues part={part} />}
      {part.type === 'pot' && <PotSplit part={part} />}
      {isCtrl && (
        <div class="insp-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'params'} class={tab === 'params' ? 'on' : ''} onClick={() => setTab('params')}>Parameters</button>
          <button role="tab" aria-selected={tab === 'code'} class={tab === 'code' ? 'on' : ''} onClick={() => setTab('code')}>Code</button>
        </div>
      )}
      {isCtrl && tab === 'code' ? <CodeTab part={part} /> : bare ? null : (
        <div class="insp-fields">
          {!group && part.type !== 'gnd' && <div class="insp-model">
            <span class="insp-lab">Model</span>
            <span class="mname">{typeof part.p?.model === 'string' && part.p.model ? part.p.model : 'Generic (no vendor model)'}</span>
            <button class="insp-btn" onClick={() => openModelDialog(part.id, 'library')}>Assign model…</button>
          </div>}
          {isSourceType(part.type) && (
            <div class="insp-field wide">
              <label class="insp-lab" for="f-srctype">Source type</label>
              <select id="f-srctype" class="input" value={part.type} onChange={e => setParam(part.id, 'type', (e.currentTarget as HTMLSelectElement).value)}>
                {SOURCE_TYPES.map(s => <option key={s.type} value={s.type}>{s.label}</option>)}
              </select>
            </div>
          )}
          <TlineGeo part={part} />
          {part.type === 'wireseg' ? <WireFields part={part} /> : PREVIEW_TYPES.has(part.type) ? <SourceFields part={part} /> : shownDefs(tl ?? basicDefs(part.type, part.variant, defs)).map(d => <Field key={d.key} part={part} d={d} all={group ?? (domParts && d.key !== 'net' ? domParts : undefined)} />)}
          <TlineExtra part={part} />
          {!group && part.type !== 'gnd' && <div class="insp-more">
            {/* a resistor's "quick model" only restates its value */}
            {quickKindOf(part) && <button class="linkbtn" onClick={() => openModelDialog(part.id, 'quick')}>Quick model from datasheet</button>}
            <button class="linkbtn" onClick={() => openModelDialog(part.id, 'advanced')}>{((n: number) => `All ${n} parameter${n === 1 ? '' : 's'}`)(advancedCount(part, defs))}</button>
          </div>}
          {defs.length === 0 && <div class="insp-note">No editable parameters.</div>}
        </div>
      )}
      <div class="insp-actions">
        {!bare && !group && !(part.type === 'gnd' && !dom) && <button class="insp-btn" onClick={() => addToScope(part.id, editor.addProbe(part.id))}>Add to scope</button>}
        <button class="insp-btn ghost" onClick={() => editor.deleteSelection()}>Delete <kbd>Del</kbd></button>
      </div>
    </div>
  );
}

/** Wires, net labels and probes: what they are and the live voltage there. */
function OtherSelection({ ids }: { ids: string[] }) {
  const first = ids[0];
  let pt: [number, number] | undefined, title = describeIds(ids), kind = 'Selection';
  const w = parseWireId(first);
  if (w) { pt = [w[0], w[1]]; kind = 'Wire'; }
  else if (first.startsWith('l:')) { const m = /@(-?\d+),(-?\d+)$/.exec(first); if (m) pt = [+m[1], +m[2]]; kind = 'Net label'; }
  const probe = first.startsWith('p:') ? doc.value.probes.find(p => 'p:' + p.label === first) : undefined;
  if (probe) { pt = probe.at; kind = 'Probe'; }
  // a probe reads what its tag and the scope show: V(at), V(at) − V(ref) or the current into its part
  const f = readoutFrame.value;
  const v = probe ? (f ? probeValue(probe, f, doc.value) : NaN) : pt ? pointV(pt, f) : NaN;
  const unit = probe?.kind === 'i' ? 'A' : 'V', what = probe?.kind === 'i' ? 'Current' : probe?.kind === 'vd' ? 'Difference' : 'Voltage';
  return (
    <div class="insp" key={ids.join(' ')}>
      <div class="insp-head"><div class="insp-t"><div class="insp-title">{kind}</div><div class="insp-type">{title}</div></div></div>
      <div class="insp-read">
        <div class="stat" title={isFinite(v) ? eng(v, unit, 6) : undefined}><div class="stat-lab">{what}</div><div class="stat-fig">{isFinite(v) ? eng(floored(v, unit), unit) : '–'}</div></div>
        <div class="stat"><div class="stat-lab">Items</div><div class="stat-fig">{ids.length}</div></div>
        <div class="stat"><div class="stat-lab">Grid point</div><div class="stat-fig">{pt ? `${pt[0]}, ${pt[1]}` : '–'}</div></div>
      </div>
      {probe && (
        <label class="insp-check">
          <input type="checkbox" checked={probe.value === true}
            onChange={e => applyOps({ op: 'set', id: first, key: 'value', value: (e.currentTarget as HTMLInputElement).checked || undefined } as any, 'user', { summary: `${probe.label}: value ${(e.currentTarget as HTMLInputElement).checked ? 'shown' : 'hidden'} on the schematic` })} />
          Show value on the schematic
        </label>
      )}
      <div class="insp-actions"><button class="insp-btn ghost" onClick={() => editor.deleteSelection()}>Delete <kbd>Del</kbd></button></div>
    </div>
  );
}
