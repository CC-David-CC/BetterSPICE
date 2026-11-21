// The short share links this browser made, with their delete keys (web/shortLink.ts): the Share dialog lists them under
// "Your short links" with Delete. Kept in this browser's localStorage only. The key is what proves to the share service that
// the link is yours: clearing the site's data loses it, and the link then stays until it expires (a year).
// No imports: node tests load this file as it is.

export const MY_LINKS_KEY = 'bspice.mylinks.v1';
/** The service deletes a link a year after it was made (web/wrangler.jsonc EXPIRE_DAYS): older entries are dropped. */
export const LINK_LIFE_MS = 365 * 86_400_000;
const MAX = 200;

export interface MyLink { id: string; key: string; title: string; created: number }
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const store = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

const ok = (l: unknown): l is MyLink => {
  const x = l as MyLink;
  return !!x && /^[A-Za-z0-9]{8}$/.test(String(x.id)) && /^[A-Za-z0-9_-]{32}$/.test(String(x.key)) && typeof x.title === 'string' && Number.isFinite(x.created);
};

/** This browser's links, newest first, without the expired ones. */
export function myLinks(now = Date.now(), s: Store | null = store()): MyLink[] {
  let v: unknown = null;
  try { v = JSON.parse(s?.getItem(MY_LINKS_KEY) ?? 'null'); } catch { v = null; }
  return (Array.isArray(v) ? v.filter(ok) : []).filter(l => now - l.created < LINK_LIFE_MS).sort((a, b) => b.created - a.created);
}

function write(list: MyLink[], s: Store | null): boolean {
  try { s?.setItem(MY_LINKS_KEY, JSON.stringify(list.slice(0, MAX))); return !!s; } catch { return false; }
}

/** Remember a link just made. False when it could not be kept (no key from the server, or storage blocked or full). */
export function rememberLink(l: MyLink, now = Date.now(), s: Store | null = store()): boolean {
  if (!ok(l)) return false;
  return write([l, ...myLinks(now, s).filter(x => x.id !== l.id)], s);
}

/** Forget a link (deleted, or gone from the service). */
export function forgetLink(id: string, now = Date.now(), s: Store | null = store()) {
  write(myLinks(now, s).filter(x => x.id !== id), s);
}
