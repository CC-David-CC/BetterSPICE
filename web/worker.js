// app.bspicesim.com Worker. Static files never reach it (wrangler.jsonc: assets.run_worker_first is only /api/* and /s/*).
// It does three things:
//   POST /api/s        store a circuit (the text after "#c=" of a share link) and answer {"id":"abcd1234"}
//   GET  /api/s/<id>   the stored text (what the app fetches to open a short link)
//   GET  /s/<id>       the short link people share: a 302 to /#s=<id>, which the app opens in the full editor
//   anything else that is not a file (the miss of the static assets) is a JSON 404
// Why /#s=<id> and not /#c=<payload>: a circuit link can be 60 KB and more, far over what a Location header and the
// chat apps that copy it keep intact. The id stays short, the app asks /api/s/<id> for the data, and the address bar
// stays readable. The fragment never reaches a server.
// Stored: the circuit text and a creation time. For the daily caps: a counter per SHA-256(day, salt, address): the
// address itself is never stored, and counters of earlier days are deleted. No cookies, no user ids, no logs of ours.

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ID_RE = /^[A-Za-z0-9]{8}$/;
const PAYLOAD_RE = /^~?[A-Za-z0-9_-]+$/;
const MIN_PAYLOAD = 12;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};
const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { ...JSON_HEADERS, ...extra } });
const fail = (status, code, message, extra) => json({ error: { code, message } }, status, extra);

const num = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };

function newId() {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += ALPHABET[x % ALPHABET.length]; // 62 does not divide 256: the tiny bias is harmless for an unguessable name
  return s;
}

async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

/** Count one link against `key` for `day`. False when the cap is already reached. */
async function take(db, day, key, cap) {
  const r = await db.prepare(
    'INSERT INTO quota (day, key, n) VALUES (?1, ?2, 1) ON CONFLICT (day, key) DO UPDATE SET n = n + 1 WHERE n < ?3 RETURNING n'
  ).bind(day, key, cap).first();
  return !!r;
}
async function give(db, day, key) {
  await db.prepare('UPDATE quota SET n = n - 1 WHERE day = ?1 AND key = ?2 AND n > 0').bind(day, key).run();
}

async function createLink(request, env) {
  if (!env.DB) return fail(503, 'no_database', 'Short links are not set up on this server.');
  const max = num(env.MAX_LINK_BYTES, 262144);
  const type = (request.headers.get('content-type') || '').toLowerCase();
  if (type && !type.startsWith('text/plain') && !type.startsWith('application/octet-stream')) {
    return fail(415, 'bad_type', 'Send the link text as text/plain.');
  }
  const declared = parseInt(request.headers.get('content-length') || '', 10);
  if (Number.isFinite(declared) && declared > max) return fail(413, 'too_big', `A shared circuit may be at most ${max} bytes; this one is ${declared}.`);
  // read at most max + 1 bytes: a body without Content-Length cannot get past the cap either
  const reader = request.body ? request.body.getReader() : null;
  const parts = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { reader.cancel().catch(() => {}); return fail(413, 'too_big', `A shared circuit may be at most ${max} bytes.`); }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { bytes.set(p, o); o += p.length; }
  const payload = new TextDecoder().decode(bytes).trim();
  if (payload.length < MIN_PAYLOAD || !PAYLOAD_RE.test(payload)) {
    return fail(400, 'bad_payload', 'The body is not a BetterSPICE share link text (letters, digits, - and _ only, as after #c= in a link).');
  }

  const day = new Date().toISOString().slice(0, 10);
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const ipKey = 'ip:' + await sha256Hex(`${day}|${env.IP_SALT || 'bspice-app'}|${ip}`);
  const perIp = num(env.PER_IP_DAILY, 30), global = num(env.GLOBAL_DAILY, 3000);
  const retry = 'retry-after';
  const secs = 86400 - (Math.floor(Date.now() / 1000) % 86400);
  if (!await take(env.DB, day, 'all', global)) {
    return fail(429, 'daily_limit', 'The share service has made all the links it can today. Try again tomorrow, or share the long link instead.', { [retry]: String(secs) });
  }
  if (!await take(env.DB, day, ipKey, perIp)) {
    await give(env.DB, day, 'all');
    return fail(429, 'ip_limit', `Only ${perIp} short links a day from one address. Try again tomorrow, or share the long link instead.`, { [retry]: String(secs) });
  }

  const now = Math.floor(Date.now() / 1000);
  for (let tries = 0; tries < 4; tries++) {
    const id = newId();
    try {
      await env.DB.prepare('INSERT INTO shares (id, payload, created) VALUES (?1, ?2, ?3)').bind(id, payload, now).run();
      // housekeeping: counters of earlier days are of no use
      env.DB.prepare('DELETE FROM quota WHERE day < ?1').bind(day).run().catch(() => {});
      return json({ id }, 201);
    } catch (e) {
      if (!/UNIQUE|constraint/i.test(String(e && e.message || e))) {
        await give(env.DB, day, 'all'); await give(env.DB, day, ipKey);
        return fail(500, 'store_failed', 'The link could not be stored. Try again in a moment.');
      }
    }
  }
  await give(env.DB, day, 'all'); await give(env.DB, day, ipKey);
  return fail(500, 'store_failed', 'The link could not be stored. Try again in a moment.');
}

async function readLink(id, env, head) {
  if (!env.DB) return fail(503, 'no_database', 'Short links are not set up on this server.');
  const row = await env.DB.prepare('SELECT payload FROM shares WHERE id = ?1').bind(id).first();
  if (!row) return fail(404, 'not_found', 'This share link does not exist (it may have been mistyped).');
  // the text of an id never changes: browsers and the edge may keep it for good
  return new Response(head ? null : row.payload, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    try {
      if (p === '/api/s') {
        if (m === 'POST') return await createLink(request, env);
        return fail(405, 'method', 'Use POST to make a link.', { allow: 'POST' });
      }
      let r = /^\/api\/s\/([^/]+)$/.exec(p);
      if (r) {
        if (m !== 'GET' && m !== 'HEAD') return fail(405, 'method', 'Use GET.', { allow: 'GET, HEAD' });
        if (!ID_RE.test(r[1])) return fail(404, 'not_found', 'This share link does not exist (it may have been mistyped).');
        return await readLink(r[1], env, m === 'HEAD');
      }
      r = /^\/s\/([^/]+)\/?$/.exec(p);
      if (r) {
        if (m !== 'GET' && m !== 'HEAD') return fail(405, 'method', 'Use GET.', { allow: 'GET, HEAD' });
        if (!ID_RE.test(r[1])) return fail(404, 'not_found', 'This share link does not exist (it may have been mistyped).');
        return new Response(null, { status: 302, headers: { location: `/#s=${r[1]}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
      }
      if (p.startsWith('/api/')) return fail(404, 'not_found', 'No such address.');
      return fail(404, 'not_found', 'No such file.');
    } catch (e) {
      return fail(500, 'error', 'Something went wrong on the server.');
    }
  },
};
