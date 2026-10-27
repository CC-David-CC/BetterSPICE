// Left library: search, vendor / dialect chips, taxonomy tree (families -> subcategories -> symbol variants -> models),
// flat virtualized results for search and "Show all".
import { Resizer } from '@/shell/Resizer';
import { signal, computed, effect } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { editor } from '@/shell/adapters';
import { activeTool } from '@/state/ui';
import { Icon } from '@/shell/icons';
import { getCommand, commandsVersion, runCommand } from '@/shell/commands';
import { PartSym } from './symbols';
import { chips, CHIPS, toggleChip, filterModels, loadCatalog, ensureKinds, ensureAll, totalModels, catalogLoading, catalogErrors, countForKinds, whenIdle, statusText, replacedText, models, type Model } from './catalog';
import { families, loadTaxonomy, shardKinds, partInfo, LEVEL_LABEL, type Family, type Subcategory, type TaxPart } from './taxonomy';
import { VirtualList } from './VirtualList';
import { examples, openExample, type ExampleEntry } from '@/panels/examples/data';
import { MyPartsBody, placeLibraryItem } from './MyParts';
import { placeModel, placementOf, placementTarget } from '@/panels/model/ModelDialog';
import { onEngineCaps, probeSimulates } from '@/engine/wasm';
import { placePartPins, CATALOG } from '@/editor/symbols/index';
import { userParts, userPartSvg, type UserPart } from '@/editor/userlib';

const query = signal('');
// QA hooks (tools/qa/library-place.mjs, library-perf.mjs): placement and search over the real catalog
if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('e2e'))
  (window as unknown as { __bsLib: unknown }).__bsLib = { placementOf, placementTarget, statusText, filterModels, models, ensureAll, loadCatalog, chips, query };
/** Engine capability list (type -> variants with physics); null until the WASM engine loaded. */
const caps = signal<Record<string, string[]> | null>(null);
onEngineCaps(c => { caps.value = c; });
function symbolOnly(p: TaxPart): boolean {
  if (!caps.value || TOOL_ITEMS[p.type]) return false;
  let pins: [number, number][];
  try { pins = placePartPins({ type: p.type, variant: p.variant }, [0, 0]); } catch { return false; }
  return probeSimulates(p.type, p.variant, pins, { ...(CATALOG[p.type]?.params || {}) }) === false;
}
// open families, remembered per viewer; a first run opens the everyday ones (Passives, Sources)
const CATS_KEY = 'bs.libOpen';
function savedCats(): string[] { try { const v = JSON.parse(localStorage.getItem(CATS_KEY) || 'null'); return Array.isArray(v) ? v.map(String) : ['passives', 'sources']; } catch { return ['passives', 'sources']; } }
export const openCats = signal<Set<string>>(new Set(savedCats()));
effect(() => { const v = JSON.stringify([...openCats.value]); try { localStorage.setItem(CATS_KEY, v); } catch { /* session only */ } });
export function openAllCategories() { openCats.value = new Set(families.value.map(f => f.id)); }
const chosen = signal<Record<string, number>>({});
const showAll = signal<{ label: string; kinds: string[] } | null>(null);

/** Schematic-only items start their tool (same as the P / N hotkeys) instead of placing a part. */
const TOOL_ITEMS: Record<string, string> = { probe: 'tool.probe', label: 'tool.label' };
function placePart(p: TaxPart) {
  const cmd = TOOL_ITEMS[p.type];
  if (cmd) { runCommand(cmd); return; }
  activeTool.value = 'place'; editor.place(p.type, p.variant);
}
// the part gets what Assign model would give it (library file for Simulate, fitted values, pin map), not just a name
// one formatter: toLocaleString builds a new one per call (~10 ms of the library's first render at startup)
const COUNT_FMT = new Intl.NumberFormat('en-US');
const fmtCount = (n: number) => COUNT_FMT.format(n);

/** Active hotkey of a part type (from the command registry), so the tree only shows keys that really work. */
function activeKey(type: string): string | undefined {
  commandsVersion.value;
  const id = { res: 'place.res', cap: 'place.cap', ind: 'place.ind', diode: 'place.diode', led: 'place.led', npn: 'place.npn', pnp: 'place.pnp', nmos: 'place.nmos', pmos: 'place.pmos',
    njf: 'place.njf', opamp: 'place.opamp', subckt: 'place.subckt', reg: 'place.reg', relay: 'place.relay', switch: 'place.switch', vdc: 'place.vdc', vsin: 'place.vsin',
    vpulse: 'place.vpulse', idc: 'place.idc', gnd: 'tool.gnd', probe: 'tool.probe', label: 'tool.label' }[type];
  return id ? getCommand(id)?.hotkey?.split(' / ')[0] : undefined;
}

