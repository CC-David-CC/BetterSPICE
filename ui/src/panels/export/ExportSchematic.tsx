// File -> Export EasyEDA Pro project / KiCad schematic. The counts and the left-out list come from the desktop app's
// `sch_export_preview` command, Save from `sch_export_save` (src-tauri/src/schexport.rs over bs_cli::export_easyeda and
// bs_cli::kicad_export, the code of `bspice export-easyeda` and `bspice export-kicad`); nothing is worked out here.
import { useEffect, useState } from 'preact/hooks';
import { closeDialog, showToast, logActivity } from '@/state/ui';
import * as C from '@/state/circuit';
import { tauriInvoke } from '@/agent/desktop';
import { bomError } from './bom';

const T = {
  easyeda: { title: 'EasyEDA Pro project', ext: '.epro2' },
  kicad: { title: 'KiCad schematic', ext: '.kicad_sch' },
};
interface LeftOut { part: string; type: string; reason: string }
interface Preview { parts: number; leftOut: LeftOut[]; notes: string[] }

/** Short file name: the circuit name cut to whole words (at most 24 characters), then the date: crystal_load_2026-12-10 */
export function shortName(base: string, d = new Date()): string {
  const words = base.split(/[_\s-]+/).filter(Boolean);
  let out = '';
  for (const w of words) { if (out && (out + '_' + w).length > 24) break; out = out ? out + '_' + w : w; }
  const p = (n: number) => String(n).padStart(2, '0');
  return `${(out || base).slice(0, 24)}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const KIND: Record<string, string> = { vdc: 'DC source', vsin: 'AC (sine) source', vpulse: 'pulse source', vac: 'AC source', vpwl: 'PWL source', vexp: 'exponential source', vsffm: 'FM source', idc: 'DC current source', isin: 'AC current source', ipulse: 'pulse current source', iac: 'AC current source', ipwl: 'PWL current source' };

export function ExportSchematic({ target }: { target: 'easyeda' | 'kicad' }) {
  const t = T[target];
  const [stem, setStem] = useState(shortName(C.exportBase()));
  const [showOut, setShowOut] = useState(false);
  const [res, setRes] = useState<Preview | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const json = () => JSON.stringify(C.root.peek());
  useEffect(() => {
    let live = true;
    tauriInvoke<Preview>('sch_export_preview', { json: json(), path: C.filePath.peek(), target })
      .then(r => { if (live) setRes(r); }, e => { if (live) setErr(bomError(e)); });
    return () => { live = false; };
  }, [target]);
  const name = (stem.trim() || shortName(C.exportBase())) + t.ext;
  const out = res?.leftOut ?? [];
  const save = async () => {
    if (!res || busy) return;
    setBusy(true);
    try {
      const path = await tauriInvoke<string | null>('sch_export_save', { json: json(), path: C.filePath.peek(), target, name });
      if (!path) return;
      const file = path.split(/[\\/]/).pop();
      showToast(`Exported ${file}`); logActivity('user', `Exported ${file}`);
      closeDialog();
    } catch (e) { showToast(`Export failed: ${bomError(e)}`, 9000); }
    finally { setBusy(false); }
  };
  return (
    <div class="backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeDialog(); }}>
      <div class="dlg expsch" role="dialog" aria-label={t.title}>
        <div class="dlg-h"><h2>{t.title}</h2><span class="x">Esc to close</span></div>
        <div class="sch-b">
          <dl class="sch-rows">
            <dt>File</dt><dd class="sch-file"><input class="simfield sch-name" value={stem} spellcheck={false} aria-label="File name" onInput={e => setStem((e.target as HTMLInputElement).value)} onKeyDown={e => { if (e.key === 'Enter') save(); }} /><span class="sch-ext">{t.ext}</span></dd>
            <dt>Parts</dt><dd>{res ? res.parts : '…'}</dd>
            <dt>Left out</dt><dd>{!res ? '…' : out.length
              ? <button class="bom-tog" aria-expanded={showOut} onClick={() => setShowOut(!showOut)}>{out.length} {out.every(p => p.part) ? 'part' : 'note'}{out.length > 1 ? 's' : ''} {showOut ? '▾' : '▸'}</button>
              : 'nothing'}</dd>
            {showOut && out.length > 0 && <>
              <dt />
              <dd><ul class="sch-out">{out.map(p => p.part ? <li key={p.part}><b>{p.part}</b> {KIND[p.type] ?? p.type}<span class="bom-why"> · {p.reason}</span></li> : <li key={p.reason} class="bom-why">{p.reason}</li>)}</ul></dd>
            </>}
          </dl>
          {err && <p class="bom-warn" role="alert">{err}</p>}
        </div>
        <div class="dlg-f"><span class="grow" /><button class="btn2" onClick={closeDialog}>Cancel</button><button class="btn2 pri" disabled={!res || busy} onClick={save}>Save</button></div>
      </div>
    </div>
  );
}
