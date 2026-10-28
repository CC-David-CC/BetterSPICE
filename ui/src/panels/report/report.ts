// File -> Generate report: a self-contained HTML report (docs/ARCHITECTURE.md "Reports") built in the UI:
// schematic picture, part list with parameters and model sources, operating point, every probe's waveform with
// measurements, diagnostics and engine version. Print to PDF from the browser.
import { diags, runAnalysis, engineName } from '@/shell/adapters';
import { analysisParams } from '@/panels/analysis/state';
import { eng, parseEng } from '@/shell/format';
import { downloadText } from '@/shell/files';
import * as D from '@/agent/desktop';
import * as C from '@/state/circuit';
import { exportSvg } from '@/editor';
import { flatten, hasSheets, withAuxLabels } from '@/editor/flatten';
import { showToast, logActivity, docTitle } from '@/state/ui';
import type { Series } from '@/panels/analysis/types';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export interface WaveStats { min: number; max: number; mean: number; rms: number; pp: number; freq: number; rise: number; ripple: number }

export function waveStats(t: ArrayLike<number>, v: ArrayLike<number>): WaveStats {
  const n = v.length;
  let min = Infinity, max = -Infinity, sum = 0, sq = 0, cnt = 0;
  for (let i = 0; i < n; i++) { const x = v[i]; if (!isFinite(x)) continue; if (x < min) min = x; if (x > max) max = x; sum += x; sq += x * x; cnt++; }
  const mean = cnt ? sum / cnt : NaN, rms = cnt ? Math.sqrt(sq / cnt) : NaN;
  // frequency from rising crossings of the mean
  let last = -1, periods = 0, first = -1;
  for (let i = 1; i < n; i++) if (v[i - 1] < mean && v[i] >= mean) { if (first < 0) first = i; else periods++; last = i; }
  const freq = periods > 0 ? periods / (t[last] - t[first]) : NaN;
  // 10-90 % rise time of the first rising edge
  const lo = min + 0.1 * (max - min), hi = min + 0.9 * (max - min);
  let i10 = -1, rise = NaN;
  for (let i = 0; i < n; i++) { if (i10 < 0 && v[i] >= lo) i10 = i; if (i10 >= 0 && v[i] >= hi) { rise = t[i] - t[i10]; break; } }
  // ripple: peak-to-peak over the last 20 % (steady state)
  let rmin = Infinity, rmax = -Infinity;
  for (let i = Math.floor(n * 0.8); i < n; i++) { const x = v[i]; if (!isFinite(x)) continue; if (x < rmin) rmin = x; if (x > rmax) rmax = x; }
  return { min, max, mean, rms, pp: max - min, freq, rise, ripple: rmax - rmin };
}

function plotSvg(t: ArrayLike<number>, s: Series, colour: string): string {
  const W = 760, H = 180, n = t.length;
  if (n < 2) return '';
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const x = s.values[i]; if (isFinite(x)) { if (x < lo) lo = x; if (x > hi) hi = x; } }
  if (!(hi > lo)) { hi = lo + 1; lo -= 1; }
  const t0 = t[0], t1 = t[n - 1], step = Math.max(1, Math.floor(n / 1500));
  const X = (x: number) => 50 + ((x - t0) / (t1 - t0 || 1)) * (W - 60), Y = (y: number) => 10 + (1 - (y - lo) / (hi - lo)) * (H - 34);
  let d = '', pen = false;
  // a gap (NaN sample) lifts the pen: "NaN" in a path makes the whole trace invalid
  for (let i = 0; i < n; i += step) {
    const y = s.values[i];
    if (!isFinite(y) || !isFinite(t[i])) { pen = false; continue; }
    d += (pen ? 'L' : 'M') + X(t[i]).toFixed(1) + ' ' + Y(y).toFixed(1); pen = true;
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%"><rect x="50" y="10" width="${W - 60}" height="${H - 34}" fill="none" stroke="#ccc"/>`
    + `<text x="44" y="16" text-anchor="end">${esc(eng(hi, s.unit))}</text><text x="44" y="${H - 24}" text-anchor="end">${esc(eng(lo, s.unit))}</text>`
    + `<text x="50" y="${H - 6}">${esc(eng(t0, 's'))}</text><text x="${W - 10}" y="${H - 6}" text-anchor="end">${esc(eng(t1, 's'))}</text>`
    + `<path d="${d}" fill="none" stroke="${colour}" stroke-width="1.5"/></svg>`;
}