function VariantGrid({ sub }: { sub: Subcategory }) {
  const sel = chosen.value[sub.id] ?? -1;
  return (
    <div class="variants">
      {sub.parts.map((p, i) => {
        const info = partInfo(p);
        const so = info.known && symbolOnly(p);
        return (
          <button key={p.type + (p.variant ?? '') + i} class={'var' + (i === sel ? ' on' : '') + (info.known || TOOL_ITEMS[p.type] ? '' : ' planned') + (so ? ' symonly' : '')}
            title={so ? `${info.label}: symbol only. The engine has no simulation model for ${p.type}${p.variant ? ' ' + p.variant : ''} yet; it is drawn and exported but left out of the live simulation.` : TOOL_ITEMS[p.type] ? (p.type === 'probe' ? `${info.label}: starts the probe tool (P). Click a net for its voltage or a two-pin part for its current.` : 'Starts the net label tool (N)') : info.known ? `Place ${info.label} (${p.type}${p.variant ? ', ' + p.variant : ''})` : `${info.label}: planned, not in the editor yet`}
            onClick={() => { chosen.value = { ...chosen.value, [sub.id]: i }; placePart(p); }}>
            <PartSym type={p.type} variant={p.variant} fallback={info.sym} /><span>{info.label}</span>{so && <em class="so">symbol only</em>}
          </button>
        );
      })}
    </div>
  );
}

function EmptyModels({ r }: { r: Extract<Row, { k: 'z' }> }) {
  const set = (t: string) => { query.value = t; };
  return (
    <div class="lib-empty" role="status">
      <b>No model matches “{r.q}”{r.filtered ? ` with the ${chips.value.join(' + ')} filter${chips.value.length > 1 ? 's' : ''}` : ''}.</b>
      {r.filtered && r.withoutFilters > 0 && <span>{r.withoutFilters.toLocaleString('en-US')} match without filters{r.near.length ? `: ${r.near.join(', ')}` : ''}. <button class="more" onClick={() => toggleChip('All')}>Clear filters</button></span>}
      {r.shorter && <span>Nearest search with results: <button class="more" onClick={() => set(r.shorter!)}>{r.shorter}</button></span>}
      {!r.withoutFilters && !r.shorter && <span>Nothing close either. Check the part number, search by function ("ldo 3.3", "opamp rail") or by maker, or build a Quick model from datasheet values (Assign model → Quick model).</span>}
      <button class="more" onClick={() => set('')}>Clear search</button>
    </div>
  );
}

function ModelRow({ m }: { m: Model }) {
  const st = statusText(m);
  const bad = !!m.issue || m.status === 'bad' || m.status === 'enc';
  const rep = replacedText(m);
  return (
    <button class={'mrow' + (m.issue ? ' issue' : '')} title={`Place ${rep ? m.replacedBy!.mpn : m.mpn}${bad ? `. ${st}` : ''}`} onClick={() => { void placeModel(m); }}>
      <b>{m.mpn}</b><span class="d">{rep ? <>{m.origin ? m.origin + ' · ' : ''}{rep}</> : m.issue ? m.issue : <>{m.desc}{m.mfr ? ' · ' + m.mfr : ''}{m.origin ? ' · ' + m.origin : ''}</>}</span>
      <em class="tag">{m.dialect}</em><i class={'st ' + (m.issue ? 'bad' : m.status)} title={st} aria-label={st} />
    </button>
  );
}

function SubBody({ sub }: { sub: Subcategory }) {
  const kinds = shardKinds(sub.models);
  const sel = chosen.value[sub.id];
  const v = sel !== undefined ? sub.parts[sel] : undefined;
  const all = kinds.length ? filterModels('', kinds, chips.value) : [];
  const byType = v ? all.filter(m => m.type === v.type && (!v.variant || !m.variant || m.variant === v.variant)) : all;
  const list = byType.length ? byType : all;
  const key = sub.parts[0] ? activeKey(sub.parts[0].type) : undefined;
  return (
    <div class="subc">
      <h5><span>{sub.label}</span>{key && <kbd>{key}</kbd>}<em class={'lvl ' + sub.level}>{LEVEL_LABEL[sub.level] ?? sub.level}</em></h5>
      <VariantGrid sub={sub} />
      {list.length > 0 && <>
        {list.slice(0, 3).map((m, i) => <ModelRow key={m.mpn + '|' + m.dialect + '|' + i} m={m} />)}
        <button class="more" onClick={() => { showAll.value = { label: sub.label, kinds }; }}>Show all {fmtCount(Math.max(all.length, countForKinds(kinds)))} →</button>
      </>}
    </div>
  );
}

