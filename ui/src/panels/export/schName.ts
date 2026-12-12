// File > Export EasyEDA Pro project / KiCad schematic: the file name the dialog offers.
/** Short file name: the circuit name cut to whole words (at most 24 characters), then the date: crystal_load_2026-12-10 */
export function shortName(base: string, d = new Date()): string {
  const words = base.split(/[_\s-]+/).filter(Boolean);
  let out = '';
  for (const w of words) { if (out && (out + '_' + w).length > 24) break; out = out ? out + '_' + w : w; }
  const p = (n: number) => String(n).padStart(2, '0');
  return `${(out || base).slice(0, 24)}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** The file name the Save dialog is given: the typed name without the extension typed again, path separators as _ */
export function offeredName(stem: string, ext: string): string {
  let s = stem.trim().replace(/[\\/]+/g, '_');
  if (s.toLowerCase().endsWith(ext.toLowerCase())) s = s.slice(0, -ext.length);
  return (s || 'schematic') + ext;
}