/** The picture of the top sheet; '' inside a child sheet (the export draws the open sheet, not the whole circuit). */
function schematicSvg(): string {
  if (C.sheetPath.peek().length) return '';
  try { return exportSvg({ theme: 'light', live: false }); } catch { return ''; }
}
/** The whole circuit as the engines run it (sheets flattened with their unsaved edits, extra symbol pins tied). */
const engineDoc = () => { const r = C.root.peek(); return hasSheets(r) ? flatten(r).doc : withAuxLabels(r); };

/** Desktop: AG6's `report` command (same as `bspice report`). Returns null when the command is not available. */
async function nativeReport(): Promise<string | null> {
  if (!D.isDesktop()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    // the editor's own drawing (custom symbols, imported parts), as the browser report embeds it, not the CLI render
    const svg = schematicSvg();
    // the whole circuit with its unsaved sheet edits (C.serialize() leaves out the contents of sheets kept in files, so the
    // report read the old ones from disk), as get_report sends it; the CLI draws the schematic when the editor cannot
    return await invoke<string>('report', { json: JSON.stringify(engineDoc()), path: C.filePath.peek() ?? undefined, schematicSvg: svg || undefined });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    // only a missing command falls back: a report error that says "model file not found" is the answer
    if (/command \S+ not found|unknown command|not allowed/i.test(msg)) return null;
    throw new Error(msg);
  }
}

export async function generateReport() {
  // the whole circuit, also when a child sheet is open (the report was named after it and listed only its parts)
  const d = C.root.peek();
  const name = (d.name || 'circuit').replace(/[^\w.-]+/g, '_').toLowerCase() + '-report.html';
  try {
    const native = await nativeReport();
    if (native) {
      const p = await D.saveFile(native, null, name, [{ name: 'HTML report', extensions: ['html'] }]);
      if (p) { logActivity('user', `Generated report ${name}`); showToast(`Report saved: ${name}`); }
      return;
    }
  } catch (e) { showToast(`Report failed: ${(e as Error).message}`); return; }
  showToast('Generating report: running operating point and transient…');
  const tran = analysisParams.peek().tran;
  let op: { name: string; value: number; unit: string }[] = [], wave: { t: ArrayLike<number>; series: Series[] } | null = null;
  const errors: string[] = [];
  // operating point and transient side by side (native: two engine threads; browser: the analysis worker pool)
  const [ro, rt] = await Promise.allSettled([runAnalysis('op', {}, tran), runAnalysis('tran', tran, tran)]);
  if (ro.status === 'fulfilled') { if (ro.value.kind === 'op') op = ro.value.op.rows; } else errors.push(`Operating point: ${(ro.reason as Error).message}`);
  if (rt.status === 'fulfilled') { if (rt.value.kind === 'tran') wave = { t: rt.value.waves.t, series: rt.value.waves.series }; } else errors.push(`Transient: ${(rt.reason as Error).message}`);
  const colours = ['#C9A400', '#15803D', '#BA4E00', '#1D4ED8', '#6D28D9', '#B91C1C'];
  const svg = schematicSvg();
  const partRows = engineDoc().parts.filter(p => p.type !== 'gnd').map(p => {
    const params = Object.entries(p.p ?? {}).filter(([k, v]) => k !== 'code' && typeof v !== 'object').map(([k, v]) => `${k} = ${typeof v === 'number' ? eng(v, '') : String(v)}`).join(', ');
    const model = typeof p.p?.model === 'string' ? `${p.p.model}${typeof p.p?.lib === 'string' ? ` (${p.p.lib})` : ''}` : 'Generic (no vendor model)';
    return `<tr><td>${esc(p.id)}</td><td>${esc(p.type)}${p.variant ? ' · ' + esc(p.variant) : ''}</td><td>${esc(model)}</td><td>${esc(params)}</td></tr>`;
  }).join('');
  const waveHtml = wave ? wave.series.map((s, i) => {
    const st = waveStats(wave!.t, s.values);
    const cells = [['min', st.min], ['max', st.max], ['mean', st.mean], ['RMS', st.rms], ['p-p', st.pp], ['ripple (last 20 %)', st.ripple]].map(([k, v]) => `<td>${k}<br><b>${esc(eng(v as number, s.unit))}</b></td>`).join('')
      + `<td>frequency<br><b>${isFinite(st.freq) ? esc(eng(st.freq, 'Hz')) : '–'}</b></td><td>rise 10–90 %<br><b>${isFinite(st.rise) ? esc(eng(st.rise, 's')) : '–'}</b></td>`;
    return `<h3>${esc(s.name)}</h3>${plotSvg(wave!.t, s, colours[i % colours.length])}<table class="m"><tr>${cells}</tr></table>`;
  }).join('') || '<p class="muted">No probes in this circuit: place probes (P) to include their waveforms.</p>' : '<p>No transient result.</p>';
  const dg = diags.peek();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(d.name)} · BetterSPICE report</title>
