// Old catalog ids -> the id that now stands for the same part (ui/public/catalog/aliases.json, written by
// tools/model-index/audit_apply.py when the model audit drops a duplicate). Saved circuits, examples and agents store
// `modelId`; every lookup by id goes through resolveModelId so an old id finds its keeper. bspice / the accurate path
// do the same (bs-models Catalog::find_id).

const base = () => (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
let map: Record<string, string> | null = null;
let loading: Promise<Record<string, string>> | null = null;

/** Follow `id` through `aliases` to the final keeper. Chains stop at 32 hops; a cycle returns `id` unchanged. */
export function resolveAlias(id: string, aliases: Record<string, string>): string {
  const seen = new Set([id]);
  let cur = id;
  for (let i = 0; i < 32; i++) {
    const next = Object.prototype.hasOwnProperty.call(aliases, cur) ? aliases[cur] : undefined;
    if (!next) return cur;
    if (seen.has(next)) return id;
    seen.add(next);
    cur = next;
  }
  return id;
}

/** aliases.json as a map (`{"aliases": {...}}` or a flat map); {} when there is none. Fetched once. */
export function loadAliases(): Promise<Record<string, string>> {
  if (map) return Promise.resolve(map);
  return (loading ??= (async () => {
    try {
      const r = await fetch(base() + 'catalog/aliases.json');
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return (map = {});
      const j = await r.json();
      const a = j && typeof j === 'object' ? (j.aliases && typeof j.aliases === 'object' ? j.aliases : j) : {};
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(a)) if (typeof v === 'string') out[k] = v;
      return (map = out);
    } catch {
      return (map = {});
    } finally {
      loading = null;
    }
  })());
}

/** The id a stored `modelId` stands for now (itself when it was never dropped). */
export async function resolveModelId(id: string): Promise<string> {
  return id ? resolveAlias(id, await loadAliases()) : id;
}

/** Synchronous form once aliases.json is loaded (before that: the id itself). */
export function resolveModelIdNow(id: string): string {
  return id && map ? resolveAlias(id, map) : id;
}