function FamilyBody({ fam }: { fam: Family }) {
  // idle: the open family's catalog shards (MB of JSON) used to load in the same burst as the WASM engine at startup
  useEffect(() => whenIdle(() => { void ensureKinds([...new Set(fam.subcategories.flatMap(s => shardKinds(s.models)))]); }, 1500), [fam.id]);
  return <div class="sub">{fam.subcategories.map(s => <SubBody key={s.id} sub={s} />)}</div>;
}

const FAMILY_SYM: Record<string, [string, string?]> = {
  passives: ['res'], sources: ['vsin'], diodes: ['diode'], transistors: ['nmos', 'enh'], analog: ['opamp', '3pin'], power: ['reg', 'ldo'], electromech: ['switch'],
  protection: ['fuse'], opto: ['led'], sensors: ['ntc'], logic: ['nand'], interface: ['amux'], timing: ['timer555'], mixed: ['adc'], mcu: ['ctrl'],
  connectors: ['header'], rf: ['antenna'], audio: ['speaker'], motors: ['motor_dc'], displays: ['seg7'], measure: ['probe'],
};

function Tree() {
  const mineOpen = openCats.value.has('myparts');
  const nMine = userParts.value.filter(i => i.source === 'user').length;
  return (
    <div class="tree">
      <div>
        <button class={'cat' + (mineOpen ? ' open' : '')} aria-expanded={mineOpen} title="Parts and symbols you or an AI saved, and the shared part library" onClick={() => {
          const s = new Set(openCats.value); mineOpen ? s.delete('myparts') : s.add('myparts'); openCats.value = s;
        }}>
          <span class="car">{mineOpen ? '▾' : '▸'}</span><PartSym type="subckt" fallback="ic" w={22} h={16} /><span class="cl">My parts</span><em>{nMine ? fmtCount(nMine) : 'empty'}</em>
        </button>
        {mineOpen && <MyPartsBody />}
      </div>
      {families.value.map(f => {
        const open = openCats.value.has(f.id);
        const kinds = [...new Set(f.subcategories.flatMap(s => shardKinds(s.models)))];
        const n = kinds.length ? countForKinds(kinds) : 0;
        const meta = n > 0 ? fmtCount(n) : `${f.subcategories.length} groups`;
        const [st, sv] = FAMILY_SYM[f.id] ?? [f.subcategories[0]?.parts[0]?.type ?? 'subckt'];
        return (
          <div key={f.id}>
            <button class={'cat' + (open ? ' open' : '')} aria-expanded={open} title={f.summary} onClick={() => {
              const s = new Set(openCats.value); open ? s.delete(f.id) : s.add(f.id); openCats.value = s;
            }}>
              <span class="car">{open ? '▾' : '▸'}</span><PartSym type={st} variant={sv} fallback={partInfo({ type: st, variant: sv }).sym} w={22} h={16} /><span class="cl">{f.label}</span><em>{meta}</em>
            </button>
            {open && <FamilyBody fam={f} />}
          </div>
        );
      })}
    </div>
  );
}

type Row =
  | { k: 'h'; text: string }
  | { k: 'v'; p: TaxPart; label: string; cat: string; sym: string }
  | { k: 'm'; m: Model }
  | { k: 'e'; e: ExampleEntry }
  | { k: 'u'; u: UserPart }
  | { k: 'z'; q: string; filtered: boolean; withoutFilters: number; near: string[]; shorter?: string };

/** What to offer when a search finds no model: how many match without the filters, part numbers one or two edits
 *  away, or the longest shorter query that matches ("lm317xyz" -> "lm317"). */
function emptyState(q: string, active: string[]): Row {
  const filtered = !active.includes('All');
  const all = filtered ? filterModels(q, null, ['All']) : [];
  const near = [...new Set((all.length ? all : []).map(m => m.mpn))].slice(0, 5);
  let shorter: string | undefined;
  if (!all.length) {
    for (let n = q.length - 1; n >= 3 && !shorter; n--) {
      const t = q.slice(0, n).trim();
      if (t && filterModels(t, null, active).length) shorter = t;
    }
  }
  return { k: 'z', q, filtered, withoutFilters: all.length, near, shorter };
}

