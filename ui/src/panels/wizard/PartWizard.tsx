// Part Wizard: steps from the approved design (the design mockup). Fields come from the
// template JSON with min / typ / max / unit and a datasheet hint per field; live checks; .bspart JSON preview; Save downloads.
import { Fragment } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { closeDialog, showToast, logActivity } from '@/state/ui';
import { downloadText } from '@/shell/files';
import * as D from '@/agent/desktop';
import { eng, parseEng } from '@/shell/format';
import { templates, loadTemplates, sectionOf, familyOf, type Template, type TField } from './templates';
import { families, loadTaxonomy } from '@/panels/library/taxonomy';
import { PartSym } from '@/panels/library/symbols';
import { Icon } from '@/shell/icons';
import { wiz, patch, setValue, resetWizard, STEPS, type PinRow } from './state';
import { buildBspart, runChecks, fileName, isFilled, toJson, fieldNumbers } from './build';
import { TYPE_SYM } from '@/panels/inspector/params';
import { filterModels, loadCatalog, ensureAll, models, partDocs, makerName, type Model } from '@/panels/library/catalog';
import { saveUserPart } from '@/editor/userlib';
import { symbolDocSvg } from '@/editor/symbols/index';
import { placeLibraryItem } from '@/panels/library/MyParts';

/** Opens the symbol editor on the wizard's package pins; "Use in part" stores the symbol in the wizard state. */
export async function editWizardSymbol() {
  const st = wiz.value;
  const { openSymbolEditor } = await import('@/symbol-editor/index');
  openSymbolEditor({
    kind: 'pins', mpn: st.identity.mpn.trim() || st.identity.family.trim() || 'part',
    pins: st.pkg.pins.filter(p => p.number.trim()).map(p => ({ number: p.number.trim(), name: p.name.trim() || p.function.toUpperCase(), function: p.function || undefined })),
    symbol: st.symbol ?? undefined,
    onSave: sym => { patch({ symbol: sym }); showToast(`Symbol ${sym.name || sym.id} added to the part`); },
  });
}

function SymbolCard() {
  const sym = wiz.value.symbol;
  const svg = useMemo(() => { try { return sym ? symbolDocSvg(sym, { width: 120, height: 84 }) : ''; } catch { return ''; } }, [sym]);
  return (
    <div class="fgrp"><h4>Symbol</h4>
      <div class="idrow">
        <span class="nm">Schematic symbol</span>
        <span class="wiz-sym">
          {sym ? <span class="wiz-sym-img" role="img" aria-label={`Symbol ${sym.name || sym.id}`} dangerouslySetInnerHTML={{ __html: svg }} /> : <span class="wiz-sym-none">Built-in symbol of the device type</span>}
          <span class="wiz-sym-btns">
            <button class="btn2 sm" onClick={() => { editWizardSymbol(); }}>Edit symbol…</button>
            {sym && <button class="btn2 sm" onClick={() => patch({ symbol: null })}>Use built-in</button>}
          </span>
        </span>
        <span class="hint"><span>Draw a custom symbol from the pin list above (Symbol editor). It is written into the part's symbol section.</span></span>
      </div>
    </div>
  );
}

// A template is told apart by its kind: several share a name ("ldo", "mcu", "charger", "logic"). Drafts saved before this stored the name.
const isChosen = (t: Template, chosen: string | null) => chosen === t.kind;
const useTemplate = () => templates.value.find(t => t.kind === wiz.value.template) ?? templates.value.find(t => t.name === wiz.value.template);

