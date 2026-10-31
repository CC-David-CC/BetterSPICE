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

/* ------------------------------------------------------------ retired entries */
/** A catalog entry the audit retired because it does not run (ui/public/catalog/retired.json, written by
 *  tools/model-index/retire.py from library/broken/catalog). */
export interface Retired { mpn: string; kind: string; maker: string; reason: string }
let retiredMap: Record<string, Retired> | null = null;
let retiredLoading: Promise<Record<string, Retired>> | null = null;

/** retired.json as a map id -> entry; {} when the catalog has none (an older catalog, or the browser build). Fetched once. */
export function loadRetired(): Promise<Record<string, Retired>> {
  if (retiredMap) return Promise.resolve(retiredMap);
  return (retiredLoading ??= (async () => {
    try {
      const r = await fetch(base() + 'catalog/retired.json');
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return (retiredMap = {});
      const j = await r.json();
      const a = j && typeof j === 'object' && j.retired && typeof j.retired === 'object' ? j.retired : {};
      const out: Record<string, Retired> = {};
      for (const [k, v] of Object.entries<any>(a)) if (v && typeof v === 'object') out[k] = { mpn: String(v.mpn ?? ''), kind: String(v.kind ?? ''), maker: String(v.maker ?? ''), reason: String(v.reason ?? '') };
      return (retiredMap = out);
    } catch {
      return (retiredMap = {});
    } finally {
      retiredLoading = null;
    }
  })());
}

/** The retired entry a stored `modelId` stands for: the id itself, or the keeper of the duplicate it was dropped for
 *  (aliases.json), when that keeper was retired. `viaAlias` tells which. Undefined for a listed or unknown id. */
export function retiredIn(id: string, retired: Record<string, Retired>, aliases: Record<string, string>): { id: string; entry: Retired; viaAlias: boolean } | undefined {
  if (!id) return undefined;
  if (Object.prototype.hasOwnProperty.call(retired, id)) return { id, entry: retired[id], viaAlias: false };
  const to = resolveAlias(id, aliases);
  if (to !== id && Object.prototype.hasOwnProperty.call(retired, to)) return { id: to, entry: retired[to], viaAlias: true };
  return undefined;
}

/** Async form of retiredIn over the shipped aliases.json and retired.json. */
export async function retiredOf(id: string) {
  const [r, a] = await Promise.all([loadRetired(), loadAliases()]);
  return retiredIn(id, r, a);
}
