// Typical values for a basic variant from bs-parts (`basicDefaults(type, variant)` in bs-wasm), cached per type/variant.
// Fields with no value on the part show these instead of the generic defaults in params.ts.
import { signal } from '@preact/signals';
import { wasmAvailable, loadWasmModule } from '@/engine/wasm';

export const basicCache = signal<Record<string, Record<string, unknown> | null>>({});
const pending = new Set<string>();

export function basicDefaultsFor(type: string, variant?: string): Record<string, unknown> | null {
  const key = `${type}|${variant ?? ''}`;
  const c = basicCache.value[key];
  if (c !== undefined || pending.has(key) || !wasmAvailable()) return c ?? null;
  pending.add(key);
  loadWasmModule().then(m => {
    const fn = m.basicDefaults;
    let v: Record<string, unknown> | null = null;
    if (typeof fn === 'function') { const r = fn(type, variant ?? undefined); v = r && typeof r === 'object' ? (r as Record<string, unknown>) : null; }
    basicCache.value = { ...basicCache.value, [key]: v };
  }).catch(() => { basicCache.value = { ...basicCache.value, [key]: null }; }).finally(() => pending.delete(key));
  return null;
}