function FieldRow({ f }: { f: TField }) {
  const st = wiz.value;
  const v = st.values[f.key] ?? {};
  const active = st.focus === f.key;
  return (
    <div class={'frow' + (active ? ' active' : '')}>
      <span class="nm">{f.label}{f.required && <sup>*</sup>}<small>{f.symbol ?? f.key}{f.conditions?.length ? ` · at ${f.conditions.join(', ')}` : ''}</small></span>
      {(['min', 'typ', 'max'] as const).map(c => f.columns.includes(c) ? (
        <input key={c} class={'fin' + (v[c] && !isFinite(parseEng(v[c]!)) ? ' bad' : '')} value={v[c] ?? ''} placeholder="–" aria-label={`${f.label} ${c}`} spellcheck={false}
          onFocus={() => patch({ focus: f.key })} onInput={e => setValue(f.key, c, (e.currentTarget as HTMLInputElement).value)} />
      ) : <span key={c} class="fin na" aria-hidden="true">–</span>)}
      <span class="unit">{f.unit || '–'}</span>
      <span class="hint">
        <label class="pgw" title="Datasheet page"><span>p.</span><input class="pg" value={v.page ?? ''} placeholder="?" aria-label={`${f.label} datasheet page`} onInput={e => setValue(f.key, 'page', (e.currentTarget as HTMLInputElement).value)} /></label>
        <span>{f.datasheet_hint ?? 'See the Electrical Characteristics table.'}</span>
      </span>
    </div>
  );
}

function FieldTable({ fields }: { fields: TField[] }) {
  const groups = [...new Set(fields.map(f => f.group))];
  if (!fields.length) return <div class="empty">This template has no fields on this step.</div>;
  return <>
    {groups.map((g, gi) => (
      <div class="fgrp" key={g}>
        <h4>{g === 'Electrical' ? 'Electrical characteristics' : g}</h4>
        {gi === 0 && <div class="frow hd"><span>Parameter</span><span>Min</span><span>Typ</span><span>Max</span><span>Unit</span><span>Where to find it in the datasheet</span></div>}
        {fields.filter(f => f.group === g).map(f => <FieldRow key={f.key} f={f} />)}
      </div>
    ))}
  </>;
}

/** Catalog kind -> the part template that describes it (a part number typed in the type search starts from it). */
const KIND_TEMPLATE: Record<string, string> = {
  nmos: 'transistor.nmos', pmos: 'transistor.pmos', npn: 'transistor.npn', pnp: 'transistor.pnp', jfet: 'transistor.jfet', diode: 'diode.rectifier',
  zener: 'diode.zener', schottky: 'diode.schottky', led: 'diode.led', opamp: 'analog.opamp', comparator: 'analog.comparator',
  regulator: 'regulator.ldo', reference: 'analog.reference', timer: 'analog.timer555', logic: 'logic.gate',
};
const templateOf = (m: Model) => (m.dialect === 'BSPART' ? partDocs.get(m.mpn)?.kind : undefined) ?? KIND_TEMPLATE[m.kind];

/** Library parts whose part number matches the search ("TL431"): one per part number, with the template to start from. */
function catalogHits(q: string): { m: Model; t: Template }[] {
  models.value; // re-run as the catalog loads
  if (q.trim().length < 3) return [];
  const out: { m: Model; t: Template }[] = [], seen = new Set<string>();
  for (const m of filterModels(q, null, ['All'])) {
    const k = m.mpn.toLowerCase(), t = templates.value.find(x => x.kind === templateOf(m));
    if (!t || seen.has(k) || !m.mpn.toLowerCase().includes(q.trim().toLowerCase().replace(/\s+/g, ''))) continue;
    seen.add(k); out.push({ m, t });
    if (out.length >= 4) break;
  }
  return out;
}

