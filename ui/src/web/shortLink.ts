// Short share links of the web app: POST /api/s stores the circuit text (the text after "#c=") and answers {id};
// the link people share is <origin>/s/<id>, which the Worker sends to <origin>/#s=<id>; the app then reads /api/s/<id>.
// Plain functions with no imports (node tests load this file as it is); `fetchImpl` is replaceable for them.

export class ShortLinkError extends Error {
  readonly code: string;
  constructor(message: string, code = 'error') { super(message); this.name = 'ShortLinkError'; this.code = code; }
}

export const ID_RE = /^[A-Za-z0-9]{8}$/;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

async function errorOf(r: Response): Promise<ShortLinkError> {
  try {
    const j = await r.json() as { error?: { code?: string; message?: string } };
    if (j?.error?.message) return new ShortLinkError(j.error.message, j.error.code || 'error');
  } catch { /* not our JSON: a proxy or an offline page */ }
  return new ShortLinkError(`The share service answered ${r.status}.`, 'http');
}

/** Store `payload` (the text after #c=) and return the id of its short link. Throws ShortLinkError. */
export async function createShortLink(payload: string, fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<string> {
  let r: Response;
  try { r = await fetchImpl('/api/s', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-bspice': '1' }, body: payload }); }
  catch { throw new ShortLinkError('The share service could not be reached.', 'network'); }
  if (!r.ok) throw await errorOf(r);
  let id = '';
  try { id = String(((await r.json()) as { id?: unknown }).id ?? ''); } catch { /* checked below */ }
  if (!ID_RE.test(id)) throw new ShortLinkError('The share service sent an answer this app does not understand.', 'bad_answer');
  return id;
}

/** The text after #c= behind a short link id. Throws ShortLinkError (code not_found for an unknown id). */
export async function fetchShortLink(id: string, fetchImpl: Fetch = (u, i) => fetch(u, i)): Promise<string> {
  if (!ID_RE.test(id)) throw new ShortLinkError('This share link is not valid.', 'not_found');
  let r: Response;
  try { r = await fetchImpl('/api/s/' + id); }
  catch { throw new ShortLinkError('The share service could not be reached.', 'network'); }
  if (!r.ok) throw await errorOf(r);
  return (await r.text()).trim();
}

export const shortLinkUrl = (origin: string, id: string) => origin.replace(/\/+$/, '') + '/s/' + id;

/** What the address of the page asks for: a short link (#s=<id>) or a long one (#c=<text>). */
export function parseWebHash(hash: string): { kind: 's' | 'c'; value: string } | null {
  const m = /^#([sc])=(.+)$/s.exec(hash);
  if (!m) return null;
  return { kind: m[1] as 's' | 'c', value: m[2] };
}
