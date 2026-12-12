// Languages > Manage language packs… (G1, G2; approved screens lang-dialog, lang-edit, lang-file, lang-save, lang-missing):
// the installed packs, one row each, how complete each is and the one in use. Each pack but English has Edit texts, the
// in-app editor (English beside this language, Missing only, Save). The footer opens the packs folder, makes a new pack
// (a form, a preview of the file and its instructions, then the system Save dialog) and checks the packs (the texts
// each one lacks, which show in English). Picking the language is done in the Languages menu, not here.
// The list is read again each time the dialog opens, so a pack just put in the folder shows up (i18n/packs.ts).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { closeDialog, showToast } from '@/state/ui';
import { installedPacks, activePack, packsFolder, packError, refreshPacks, baselineTexts, packText, wherePlaces, whereLine, savePack, saveNewPack, checkPacks, type LangPack, type PackCheck } from '@/i18n/packs';
import { readPack } from '@/i18n/translate';
import './languages.css';

const num = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');
const q = (s: string) => JSON.stringify(s);

// texts shown in the preview of a new pack, when en.json has them
const PREVIEW = ['File', 'New circuit', 'Open…', 'Manage language packs…', 'Pause', 'Timebase'];

interface Meta { native: string; english: string; code: string; author: string }

/** A new pack: every text of en.json, an empty translation each, the pack's own fields at the top. */
function newPackText(f: Meta): string {
  const o: Record<string, string> = {
    _about: 'Type the translation to the right of each colon.',
    _rules: 'Keep each {x} and % sign.',
    _language_native: f.native, _language_english: f.english, _code: f.code, _author: f.author, _version: '0.1.0',
  };
  for (const s of baselineTexts()) o[s] = '';
  return JSON.stringify(o, null, 1) + '\n';
}

function fileLines(f: Meta): string[] {
  const base = new Set(baselineTexts());
  return [
    '{',
    '  "_about": "Type the translation to the right of each colon.",',
    '  "_rules": "Keep each {x} and % sign.",',
    `  "_language_native": ${q(f.native)},`,
    `  "_language_english": ${q(f.english)},`,
    `  "_code": ${q(f.code)},`,
    `  "_author": ${q(f.author)},`,
    '  "_version": "0.1.0",',
    '',
    ...PREVIEW.filter(s => base.has(s)).map(s => `  ${q(s)}: "",`),
    '  ...',
    '}',
  ];
}

const howTo = (file: string): string[] => [
  'How to translate a BetterSPICE language pack',
  '',
  `1. Open ${file} in any text editor.`,
  '2. Type the translation to the right of each colon.',
  '3. Keep each {x} and % sign exactly as it is.',
  '4. Save the file as UTF-8.',
  '5. Put it in the packs folder: Languages > Manage language',
  '   packs… > Open packs folder.',
  '6. Pick it in the Languages menu. It applies at once.',
  '',
  'To check it: Languages > Manage language packs… > Check packs.',
  'It lists the texts still missing. Those show in English.',
];

function Code({ lines, plain, label }: { lines: string[]; plain?: boolean; label: string }) {
  return (
    <div class="lang-code" role="region" aria-label={label} tabIndex={0} translate={false}>
      <div class="lang-gut" aria-hidden="true">{lines.map((_, i) => <div key={i}>{i + 1}</div>)}</div>
      <pre>{lines.map((l, i) => {
        const m = !plain && /^(\s*)"((?:[^"\\]|\\.)*)": (".*")(,?)$/.exec(l);
        if (m) { const note = m[2].startsWith('_'); return <div key={i}>{m[1]}<span class={note ? 'lc-note' : 'lc-key'}>"{m[2]}"</span>: <span class={note ? 'lc-note' : 'lc-str'}>{m[3]}</span>{m[4]}</div>; }
        return <div key={i}>{l || ' '}</div>;
      })}</pre>
    </div>
  );
}

function Field({ label, value, set, ph }: { label: string; value: string; set: (v: string) => void; ph: string }) {
  return <label class="lang-fld"><span>{label}</span><input class="input" value={value} placeholder={ph} aria-label={label} onInput={e => set((e.currentTarget as HTMLInputElement).value)} /></label>;
}

