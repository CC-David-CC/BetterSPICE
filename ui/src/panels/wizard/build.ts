// Builds the .bspart JSON (docs/BSPART.md) from wizard state and runs live checks.
import { parseEng, eng } from '@/shell/format';
import { sectionOf, type Template, type TField, type Col } from './templates';
import type { WizState } from './state';

const num = (s: string | undefined) => (s === undefined || s.trim() === '' ? undefined : parseEng(s));

export function fieldNumbers(t: TField, st: WizState): Partial<Record<Col, number>> {
  const v = st.values[t.key] ?? {};
  const out: Partial<Record<Col, number>> = {};
  for (const c of t.columns) { const n = num(v[c]); if (n !== undefined && isFinite(n)) out[c] = n; }
  return out;
}

export function isFilled(t: TField, st: WizState) { return Object.keys(fieldNumbers(t, st)).length > 0; }

export function fileName(st: WizState) {
  const m = st.identity.mpn.trim().toLowerCase().replace(/[^a-z0-9.+-]+/g, '-').replace(/^-+|-+$/g, '');
  return (m || 'new-part') + '.bspart';
}

function parseCurve(text: string): [number, number][] {
  return text.split(/[;\n]+/).map(s => s.trim()).filter(Boolean).map(p => p.split(/[\s,]+/).map(parseEng) as [number, number]).filter(p => p.length >= 2 && isFinite(p[0]) && isFinite(p[1]));
}

export function buildBspart(st: WizState, t: Template | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { bspart: '1.0', kind: t?.kind ?? '' };
  const id: Record<string, string> = { mpn: st.identity.mpn.trim() };
  if (st.identity.manufacturer.trim()) id.manufacturer = st.identity.manufacturer.trim();
  if (st.identity.family.trim()) id.family = st.identity.family.trim();
  if (st.identity.description.trim()) id.description = st.identity.description.trim();
  out.identity = id;
  const pkg: Record<string, unknown> = {};
  if (st.pkg.name.trim()) pkg.name = st.pkg.name.trim();
  pkg.mounting = st.pkg.mounting;
  if (st.pkg.pins.length) pkg.pins = st.pkg.pins.map(p => ({ number: p.number, name: p.name, function: p.function }));
  const sections: Record<string, Record<string, unknown>> = { electrical: {}, noise: {}, thermal: {}, package: {} };
  for (const f of t?.fields ?? []) {
    const nums = fieldNumbers(f, st);
    if (!Object.keys(nums).length) continue;
    const q: Record<string, unknown> = { ...nums, unit: f.unit };
    const page = st.values[f.key]?.page;
    if (page && isFinite(Number(page))) q.source = { page: Number(page) };
    sections[sectionOf(f.group)][f.key] = q;
  }
  if (Object.keys(sections.package).length) pkg.fields = sections.package;
  out.package = pkg;
  if (st.symbol) { const { bssym: _v, ...section } = st.symbol as any; out.symbol = section; }
  for (const s of ['electrical', 'noise', 'thermal'] as const) if (Object.keys(sections[s]).length) out[s] = sections[s];
  const curves: Record<string, unknown> = {};
  for (const c of t?.curves ?? []) {
    const pts = parseCurve(st.curves[c.key] ?? '');
    if (pts.length) curves[c.key] = { x: c.x, x_unit: c.x_unit, y_unit: c.y_unit, points: pts };
  }
  if (Object.keys(curves).length) out.curves = curves;
  if (st.spice.file.trim()) {
    out.model = { spice: { file: st.spice.file.trim(), dialect: st.spice.dialect, ...(st.spice.subckt ? { subckt: st.spice.subckt } : {}), ...(st.spice.encrypted ? { encrypted: true } : {}) } };
  }
  const prov: Record<string, unknown> = { author: 'BetterSPICE Part Wizard', created: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), tool: 'part-wizard' };
  if (st.identity.datasheetUrl.trim() || st.identity.datasheetFile.trim())
    prov.datasheet = { ...(st.identity.datasheetUrl.trim() ? { url: st.identity.datasheetUrl.trim() } : {}), ...(st.identity.datasheetFile ? { file: st.identity.datasheetFile } : {}) };
  out.provenance = prov;
  return out;
}

export interface Check { level: 'ok' | 'warn' | 'error'; text: string; step?: number }

