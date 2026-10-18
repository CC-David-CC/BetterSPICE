// Left library: search, vendor / dialect chips, category tree with symbol variants and model rows,
// flat virtualized results for search and "Show all".
import { signal, computed } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { editor } from '@/shell/adapters';
import { activeTool } from '@/state/ui';
import { Icon } from '@/shell/icons';
import { CATEGORIES, type Category, type Variant } from './categories';
import { Sym, PartSym } from './symbols';
import { countsByCat, chips, CHIPS, toggleChip, filterModels, loadCatalog, ensureKinds, ensureAll, CATEGORY_KINDS, totalModels, catalogLoading, type Model } from './catalog';
import { VirtualList } from './VirtualList';
import { examples, openExample, type ExampleEntry } from '@/panels/examples/data';

const query = signal('');
export const openCats = signal<Set<string>>(new Set(['power', 'mosfet', 'opamp']));
export function openAllCategories() { openCats.value = new Set(CATEGORIES.map(c => c.id)); }
const chosen = signal<Record<string, number>>({ power: 0, mosfet: 0, opamp: 1 });
const showAll = signal<number | null>(null);

function placeVariant(v: Variant) { activeTool.value = 'place'; editor.place(v.type, v.variant); }
function placeModel(m: Model) { activeTool.value = 'place'; editor.place(m.type, m.variant, m.mpn); }

const fmtCount = (n: number) => n.toLocaleString('en-US');

function VariantGrid({ cat }: { cat: Category }) {
  const sel = chosen.value[cat.id] ?? -1;
  return (
    <div class="variants">
      {cat.variants.map((v, i) => (
        <button key={v.label} class={'var' + (i === sel ? ' on' : '')} title={`Place ${v.label} (${v.type}${v.variant ? ', ' + v.variant : ''})`}
          onClick={() => { chosen.value = { ...chosen.value, [cat.id]: i }; placeVariant(v); }}>
          <PartSym type={v.type} variant={v.variant} fallback={v.sym} /><span>{v.label}</span>
        </button>
      ))}
    </div>
  );
}

function ModelRow({ m }: { m: Model }) {
  const st = m.status === 'ok' ? 'Verified' : m.status === 'enc' ? 'Encrypted, runs in ngspice only' : 'Converted from another dialect';
  return (
    <button class="mrow" title={`Place ${m.mpn}`} onClick={() => placeModel(m)}>
      <b>{m.mpn}</b><span class="d">{m.desc}{m.mfr ? ' · ' + m.mfr : ''}</span>
      <em class="tag">{m.dialect}</em><i class={'st ' + m.status} title={st} aria-label={st} />
    </button>
  );
}

function CatBody({ cat, ci }: { cat: Category; ci: number }) {
  useEffect(() => { ensureKinds(CATEGORY_KINDS[cat.id] ?? []); }, [cat.id]);
  const sel = chosen.value[cat.id];
  const v = sel !== undefined ? cat.variants[sel] : undefined;
  const all = cat.modelCats.length ? filterModels('', ci, chips.value) : [];
  const byType = v ? all.filter(m => m.type === v.type) : all;
  const list = byType.length ? byType : all;
  const heading = byType.length && v && byType.length !== all.length ? `Models · ${v.label}` : 'Models';
  return (
    <div class="sub">
      {cat.modelCats.length > 0 && <h5>Symbol</h5>}
      <VariantGrid cat={cat} />
      {cat.note && <div class="note">{cat.note}</div>}
      {list.length > 0 && <>
        <h5>{heading}</h5>
        {list.slice(0, 3).map(m => <ModelRow key={m.mpn + m.dialect} m={m} />)}
        <button class="more" onClick={() => { showAll.value = ci; }}>Show all {fmtCount(Math.max(all.length, countsByCat.value[ci]))} →</button>
      </>}
    </div>
  );
}

function Tree() {
  const counts = countsByCat.value;
  return (
    <div class="tree">
      {CATEGORIES.map((c, ci) => {
        const open = openCats.value.has(c.id);
        const n = counts[ci];
        const meta = [c.summary, c.modelCats.length ? fmtCount(n) : c.summary ? '' : `${c.variants.length}`].filter(Boolean).join(' · ');
        return (
          <div key={c.id}>
            <button class={'cat' + (open ? ' open' : '')} aria-expanded={open} onClick={() => {
              const s = new Set(openCats.value); open ? s.delete(c.id) : s.add(c.id); openCats.value = s;
            }}>
              <span class="car">{open ? '▾' : '▸'}</span><Sym name={c.sym} w={22} h={16} /><span class="cl">{c.label}</span><em>{meta}</em>
            </button>
            {open && <CatBody cat={c} ci={ci} />}
          </div>
        );
      })}
    </div>
  );
}

type Row =
  | { k: 'h'; text: string }
  | { k: 'v'; v: Variant; cat: string }
  | { k: 'm'; m: Model }
  | { k: 'e'; e: ExampleEntry };

const results = computed<Row[]>(() => {
  const q = query.value.trim();
  const ci = showAll.value;
  const rows: Row[] = [];
  if (q) {
    const ql = q.toLowerCase();
    const vs: Row[] = [];
    CATEGORIES.forEach(c => c.variants.forEach(v => { if (`${v.label} ${c.label} ${v.type}`.toLowerCase().includes(ql)) vs.push({ k: 'v', v, cat: c.label }); }));
    if (vs.length) rows.push({ k: 'h', text: `Symbols · ${vs.length}` }, ...vs.slice(0, 12));
    const ex = examples.value.filter(e => `${e.name} ${e.description} ${e.category}`.toLowerCase().includes(ql));
    if (ex.length) rows.push({ k: 'h', text: `Examples · ${ex.length}` }, ...ex.slice(0, 6).map(e => ({ k: 'e' as const, e })));
  }
  const ms = filterModels(q, q ? null : ci, chips.value);
  const ld = catalogLoading.value;
  rows.push({ k: 'h', text: `Models · ${fmtCount(ms.length)}${ld ? ` · loading catalog ${ld.done} of ${ld.total}` : ''}` });
  for (const m of ms) rows.push({ k: 'm', m });
  return rows;
});

function Results() {
  const ci = showAll.value;
  return (
    <div class="results">
      {ci !== null && !query.value && (
        <button class="back" onClick={() => { showAll.value = null; }}>← {CATEGORIES[ci].label}</button>
      )}
      <VirtualList items={results.value} resetOn={results.value} rowHeight={44} label="Search results" class="tree-v" render={r => {
        if (r.k === 'h') return <div class="rh">{r.text}</div>;
        if (r.k === 'm') return <ModelRow m={r.m} />;
        if (r.k === 'v') return <button class="mrow vres" onClick={() => placeVariant(r.v)}><PartSym type={r.v.type} variant={r.v.variant} fallback={r.v.sym} w={34} h={24} /><b>{r.v.label}</b><span class="d">{r.cat} symbol</span></button>;
        return <button class="mrow vres" onClick={() => openExample(r.e, false)}><span class="exi">EX</span><b>{r.e.name}</b><span class="d">{r.e.category}</span></button>;
      }} />
    </div>
  );
}

export function Library() {
  useEffect(() => { loadCatalog(); }, []);
  useEffect(() => { if (query.value.trim()) ensureAll(); }, [query.value.trim() !== '']);
  const flat = query.value.trim() !== '' || showAll.value !== null;
  const total = totalModels.value;
  return (
    <aside class="lib" aria-label="Library">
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