// the app's frame first (toolbar, timebase, analysis tabs, status bar), then the shell, the panels and the rest; words
// before fragments ("or", ".ac"), labels before sentences; each file's texts in the order they are in it
const FRAME = [/^(Toolbar|Timebase)\./, /^Analysis(Tabs|View)\./, /^StatusBar\./, /^(LanguagesDialog|LanguageMenu)\./];
const FILES = [/^Toolbar\./, /^Timebase\./, /^AnalysisTabs\./, /^AnalysisView\./, /^StatusBar\./, /^Language/];
function byFrame(list: string[], where: Map<string, string>): string[] {
  const rank = (s: string) => {
    const w = where.get(s) ?? '', f = FRAME.findIndex(r => r.test(w));
    const r = f >= 0 ? 0 : w.includes('· shell /') ? 1 : w.includes('· panels/') ? 2 : 3;
    const frag = s.length < 3 || /^[.a-z][a-z]{0,2}$/.test(s), label = s.split(' ').length <= 3;
    return frag ? 2 * r + 9 : 2 * r + (label ? 0 : 1);
  };
  const file = (s: string) => { const w = where.get(s) ?? '', f = FILES.findIndex(r => r.test(w)); return f >= 0 ? f : 9; };
  return [...list].sort((a, b) => rank(a) - rank(b) || file(a) - file(b) || (where.get(a) ?? '').localeCompare(where.get(b) ?? '')
    || (whereLine.get(a) ?? 0) - (whereLine.get(b) ?? 0) || a.length - b.length);
}
const AREAS = ['toolbar labels', 'analysis tabs', 'status bar', 'these dialogs'];
/** The parts of the app a pack's missing texts are in: "toolbar labels, status bar and these dialogs". */
function areas(missing: string[], where: Map<string, string>): string {
  const on = AREAS.filter((_, i) => missing.some(s => FRAME[i].test(where.get(s) ?? '')));
  return on.length < 2 ? on.join('') : on.slice(0, -1).join(', ') + ' and ' + on[on.length - 1];
}

const LIMIT = 300;

/** Edit texts: one row per text of en.json, English beside this language. Missing only shows the texts the pack lacks
 *  (and the ones changed here, so they can still be corrected). */
function PackEditor({ pack, onBack, onSaved }: { pack: LangPack; onBack: () => void; onSaved: () => void }) {
  const base = baselineTexts();
  const orig = useMemo(() => { try { return readPack(pack.id, packText(pack.id) ?? '{}').texts; } catch { return new Map<string, string>(); } }, [pack.id]);
  const [vals, setVals] = useState<Map<string, string>>(() => new Map());
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState(true);
  const [where, setWhere] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  useEffect(() => { void wherePlaces().then(setWhere); }, []);
  const val = (s: string) => vals.get(s) ?? orig.get(s) ?? '';
  const missing = base.filter(s => !val(s).trim()).length;
  const changed = [...vals].filter(([s, v]) => v !== (orig.get(s) ?? '')).length;
  const ql = query.trim().toLowerCase();
  const order = useMemo(() => byFrame(base, where), [base, where]);
  const rows = order.filter(s => (!only || !orig.get(s) || vals.has(s)) && (!ql || (s + ' ' + val(s) + ' ' + (where.get(s) ?? '')).toLowerCase().includes(ql)));
  const save = async () => {
    setBusy(true);
    try {
      const raw = JSON.parse((packText(pack.id) ?? '{}').replace(/^﻿/, '')) as Record<string, unknown>;
      for (const [s, v] of vals) raw[s] = v.trim();
      const p = await savePack(pack.id, JSON.stringify(raw, null, 1) + '\n');
      if (p) { showToast(`Saved ${pack.file}`); setVals(new Map()); onSaved(); }
    } catch (e) { showToast(`Saving ${pack.file} failed: ${(e as Error).message ?? e}`, 6000, { kind: 'warn' }); }
    setBusy(false);
  };
  return (
    <>
      <div class="about-b lang-b">
        <div class="lang-edh">
          <button class="btn2 sm" onClick={onBack}>Back to packs</button>
          <b translate={false}>{pack.native}</b><span translate={false}>{pack.file}</span>
          <span class="grow" />
          <input class="input lang-q" placeholder="Search keys and texts" aria-label="Search keys and texts" value={query} onInput={e => setQuery((e.currentTarget as HTMLInputElement).value)} />
          <label class="lang-chk"><input type="checkbox" checked={only} onChange={() => setOnly(!only)} /><span>Missing only</span></label>
        </div>
        <div class="lang-edsum">
          <b class={missing ? 'warn' : 'ok'}>{missing ? `${num(missing)} texts missing` : 'No texts missing'}</b>
          {changed > 0 && <span>{`${changed} changed, not saved yet`}</span>}
        </div>
        <div class="lang-tbl" role="table" aria-label={`Texts of ${pack.file}`}>
          <div class="lang-th" role="row"><span>Key and where</span><span>English</span><span>This language</span></div>
          {rows.slice(0, LIMIT).map(s => {
            const w = (where.get(s) ?? '').split(' · ');
            const v = val(s), dirty = vals.has(s) && v !== (orig.get(s) ?? '');
            return (
              <div key={s} class={'lang-tr' + (dirty ? ' new' : '')} role="row">
                <span class="k" translate={false}><code>{w[0] || '-'}</code><em>{w[1] ?? ''}</em></span>
                <span class="en" translate={false}>{s}</span>
                <input class="input" value={v} placeholder="Type the text for this language" aria-label={s} translate={false}
                  onInput={e => { const m = new Map(vals); m.set(s, (e.currentTarget as HTMLInputElement).value); setVals(m); }} />
              </div>
            );
          })}
          {rows.length > LIMIT && <div class="lang-tr more" role="row"><span>{`${num(rows.length - LIMIT)} more. Search to find them.`}</span></div>}
        </div>
      </div>
      <div class="dlg-f">
        <span class="grow" />
        <button class="btn2" onClick={onBack}>Close</button>
        <button class="btn2 pri" data-testid="lang-edit-save" disabled={!changed || busy} onClick={() => void save()}>Save</button>
      </div>
    </>
  );
}