export function stepOfField(f: TField): number {
  const s = sectionOf(f.group);
  return s === 'thermal' ? 4 : s === 'package' ? 3 : 2;
}

export function runChecks(st: WizState, t: Template | undefined): Check[] {
  const out: Check[] = [];
  if (!t) return [{ level: 'error', text: 'Choose a part type on step 1.', step: 0 }];
  if (!st.identity.mpn.trim()) out.push({ level: 'error', text: 'Part number (MPN) is required: identity.mpn.', step: 1 });
  let rangeIssues = 0, orderIssues = 0;
  for (const f of t.fields) {
    const n = fieldNumbers(f, st);
    const vals = Object.entries(n) as [Col, number][];
    if (f.required && !vals.length) out.push({ level: 'error', text: `${f.label} (${f.symbol ?? f.key}) is required for simulation.`, step: stepOfField(f) });
    const raw = st.values[f.key] ?? {};
    for (const c of f.columns) if (raw[c] && raw[c]!.trim() && !isFinite(parseEng(raw[c]!))) out.push({ level: 'error', text: `${f.label} ${c}: "${raw[c]}" is not a number.`, step: stepOfField(f) });
    if (f.range) for (const [c, v] of vals) if (v < f.range[0] || v > f.range[1]) { rangeIssues++; out.push({ level: 'warn', text: `${f.label} ${c} ${eng(v, f.unit)} is outside the usual range ${eng(f.range[0], f.unit)} to ${eng(f.range[1], f.unit)}.`, step: stepOfField(f) }); }
    if ((n.min !== undefined && n.typ !== undefined && n.min > n.typ) || (n.typ !== undefined && n.max !== undefined && n.typ > n.max) || (n.min !== undefined && n.max !== undefined && n.min > n.max)) {
      orderIssues++; out.push({ level: 'error', text: `${f.label}: min, typ and max must be in increasing order.`, step: stepOfField(f) });
    }
  }
  if (!orderIssues) out.push({ level: 'ok', text: 'Typ inside min and max for every field' });
  if (!rangeIssues) out.push({ level: 'ok', text: 'Every value inside its sanity range' });
  // kind-specific
  const g = (k: string, c: Col) => { const f = t.fields.find(x => x.key === k); return f ? fieldNumbers(f, st)[c] : undefined; };
  if (t.kind === 'regulator.ldo') {
    const vinMin = g('vin', 'min'), vout = g('vout', 'typ') ?? g('vout', 'max'), vdo = g('vdo', 'max') ?? g('vdo', 'typ');
    if (vinMin !== undefined && vout !== undefined && vdo !== undefined) {
      out.push(vinMin - vout >= vdo ? { level: 'ok', text: `Dropout below V_IN min minus V_OUT (${eng(vinMin - vout, 'V')}): OK` }
        : { level: 'warn', text: `V_IN min − V_OUT = ${eng(vinMin - vout, 'V')} is below the dropout ${eng(vdo, 'V')}: the output will sag at minimum input.`, step: 2 });
    }
  }
  // pins
  if (st.pkg.pins.length) {
    const nums = st.pkg.pins.map(p => p.number.trim());
    const dup = nums.find((n, i) => n && nums.indexOf(n) !== i);
    if (dup) out.push({ level: 'error', text: `package.pins: pin "${dup}" is used twice.`, step: 3 });
    const unassigned = st.pkg.pins.filter(p => !p.function);
    if (unassigned.length) out.push({ level: 'warn', text: `Package pin ${unassigned.map(p => p.number).join(', ')} unassigned: fill it in on step 4.`, step: 3 });
    // case and the − sign do not matter (the part loader matches them the same way): "in" from the list maps the
    // template's "IN", which the check called unmapped
    const nf = (x: string) => String(x).toLowerCase().replace(/−/g, '-').replace(/\s+/g, '');
    const missing = (t.pins ?? []).filter(fn => nf(fn) !== 'en' && !st.pkg.pins.some(p => nf(p.function || '') === nf(fn)));
    if (missing.length) out.push({ level: 'error', text: `No package pin is mapped to ${missing.join(', ')}.`, step: 3 });
  } else out.push({ level: 'warn', text: 'No package pins yet: add them on step 4.', step: 3 });
  return out;
}

/** Pretty JSON for the preview, with keys marked for colouring. */
export function toJson(o: unknown) { return JSON.stringify(o, null, 2); }