const results = computed<Row[]>(() => {
  const q = query.value.trim();
  const sa = showAll.value;
  const rows: Row[] = [];
  if (q) {
    const ql = q.toLowerCase();
    const vs: Row[] = [];
    const seen = new Set<string>();
    for (const f of families.value) for (const s of f.subcategories) for (const p of s.parts) {
      const info = partInfo(p);
      const k = p.type + '|' + (p.variant ?? '');
      if (seen.has(k)) continue;
      if (`${info.label} ${s.label} ${f.label} ${p.type}`.toLowerCase().includes(ql)) { seen.add(k); vs.push({ k: 'v', p, label: info.label, cat: s.label, sym: info.sym }); }
    }
    const us = userParts.value.filter(u => `${u.name} ${u.description ?? ''} ${u.file} ${u.type ?? ''}`.toLowerCase().includes(ql));
    if (us.length) rows.push({ k: 'h', text: `My parts · ${us.length}` }, ...us.slice(0, 12).map(u => ({ k: 'u' as const, u })));
    if (vs.length) rows.push({ k: 'h', text: `Symbols · ${vs.length}` }, ...vs.slice(0, 12));
    const ex = examples.value.filter(e => `${e.name} ${e.description} ${e.category}`.toLowerCase().includes(ql));
    if (ex.length) rows.push({ k: 'h', text: `Examples · ${ex.length}` }, ...ex.slice(0, 6).map(e => ({ k: 'e' as const, e })));
  }
  const ms = filterModels(q, q ? null : sa?.kinds ?? null, chips.value);
  const ld = catalogLoading.value;
  const ce = catalogErrors.value;
  if (ce.length) rows.push({ k: 'h', text: `${ce.length} catalog file${ce.length > 1 ? 's' : ''} did not load, so some models are missing: ${ce.slice(0, 2).join('; ')}` });
  rows.push({ k: 'h', text: `Models · ${fmtCount(ms.length)}${ld ? ` · loading catalog ${ld.done} of ${ld.total}` : ''}` });
  for (const m of ms) rows.push({ k: 'm', m });
  if (q && !ms.length && !ld) rows.push(emptyState(q, chips.value));
  return rows;
});

function Results() {
  const sa = showAll.value;
  useEffect(() => { if (sa) ensureKinds(sa.kinds); }, [sa]);
  return (
    <div class="results">
      {sa && !query.value && <button class="back" onClick={() => { showAll.value = null; }}>← {sa.label}</button>}
      <VirtualList items={results.value} resetOn={sa ?? query.value} rowHeight={44} label="Search results" class="tree-v" render={r => {
        if (r.k === 'h') return <div class="rh">{r.text}</div>;
        if (r.k === 'm') return <ModelRow m={r.m} />;
        if (r.k === 'z') return <EmptyModels r={r} />;
        if (r.k === 'u') return <button class="mrow vres" title={r.u.error ?? `Place ${r.u.name}`} onClick={() => placeLibraryItem(r.u)}><span class="usym" aria-hidden="true" dangerouslySetInnerHTML={{ __html: userPartSvg(r.u.id, { width: 34, height: 24 }) }} /><b>{r.u.name}</b><span class="d">{r.u.source === 'user' ? 'My parts' : 'Part library'}{r.u.description ? ' · ' + r.u.description : ''}</span></button>;
        if (r.k === 'v') return <button class="mrow vres" onClick={() => placePart(r.p)}><PartSym type={r.p.type} variant={r.p.variant} fallback={r.sym} w={34} h={24} /><b>{r.label}</b><span class="d">{r.cat}</span></button>;
        return <button class="mrow vres" onClick={() => openExample(r.e, false)}><span class="exi">EX</span><b>{r.e.name}</b><span class="d">{r.e.category}</span></button>;
      }} />
    </div>
  );
}

export function Library() {
  useEffect(() => { loadCatalog(); loadTaxonomy(); }, []);
  useEffect(() => { if (query.value.trim()) ensureAll(); }, [query.value.trim() !== '']);
  const flat = query.value.trim() !== '' || showAll.value !== null;
  const total = totalModels.value;
  return (
    <aside class="lib" aria-label="Library">
      <Resizer v="--lib-w" edge="right" min={200} max={() => window.innerWidth * 0.45} label="the library" />
      <div class="lib-h">
        <label class="srch">
          <Icon name="search" size={18} />
          <input id="lib-search" placeholder={`Search ${fmtCount(total)} models, parts`} value={query.value}
            aria-label="Search models, parts and examples"
            onInput={e => { query.value = (e.currentTarget as HTMLInputElement).value; }}
            onKeyDown={e => { if (e.key === 'Escape') { query.value = ''; (e.currentTarget as HTMLInputElement).blur(); e.stopPropagation(); } }} />
          <kbd>/</kbd>
        </label>
        <div class="chips" role="group" aria-label="Filter by vendor or dialect">
          {CHIPS.map(c => <button key={c} class={'chip' + (chips.value.includes(c) ? ' on' : '')} aria-pressed={chips.value.includes(c)} onClick={() => toggleChip(c)}>{c}</button>)}
        </div>
      </div>
      {flat ? <Results /> : <Tree />}
    </aside>
  );
}