function CheckResult({ res, cur }: { res: PackCheck[]; cur: string }) {
  const short = res.filter(r => r.missing.length);
  const show = short.find(r => r.id === cur) ?? short[0];
  const where = useWhere();
  return (
    <div class="lang-res" data-testid="lang-check">
      <h3>Check result</h3>
      {res.map(r => r.missing.length
        ? <p key={r.id} class="warn">{`${r.file}: ${num(r.missing.length)} texts missing, shown in English${areas(r.missing, where) ? `: ${areas(r.missing, where)}` : ''}.${r.extra.length ? ` ${r.extra.length} keys not in en.json.` : ''}`}</p>
        : <p key={r.id} class="ok">{`${r.file}: all ${num(r.total)} texts are there${r.extra.length ? `. ${r.extra.length} keys not in en.json.` : ''}`}</p>)}
      {show && (
        <div class="lang-keys" translate={false}>
          <h4>{`Missing in ${show.file}`}</h4>
          {byFrame(show.missing, where).slice(0, 6).map(s => <div key={s}><code>{(where.get(s) ?? '').split(' · ')[0] || '-'}</code><span>{s}</span></div>)}
          {show.missing.length > 6 && <div class="more"><span>{`and ${num(show.missing.length - 6)} more`}</span></div>}
          {show.extra.length > 0 && <>
            <h4>Not in en.json (ignored)</h4>
            {show.extra.slice(0, 6).map(k => <div key={k}><code>{k}</code></div>)}
            {show.extra.length > 6 && <div class="more"><span>{`and ${num(show.extra.length - 6)} more`}</span></div>}
          </>}
        </div>
      )}
    </div>
  );
}

function useWhere() {
  const [w, setW] = useState<Map<string, string>>(new Map());
  useEffect(() => { void wherePlaces().then(setW); }, []);
  return w;
}

function NewPack() {
  const [f, setF] = useState<Meta>({ native: '', english: '', code: '', author: '' });
  const [tab, setTab] = useState<'pack' | 'how'>('pack');
  const up = (k: keyof Meta) => (v: string) => setF({ ...f, [k]: v });
  const code = f.code.trim().replace(/[^\w-]/g, '');
  const file = `${code || 'xx'}.json`;
  const save = async () => {
    try {
      const p = await saveNewPack(file, newPackText(f), howTo(file).join('\n') + '\n');
      if (p) showToast(`Saved ${p.split(/[\\/]/).pop()} and How to translate.txt`);
    } catch (e) { showToast(`Saving the pack failed: ${(e as Error).message ?? e}`, 6000, { kind: 'warn' }); }
  };
  return (
    <div class="lang-res" data-testid="lang-new">
      <h3>Make a new pack</h3>
      <div class="lang-form">
        <Field label="Language name in its own script" value={f.native} set={up('native')} ph="Français" />
        <Field label="Name in English" value={f.english} set={up('english')} ph="French" />
        <Field label="Language code" value={f.code} set={up('code')} ph="fr" />
        <Field label="Author" value={f.author} set={up('author')} ph="Your name" />
      </div>
      <div class="lang-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'pack'} class={tab === 'pack' ? 'on' : ''} onClick={() => setTab('pack')} translate={false}>{file}</button>
        <button role="tab" aria-selected={tab === 'how'} class={tab === 'how' ? 'on' : ''} onClick={() => setTab('how')} translate={false}>How to translate.txt</button>
        <span class="grow" />
      </div>
      {tab === 'pack' ? <Code lines={fileLines(f)} label={file} /> : <Code lines={howTo(file)} plain label="How to translate.txt" />}
      <p class="muted">Saves a copy of en.json with these fields at the top, and a file "How to translate.txt" next to it.</p>
      <div class="lang-mk"><span class="lang-path" translate={false}>{`packs/${file}`}</span>
        <button class="btn2 pri sm" data-testid="lang-save" disabled={!code || !f.native.trim()} onClick={() => void save()}>Save pack…</button></div>
    </div>
  );
}