function StepType() {
  const st = wiz.value;
  const [q, setQ] = useState('');
  // a part number is looked up in the whole catalog (loaded once something is typed)
  useEffect(() => { if (q.trim().length >= 3) void loadCatalog().then(() => ensureAll()); }, [q.trim().length >= 3]);
  const hits = catalogHits(q);
  const startFrom = (m: Model, t: Template) => {
    const pins: PinRow[] = (t.pins ?? []).map((fn, i) => ({ number: String(i + 1), name: fn.toUpperCase(), function: fn }));
    patch({ template: t.kind, step: 1, focus: null, pkg: { ...st.pkg, pins },
      identity: { ...st.identity, mpn: m.mpn, manufacturer: makerName(m.mfr) || st.identity.manufacturer, description: m.desc || st.identity.description } });
  };
  const fams = families.value;
  const groups = new Map<string, { label: string; list: Template[] }>();
  const order = [...fams.map(f => f.id), 'other'];
  const ql = q.trim().toLowerCase();
  for (const t of templates.value) {
    if (ql && !`${t.label} ${t.kind} ${t.device}`.toLowerCase().includes(ql)) continue;
    const f = familyOf(t, fams);
    const g = groups.get(f.id) ?? { label: f.label, list: [] };
    g.list.push(t); groups.set(f.id, g);
  }
  const pick = (t: Template) => {
    const pins: PinRow[] = isChosen(t, st.template) ? st.pkg.pins : (t.pins ?? []).map((fn, i) => ({ number: String(i + 1), name: fn.toUpperCase(), function: fn }));
    patch({ template: t.kind, pkg: { ...st.pkg, pins } });
  };
  return <>
    <div class="tpl-search">
      <label class="srch"><Icon name="search" size={18} /><input placeholder={`Search ${templates.value.length} part types`} value={q} aria-label="Search part types" onInput={e => setQ((e.currentTarget as HTMLInputElement).value)} /></label>
    </div>
    {hits.length > 0 && <div class="fgrp"><h4>In the library</h4>
      {hits.map(({ m, t }) => (
        <div class="idrow" key={m.mpn + m.dialect}>
          <span class="nm">{m.mpn}<small>{m.mfr || m.dialect}</small></span>
          <span>{m.mpn} is a {t.label.split(' · ').pop()} in the library{m.desc ? ` (${m.desc})` : ''}.</span>
          <span class="hint"><button class="btn2 sm" onClick={() => startFrom(m, t)}>Start from it</button></span>
        </div>
      ))}
    </div>}
    {order.filter(id => groups.has(id)).map(id => {
      const g = groups.get(id)!;
      return (
        <div class="fgrp" key={id}>
          <h4>{g.label} · {g.list.length}</h4>
          <div class="tpl-grid">
            {g.list.map(t => (
              <button key={t.kind} class={'tpl' + (isChosen(t, st.template) ? ' on' : '')} onClick={() => pick(t)}>
                <PartSym type={t.device} fallback={TYPE_SYM[t.device] ?? 'ic'} />
                <b>{t.label.split(' · ').pop()}</b>
                <span>{t.fields.length} settings, {t.fields.filter(f => f.required).length} needed</span>
              </button>
            ))}
          </div>
        </div>
      );
    })}
    {groups.size === 0 && !hits.length && <div class="empty">No part type or library part matches “{q}”.</div>}
  </>;
}

function TextField({ label, value, onInput, hint, req, ph }: { label: string; value: string; onInput: (v: string) => void; hint: string; req?: boolean; ph?: string }) {
  return (
    <label class="idrow">
      <span class="nm">{label}{req && <sup>*</sup>}</span>
      <input class="input" value={value} placeholder={ph} onInput={e => onInput((e.currentTarget as HTMLInputElement).value)} />
      <span class="hint"><span>{hint}</span></span>
    </label>
  );
}

function StepIdentity() {
  const id = wiz.value.identity;
  const set = (k: keyof typeof id) => (v: string) => patch({ identity: { ...wiz.value.identity, [k]: v } });
  return (
    <div class="fgrp"><h4>Identity</h4>
      <TextField label="Part number (MPN)" req value={id.mpn} onInput={set('mpn')} ph="AP2112K-3.3TRG1" hint="Full orderable part number from the ordering information table, including the voltage option and package suffix." />
      <TextField label="Manufacturer" value={id.manufacturer} onInput={set('manufacturer')} ph="Diodes Incorporated" hint="Company name as printed on the datasheet cover." />
      <TextField label="Family" value={id.family} onInput={set('family')} ph="AP2112" hint="Series name shared by all voltage and package options." />
      <TextField label="Description" value={id.description} onInput={set('description')} ph="600 mA CMOS LDO, 3.3 V, SOT-23-5" hint="One line: what it is, the key ratings and the package." />
      <TextField label="Datasheet URL" value={id.datasheetUrl} onInput={set('datasheetUrl')} ph="https://…" hint="Link to the manufacturer PDF; stored in provenance so anyone can check the numbers." />
      <label class="idrow">
        <span class="nm">Datasheet file</span>
        {D.isDesktop()
          // desktop: the path, so the PDF can be found again; the webview's file input only knows the name
          ? <span class="wiz-pick"><input class="input" value={id.datasheetFile} placeholder="AP2112.pdf" aria-label="Datasheet file" onInput={e => set('datasheetFile')((e.currentTarget as HTMLInputElement).value)} /><button class="btn2 sm" onClick={async e => { e.preventDefault(); const p = await D.pickFile('Datasheet', [{ name: 'PDF', extensions: ['pdf'] }]); if (p) set('datasheetFile')(p); }}>Browse…</button></span>
          : <input class="input" type="file" accept=".pdf" aria-label="Attach datasheet PDF" onChange={e => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; if (f) set('datasheetFile')(f.name); }} />}
        <span class="hint"><span>{id.datasheetFile ? `Attached: ${id.datasheetFile}` : 'Optional. The file name is recorded; keep the PDF next to the .bspart.'}</span></span>
      </label>
    </div>
  );
}