<style>body{font-family:Barlow,Arial,sans-serif;margin:32px auto;max-width:900px;color:#1a1a1a}h1{margin:0}h2{border-bottom:1px solid #ddd;padding-bottom:4px;margin-top:28px}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #e5e5e5;padding:5px 6px;text-align:left;vertical-align:top}
table.m td{font-size:12px;color:#555}table.m b{color:#111;font-variant-numeric:tabular-nums}svg text{font:10px Barlow,Arial,sans-serif;fill:#666}
.muted{color:#666}.err{color:#B91C1C}img{max-width:100%;border:1px solid #ddd}.sch svg{max-width:100%;height:auto;border:1px solid #ddd}</style></head><body>
<h1>${esc(d.name)}</h1><p class="muted">${esc(d.description ?? '')}</p>
<p class="muted">File ${esc(docTitle.peek())} · generated ${new Date().toLocaleString('en-GB')} · live engine ${engineName.peek().toUpperCase()} · transient ${esc(eng(parseEng(tran.stop), 's'))}, max step ${esc(eng(parseEng(tran.maxStep), 's'))}</p>
${errors.map(e => `<p class="err">${esc(e)}</p>`).join('')}
<h2>Schematic</h2>${svg ? `<div class="sch">${svg}</div>` : '<p class="muted">Open the top sheet in the schematic view to include the picture.</p>'}
<h2>Parts</h2><table><tr><th>Part</th><th>Type</th><th>Model and source</th><th>Parameters</th></tr>${partRows}</table>
<h2>Operating point</h2><table>${op.map(r => `<tr><td>${esc(r.name)}</td><td><b>${esc(eng(r.value, r.unit, 4))}</b></td></tr>`).join('') || '<tr><td class="muted">Not available</td></tr>'}</table>
<h2>Waveforms</h2>${waveHtml}
<h2>Diagnostics</h2>${dg.length ? `<table>${dg.map(x => `<tr><td>${esc(x.code)}</td><td>${esc(x.message)}<br><span class="muted">Fix: ${esc(x.fix)}</span></td></tr>`).join('')}</table>` : '<p>None.</p>'}
</body></html>`;
  try {
    if (D.isDesktop()) { const p = await D.saveFile(html, null, name, [{ name: 'HTML report', extensions: ['html'] }]); if (!p) return; }
    else downloadText(name, html, 'text/html');
    logActivity('user', `Generated report ${name}`);
    showToast(`Report saved: ${name}`);
  } catch (e) { showToast(`Report failed: ${(e as Error).message}`); }
}