export function LanguagesDialog() {
  const cur = activePack.value;
  const opener = packsFolder.value;
  const [editing, setEditing] = useState<string | null>(null);
  const [panel, setPanel] = useState<'check' | 'new' | null>(null);
  const [check, setCheck] = useState<PackCheck[]>([]);
  useEffect(() => { void refreshPacks(); }, []);
  const pack = editing ? installedPacks.value.find(p => p.id === editing) : undefined;
  const runCheck = async () => { if (panel === 'check') { setPanel(null); return; } await refreshPacks(); setCheck(checkPacks()); setPanel('check'); };
  return (
    <div class="backdrop clear lang-bd" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class={'dlg lang' + (pack ? ' wide' : '')} role="dialog" aria-label={pack ? 'Edit pack' : 'Language packs'}>
        <div class="dlg-h"><h2>{pack ? 'Edit pack' : 'Language packs'}</h2><span class="x">Esc to close</span></div>
        {pack ? <PackEditor pack={pack} onBack={() => setEditing(null)} onSaved={() => setCheck(checkPacks())} /> : <>
          <div class="about-b lang-b">
            <div class="lang-list" aria-label="Installed language packs">
              {installedPacks.value.map(p => {
                const on = cur === p.id, full = p.done === p.total;
                return (
                  <div key={p.id} class={'lang-row' + (on ? ' on' : '')} data-testid={'lang-' + p.id}>
                    <span class="lang-name"><b translate={false}>{p.native}</b><span>{p.english}</span><em>{p.ver ? `by ${p.by} · v${p.ver}` : `by ${p.by}`}</em></span>
                    <span class="lang-done">
                      <span class="lang-bar" aria-hidden="true"><i class={full ? '' : 'part'} style={{ width: (p.total ? 100 * p.done / p.total : 100) + '%' }} /></span>
                      <span>{!p.total ? 'All texts' : full ? `${num(p.done)} of ${num(p.total)} texts` : `${num(p.done)} of ${num(p.total)} texts, the rest in English`}</span>
                    </span>
                    {p.id === 'en' ? <span class="lang-base">Baseline</span> : <button class="btn2 sm" data-testid={'lang-edit-' + p.id} onClick={() => setEditing(p.id)}>Edit texts</button>}
                    <span class="lang-use">{on ? 'In use' : ''}</span>
                  </div>
                );
              })}
            </div>
            {panel === 'check' && <CheckResult res={check} cur={cur} />}
            {panel === 'new' && <NewPack />}
            {packError.value && <p class="lang-note badtxt" role="alert">{packError.value}</p>}
            <p class="lang-note">Language packs are JSON files. Edit them in any text editor. The user manual is not part of them.</p>
          </div>
          <div class="dlg-f">
            <button class="btn2" data-testid="lang-folder" disabled={!opener} title={opener ? 'Open the folder the packs are read from' : 'The packs folder is not set up yet'}
              onClick={() => { if (opener) void opener(); }}>Open packs folder</button>
            <button class={'btn2' + (panel === 'new' ? ' on' : '')} data-testid="lang-newpack" onClick={() => setPanel(panel === 'new' ? null : 'new')}>New pack</button>
            <button class={'btn2' + (panel === 'check' ? ' on' : '')} data-testid="lang-checkpacks" onClick={() => void runCheck()}>Check packs</button>
            <span class="grow" />
            <button class="btn2 pri" onClick={closeDialog}>Close</button>
          </div>
        </>}
      </div>
    </div>
  );
}