const PIN_FUNCS = ['a', 'b', 'anode', 'cathode', 'c', 'e', 'd', 'g', 's', 'in+', 'in-', 'out', 'v+', 'v-', 'in', 'gnd', 'en', 'ref', 'trig', 'thr', 'dis', 'reset', 'ctrl', 'vcc', 'p1', 'p2', 's1', 's2', 'tab', 'nc', 'other'];

function StepPins({ t }: { t: Template }) {
  const pk = wiz.value.pkg;
  const setPins = (pins: PinRow[]) => patch({ pkg: { ...wiz.value.pkg, pins } });
  // the template's own names first; the generic list without the ones it already has in another case ("IN" and "in"
  // were both offered)
  const funcs = [...new Set([...(t.pins ?? []), ...PIN_FUNCS.filter(f => !(t.pins ?? []).some(p => p.toLowerCase().replace(/−/g, '-') === f))])];
  return <>
    <div class="fgrp"><h4>Package</h4>
      <label class="idrow"><span class="nm">Package name</span><input class="input" value={pk.name} placeholder="SOT-23-5" onInput={e => patch({ pkg: { ...pk, name: (e.currentTarget as HTMLInputElement).value } })} /><span class="hint"><span>Package outline name from the ordering information or the mechanical drawing.</span></span></label>
      <label class="idrow"><span class="nm">Mounting</span>
        <select class="input" value={pk.mounting} onChange={e => patch({ pkg: { ...pk, mounting: (e.currentTarget as HTMLSelectElement).value as 'smd' } })}><option value="smd">Surface mount</option><option value="tht">Through hole</option><option value="other">Other</option></select>
        <span class="hint"><span>How the package attaches to the board.</span></span></label>
    </div>
    <div class="fgrp"><h4>Pins · map each package pin to a live device pin ({(t.pins ?? []).join(', ') || 'see the template'})</h4>
      <div class="prow hd"><span>Pin number</span><span>Name on datasheet</span><span>Function</span><span /></div>
      {pk.pins.map((p, i) => (
        <div class="prow" key={i}>
          <input class="input" value={p.number} aria-label={`Pin ${i + 1} number`} onInput={e => setPins(pk.pins.map((x, j) => j === i ? { ...x, number: (e.currentTarget as HTMLInputElement).value } : x))} />
          <input class="input" value={p.name} aria-label={`Pin ${i + 1} name`} onInput={e => setPins(pk.pins.map((x, j) => j === i ? { ...x, name: (e.currentTarget as HTMLInputElement).value } : x))} />
          <select class="input" value={funcs.find(f => f.toLowerCase() === (p.function || '').toLowerCase()) ?? p.function} aria-label={`Pin ${i + 1} function`} onChange={e => setPins(pk.pins.map((x, j) => j === i ? { ...x, function: (e.currentTarget as HTMLSelectElement).value } : x))}>
            <option value="">Unassigned</option>{funcs.map(f => <option key={f} value={f}>{f}</option>)}
          </select>
          <button class="btn2 sm" onClick={() => setPins(pk.pins.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <button class="btn2 sm addpin" onClick={() => setPins([...pk.pins, { number: String(pk.pins.length + 1), name: '', function: '' }])}>+ Add pin</button>
    </div>
    <SymbolCard />
    <FieldTable fields={t.fields.filter(f => sectionOf(f.group) === 'package')} />
  </>;
}

function StepModel({ t }: { t: Template }) {
  const sp = wiz.value.spice;
  const set = (p: Partial<typeof sp>) => patch({ spice: { ...wiz.value.spice, ...p } });
  return <>
    <div class="fgrp"><h4>Live model</h4>
      <p class="wiz-p">The fast behavioural model for the live view is generated from your fields: device <b>{t.device}</b>{t.reg_kind ? <> with kind <b>{t.reg_kind}</b></> : null}. No extra input is needed.</p>
    </div>
    <div class="fgrp"><h4>SPICE model (optional, used by Simulate)</h4>
      <label class="idrow"><span class="nm">Model file</span><span class="wiz-pick"><input class="input" value={sp.file} placeholder="vendor/AP2112.lib" onInput={e => set({ file: (e.currentTarget as HTMLInputElement).value })} />{D.isDesktop() && <button class="btn2 sm" onClick={async e => { e.preventDefault(); const p = await D.pickFile('SPICE model file', [{ name: 'SPICE models', extensions: ['lib', 'mod', 'sub', 'cir', 'sp', 'spi', 'txt'] }, { name: 'All files', extensions: ['*'] }]); if (p) set({ file: p }); }}>Browse…</button>}</span><span class="hint"><span>Path relative to the .bspart file. Download it from the manufacturer's design resources page.</span></span></label>
      <label class="idrow"><span class="nm">Subcircuit name</span><input class="input" value={sp.subckt} placeholder="AP2112K-3.3" onInput={e => set({ subckt: (e.currentTarget as HTMLInputElement).value })} /><span class="hint"><span>The name after .SUBCKT in the model file.</span></span></label>
      <label class="idrow"><span class="nm">Dialect</span><select class="input" value={sp.dialect} onChange={e => set({ dialect: (e.currentTarget as HTMLSelectElement).value as typeof sp.dialect })}>{['spice3', 'pspice', 'ltspice', 'hspice'].map(d => <option key={d}>{d}</option>)}</select><span class="hint"><span>Which simulator the file was written for; BetterSPICE converts it.</span></span></label>
      <label class="idrow"><span class="nm">Encrypted</span><select class="input" value={sp.encrypted ? 'yes' : 'no'} onChange={e => set({ encrypted: (e.currentTarget as HTMLSelectElement).value === 'yes' })}><option value="no">No</option><option value="yes">Yes</option></select><span class="hint"><span>Encrypted files cannot be converted; Simulate then uses the live model and says so.</span></span></label>
    </div>
    {t.curves && t.curves.length > 0 && (
      <div class="fgrp"><h4>Curves (optional)</h4>
        {t.curves.map(c => (
          <label class="idrow" key={c.key}><span class="nm">{c.label}<small>x in {c.x_unit}, y in {c.y_unit}</small></span>
            <input class="input" value={wiz.value.curves[c.key] ?? ''} placeholder="100 68; 1k 65; 10k 52" onInput={e => patch({ curves: { ...wiz.value.curves, [c.key]: (e.currentTarget as HTMLInputElement).value } })} />
            <span class="hint"><span>{c.datasheet_hint ?? `Read points from the "${c.label}" graph. Pairs "x y" separated by semicolons.`}</span></span></label>
        ))}
      </div>
    )}
  </>;
}

async function savePartToLibrary(json: string) {
  try {
    const it = await saveUserPart(JSON.parse(json));
    logActivity('user', `Saved part ${it.file} to My parts`);
    showToast(`Saved ${it.name} to My parts`, 6000, { kind: 'ok', action: { label: 'Place now', run: () => { closeDialog(); placeLibraryItem(it); } } });
  } catch (e) { showToast(`Could not save to My parts: ${e instanceof Error ? e.message : String(e)}`); }
}

async function savePart(name: string, json: string) {
  try {
    if (D.isDesktop()) {
      const path = await D.saveFile(json + '\n', null, name, [{ name: 'BetterSPICE part', extensions: ['bspart'] }]);
      if (!path) return;
      logActivity('user', `Saved part ${path}`); showToast(`Saved ${path.split(/[\\/]/).pop()}`);
      return;
    }
    downloadText(name, json + '\n'); logActivity('user', `Saved part ${name}`); showToast(`Saved ${name}`);
  } catch (e) { showToast(`Could not save ${name}: ${e instanceof Error ? e.message : String(e)}`); }
}

function StepSave({ json, name, errors }: { json: string; name: string; errors: number }) {
  const [armReset, setArmReset] = useState(false);
  return (
    <div class="fgrp"><h4>Save</h4>
      <p class="wiz-p">The part is written as <b>{name}</b> (BetterSPICE part standard 1.0). Put it in <b>parts/library/</b> or next to your circuit; the library picks it up on the next start.</p>
      {errors > 0 ? <p class="wiz-p badtxt">{errors} check(s) still fail. You can save a draft, but it will not validate until they are fixed.</p> : <p class="wiz-p">All required fields are filled and every check passes.</p>}
      <div class="save-row">
        <button class="btn2 pri" onClick={() => savePart(name, json)}>{D.isDesktop() ? 'Save' : 'Download'} {name}</button>
        <button class="btn2" onClick={() => savePartToLibrary(json)}>Save to My parts</button>
        <button class="btn2" onClick={() => { navigator.clipboard?.writeText(json).then(() => showToast('Copied JSON')).catch(() => showToast('Clipboard not available')); }}>Copy JSON</button>
        <button class={'btn2' + (armReset ? ' danger' : '')} title={armReset ? 'Press again to clear every field' : 'Clear every field and start a new part'}
          onClick={() => { if (!armReset) { setArmReset(true); setTimeout(() => setArmReset(false), 4000); return; } setArmReset(false); resetWizard(); }}>{armReset ? 'Press again to clear' : 'Start over'}</button>
      </div>
    </div>
  );
}

function DropoutPreview({ t }: { t: Template }) {
  const st = wiz.value;
  const f = (k: string) => t.fields.find(x => x.key === k);
  const vout = (f('vout') && (fieldNumbers(f('vout')!, st).typ ?? fieldNumbers(f('vout')!, st).max)) ?? 3.3;
  const vdo = (f('vdo') && (fieldNumbers(f('vdo')!, st).typ ?? fieldNumbers(f('vdo')!, st).max)) ?? 0.25;
  const vinMax = (f('vin') && fieldNumbers(f('vin')!, st).max) ?? 6;
  const X = (v: number) => 40 + (v / vinMax) * 380, Y = (v: number) => 130 - (v / (vout * 1.2)) * 110;
  const knee = vout + vdo;
  const d = `M${X(0)} ${Y(0)} L${X(knee * 0.9)} ${Y(vout * 0.85)} L${X(knee)} ${Y(vout)} L${X(vinMax)} ${Y(vout)}`;
  return (
    <div class="card"><h5>Dropout preview <span>V_OUT vs V_IN</span></h5>
      <svg viewBox="0 0 430 150" role="img" aria-label="Dropout preview">
        <path d="M40 20 L420 20 M40 75 L420 75 M40 130 L420 130 M40 20 L40 130" stroke="var(--rule)" fill="none" />
        <text x="34" y="24" text-anchor="end" class="ax">{eng(vout * 1.2, 'V')}</text><text x="34" y="134" text-anchor="end" class="ax">0</text>
        <text x="40" y="146" class="ax">0 V</text><text x="420" y="146" text-anchor="end" class="ax">{eng(vinMax, 'V')}</text>
        <path d={d} fill="none" stroke="var(--accent)" stroke-width="2" />
        <path d={`M${X(knee)} 20 L${X(knee)} 130`} stroke="var(--muted)" stroke-dasharray="3 3" />
        <text x={Math.min(X(knee) + 6, 330)} y="34" class="lbl">V_DO {eng(vdo, 'V')}</text>
      </svg>
    </div>
  );
}

function JsonPreview({ json, name }: { json: string; name: string }) {
  const lines = json.split('\n');
  return (
    <div class="card"><h5>{name} <span>BetterSPICE part standard 1.0</span></h5>
      <pre class="code">{lines.map((ln, i) => {
        const m = /^(\s*)"([^"]+)":(.*)$/.exec(ln);
        return <div key={i}>{m ? <>{m[1]}<b>{m[2]}</b>:<i>{m[3]}</i></> : ln}</div>;
      })}</pre>
    </div>
  );
}

export function PartWizard() {
  useEffect(() => { loadTemplates(); loadTaxonomy(); }, []);
  const st = wiz.value;
  const t = useTemplate();
  const obj = useMemo(() => buildBspart(st, t), [st, t]);
  const json = useMemo(() => toJson(obj), [obj]);
  const checks = useMemo(() => runChecks(st, t), [st, t]);
  const errors = checks.filter(c => c.level === 'error').length;
  const name = fileName(st);
  const fields = t?.fields ?? [];
  const filled = fields.filter(f => isFilled(f, st)).length;
  const stepDone = (i: number) => i < st.step && !checks.some(c => c.level === 'error' && c.step === i);
  const go = (i: number) => patch({ step: Math.max(0, Math.min(STEPS.length - 1, i)), focus: null });
  const canNext = st.step !== 0 || !!t;
  const elec = fields.filter(f => sectionOf(f.group) === 'electrical' || sectionOf(f.group) === 'noise');
  const therm = fields.filter(f => sectionOf(f.group) === 'thermal');

  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg wiz" role="dialog" aria-label="New part wizard">
        <div class="dlg-h">
          <h2>New part</h2>
          <span class="pill">Template <b>{t?.label ?? 'not chosen'}</b></span>
          <span class="pill">Writes <b>{name}</b></span>
          <span class="x">Esc to close · progress is saved</span>
        </div>
        <div class="steps" role="tablist">
          {STEPS.map((s, i) => (
            <button key={s} role="tab" aria-selected={i === st.step} class={'step' + (i === st.step ? ' on' : stepDone(i) ? ' done' : '')} disabled={i > 0 && !t} onClick={() => go(i)}>
              <i>{stepDone(i) && i !== st.step ? '✓' : i + 1}</i>{s}
            </button>
          ))}
        </div>
        <div class="wiz-b">
          <div class="wiz-form">
            {st.step >= 2 && st.step <= 4 && t && (
              <div class="pdf">
                <span>{st.identity.datasheetFile ? <><b>{st.identity.datasheetFile}</b> attached · </> : null}each field names the table, row and conditions to read</span>
                <span class="pill"><i class={filled ? '' : 'off'} />{filled} of {fields.length} filled</span>
              </div>
            )}
            {st.step === 0 && <StepType />}
            {st.step === 1 && <StepIdentity />}
            {st.step === 2 && <FieldTable fields={elec} />}
            {st.step === 3 && t && <StepPins t={t} />}
            {st.step === 4 && <FieldTable fields={therm} />}
            {st.step === 5 && t && <StepModel t={t} />}
            {st.step === 6 && <StepSave json={json} name={name} errors={errors} />}
          </div>
          <div class="wiz-side">
            {t?.kind === 'regulator.ldo' && <DropoutPreview t={t} />}
            <div class="card"><h5>Checks <span>run as you type</span></h5>
              <div class="check">
                {checks.map((c, i) => <Fragment key={i}><i class={c.level === 'ok' ? '' : c.level === 'warn' ? 'w' : 'e'} /><span class={c.step !== undefined ? 'link' : ''} onClick={() => { if (c.step !== undefined) go(c.step); }}>{c.text}</span></Fragment>)}
              </div>
            </div>
            <JsonPreview json={json} name={name} />
          </div>
        </div>
        <div class="dlg-f wiz-f">
          {/* a disabled Next said nothing about why */}
          {canNext ? <span>Fields marked <b class="req">*</b> are required for simulation. Everything else improves accuracy.</span> : <span>Pick a part type above to start.</span>}
          <span class="grow" />
          <button class="btn2" disabled={st.step === 0} onClick={() => go(st.step - 1)}>Back</button>
          {st.step >= 2 && st.step < 6 && <button class="btn2" onClick={() => go(st.step + 1)}>Skip optional</button>}
          {st.step < 6 ? <button class="btn2 pri" disabled={!canNext} title={canNext ? undefined : 'Pick a part type first'} onClick={() => go(st.step + 1)}>Next: {STEPS[st.step + 1].toLowerCase()}</button>
            : <button class="btn2 pri" onClick={() => savePart(name, json)}>Save {name}</button>}
        </div>
      </div>
    </div>
  );
}
