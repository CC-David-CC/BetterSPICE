// Connect Claude to the BetterSPICE web app: a remote MCP server (Streamable HTTP) at https://app.bspicesim.com/mcp that
// relays every tool call to the browser tab the user paired, and the small OAuth 2.1 server Claude's connectors need.
//
//   tab -> GET /api/claude/ws             WebSocket to one Durable Object per pairing (class Pairing); the first message
//                                         gives the pairing code, shown only in that tab (Help > Connect Claude)
//   Claude -> POST /mcp                   MCP JSON-RPC; initialize and tools/list are answered here, tools/call goes to the tab
//   Claude -> /.well-known/oauth-*        discovery (RFC 9728 resource metadata, RFC 8414 server metadata)
//   Claude -> POST /oauth/register        dynamic client registration (RFC 7591), stateless: the client id carries the redirect URIs
//   Claude's browser -> /oauth/authorize  a page asking for the pairing code; the tab then asks its user "Allow or Deny"
//   Claude -> POST /oauth/token           authorization code + PKCE for an access token
//
// Why OAuth and not a secret in the URL: Claude's connectors are added once by URL and keep it, while a pairing lives as
// long as one tab. With OAuth the URL stays the same for good and each new session is paired by the code (docs:
// https://claude.com/docs/connectors/building/authentication.md). The "login" is the code plus the Allow in the tab.
//
// Security (the audit reads this list):
//   pairing code   12 characters from 32 (60 bits), made here, valid 10 minutes, usable once; the Durable Object is named by
//                  its SHA-256, so the code is not stored or logged; at most 3 claims per pairing
//   approval       a claim is only answered after the tab's user presses Allow (60 s, else denied)
//   token          256 bits, stored as SHA-256 in the Durable Object, bound to that one pairing, never to a user
//   redirects      only https://claude.ai/api/mcp/auth_callback and http://localhost|127.0.0.1:<port>/callback
//   WebSocket      Origin must be this site; the page is the only client
//   lifetime       ends when the tab closes or presses Disconnect, after 30 minutes without a call, after 12 hours at most
//   limits         per address (Rate Limiting binding where the plan has it, and always in the isolate's memory), per pairing
//                  (120 calls a minute, 4 at once), 256 KB a request, 1 MB a message from the tab
//   stored         nothing beyond hashes and the phase of the pairing, in the Durable Object, deleted when it ends. Circuit data
//                  and results pass through memory and are never written anywhere.

import TOOLS from './mcp-tools.json' with { type: 'json' };

export const PAIR_TTL_MS = 10 * 60 * 1000;
export const IDLE_MS = 30 * 60 * 1000;
export const MAX_SESSION_MS = 12 * 60 * 60 * 1000;
export const CLAIM_WAIT_MS = 60 * 1000;
export const CALL_WAIT_MS = 90 * 1000;
export const CALLS_PER_MIN = 120;
export const MAX_INFLIGHT = 4;
export const MAX_CLAIMS = 3;
const MAX_MCP_BODY = 262144;
const MAX_TAB_MESSAGE = 1100000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const TOOL_NAMES = new Set(TOOLS.map(t => t.name));

const INSTRUCTIONS = "BetterSPICE circuit simulator, running in the user's browser tab. Every tool works on the circuit open in that tab and the user watches each change as you make it, so build the circuit there as you go. "
  + 'Draw it the way an engineer would: library symbols, wires between neighbouring parts, no shorts, signal flow left to right, supplies at the top, ground at the bottom. '
  + 'Start with get_circuit. A new circuit: open_circuit with json {bsc:1, name, parts:[], wires:[], labels:[], probes:[]}, which opens in a new tab and never replaces the user\'s work. '
  + 'Build in small steps (add_part or apply, then wires), read get_diags after each stage, take a screenshot to check the drawing, then simulate or run_analysis for numbers and run_live to let the user watch it. '
  + 'In the browser app every part runs on its generic model; vendor SPICE models need the desktop app. '
  + 'This web app has no files: nothing is saved or read from disk, so give a circuit as json and tell the user to use File > Save in the tab. Coordinates are integer grid units. Errors are full sentences with a fix.';

/* ------------------------------------------------------------ small helpers */
const HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};
const reply = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { ...HEADERS, 'content-type': 'application/json; charset=utf-8', ...extra } });
const oauthError = (status, error, description) => reply({ error, error_description: description }, status);

export function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('');
}
export async function sha256B64url(text) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}
/** Equal strings, in time that does not depend on where they differ. */
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** A pairing code: 12 characters from 32 without rejection bias (32 divides 256), 60 bits. */
export function newPairingCode() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  let s = '';
  for (const x of b) s += CODE_ALPHABET[x & 31];
  return s;
}
export const showCode = c => `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`;
/** What a person types, as the code: capitals, no dashes or spaces. Null when it cannot be a code. */
export function normalizeCode(text) {
  const c = String(text ?? '').toUpperCase().replace(/[\s-]/g, '');
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(c) ? c : null;
}
/** The name of the Durable Object of a pairing, and the routing part of its codes and tokens. */
export async function pairKey(code) { return (await sha256Hex('bspice-pairing|' + code)).slice(0, 32); }

const AUTH_CODE_RE = /^a_([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/;
const TOKEN_RE = /^p_([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/;
export const parseAuthCode = s => AUTH_CODE_RE.exec(String(s ?? ''));
export const parseToken = s => TOKEN_RE.exec(String(s ?? ''));

/** The redirect addresses a client may register: Claude's hosted apps, and Claude Code's loopback callback on any port. */
export function redirectAllowed(uri) {
  if (typeof uri !== 'string' || uri.length > 200) return false;
  if (uri === 'https://claude.ai/api/mcp/auth_callback') return true;
  return /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}\/callback$/.test(uri);
}
export function redirectLabel(uri) {
  return uri.startsWith('https://claude.ai/') ? 'Claude (claude.ai, the Claude apps)' : 'Claude Code, or another program on this computer';
}
export function makeClientId(uris) { return 'bs1.' + b64url(new TextEncoder().encode(JSON.stringify({ r: uris }))); }
export function readClientId(id) {
  try {
    if (typeof id !== 'string' || !id.startsWith('bs1.') || id.length > 1200) return null;
    const b = atob(id.slice(4).replace(/-/g, '+').replace(/_/g, '/'));
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0))));
    if (!Array.isArray(o.r) || !o.r.length || o.r.length > 5 || !o.r.every(redirectAllowed)) return null;
    return o.r;
  } catch { return null; }
}

/** Per address limit in the isolate's memory: best effort (an isolate per location), but it works wherever the Worker runs. */
const hits = new Map();
export function memLimit(key, limit, windowMs, now = Date.now()) {
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > v.win) hits.delete(k);
  let h = hits.get(key);
  if (!h || now - h.at > windowMs) { h = { at: now, n: 0, win: windowMs }; hits.set(key, h); }
  return ++h.n > limit;
}
export function resetLimits() { hits.clear(); }
async function limited(env, binding, key, limit, windowMs) {
  if (memLimit(`${binding}|${key}`, limit, windowMs)) return true;
  const b = env[binding];
  if (!b) return false;
  try { return !(await b.limit({ key })).success; } catch { return false; }
}
const ipOf = request => request.headers.get('cf-connecting-ip') || 'unknown';
const tooMany = () => reply({ error: { code: 'slow_down', message: 'Too many requests. Wait a minute.' } }, 429, { 'retry-after': '60' });

async function readText(request, max) {
  const reader = request.body ? request.body.getReader() : null;
  const parts = [];
  let size = 0;
  const timer = new Promise(r => setTimeout(() => r('slow'), 10000));
  while (reader) {
    const x = await Promise.race([reader.read(), timer]);
    if (x === 'slow') { reader.cancel().catch(() => {}); return null; }
    if (x.done) break;
    size += x.value.length;
    if (size > max) { reader.cancel().catch(() => {}); return null; }
    parts.push(x.value);
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  return new TextDecoder().decode(all);
}

const pairStub = (env, key) => env.PAIR.get(env.PAIR.idFromName(key));
const callDo = async (stub, path, body) => {
  const r = await stub.fetch('https://pairing.internal' + path, { method: 'POST', body: JSON.stringify(body) });
  try { return await r.json(); } catch { return { status: 'error' }; }
};

/* ------------------------------------------------------------ discovery */
function protectedResource(url) {
  return reply({ resource: url.origin + '/mcp', authorization_servers: [url.origin], bearer_methods_supported: ['header'], resource_name: 'BetterSPICE web app' }, 200, { 'cache-control': 'public, max-age=3600' });
}
function serverMetadata(url) {
  const o = url.origin;
  return reply({
    issuer: o, authorization_endpoint: o + '/oauth/authorize', token_endpoint: o + '/oauth/token', registration_endpoint: o + '/oauth/register',
    response_types_supported: ['code'], grant_types_supported: ['authorization_code'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], scopes_supported: [],
  }, 200, { 'cache-control': 'public, max-age=3600' });
}

/* ------------------------------------------------------------ OAuth */
async function register(request, env) {
  if (request.method !== 'POST') return oauthError(405, 'invalid_request', 'Use POST.');
  if (await limited(env, 'RL_AUTH', ipOf(request), 20, 60000)) return tooMany();
  const text = await readText(request, 8192);
  let o;
  try { o = JSON.parse(text); } catch { return oauthError(400, 'invalid_client_metadata', 'The body must be JSON.'); }
  const uris = o && o.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every(redirectAllowed)) {
    return oauthError(400, 'invalid_redirect_uri', 'Only the Claude callback addresses are allowed: https://claude.ai/api/mcp/auth_callback and http://localhost:<port>/callback.');
  }
  const name = typeof o.client_name === 'string' ? o.client_name.slice(0, 80) : 'Claude';
  return reply({ client_id: makeClientId(uris), client_name: name, redirect_uris: uris, grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none' }, 201);
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://claude.ai http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'";
function page(title, body, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#14171c;color:#e8eaed;margin:0;display:grid;place-items:center;min-height:100vh}main{max-width:460px;padding:28px;background:#1c2128;border:1px solid #2f3742;border-radius:10px}
h1{font-size:20px;margin:0 0 12px}p{margin:0 0 14px;color:#b7bcc4}input{font:22px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.12em;text-transform:uppercase;width:100%;box-sizing:border-box;padding:10px;border-radius:6px;border:1px solid #3a4452;background:#0f1216;color:#fff}
button{margin-top:14px;font:600 16px system-ui;padding:10px 18px;border-radius:6px;border:0;background:#f08a24;color:#1a1204;cursor:pointer}.err{color:#ff8a80}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers: { ...HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP, 'x-frame-options': 'DENY' } });
}

/** Checks the parameters of an authorization request. A bad client or redirect is shown, never redirected to. */
function readAuthParams(get) {
  const uris = readClientId(get('client_id'));
  const redirect = get('redirect_uri');
  if (!uris || !redirect || !uris.includes(redirect) || !redirectAllowed(redirect)) return { fatal: 'This connection request is not valid (the client or its return address is not known). Start again from Claude.' };
  const challenge = get('code_challenge') || '';
  const q = { client_id: get('client_id'), redirect_uri: redirect, state: (get('state') || '').slice(0, 512), code_challenge: challenge };
  if (get('response_type') !== 'code') return { redirect, state: q.state, error: 'unsupported_response_type', q };
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(challenge) || get('code_challenge_method') !== 'S256') return { redirect, state: q.state, error: 'invalid_request', q };
  return { q, redirect };
}
function redirectTo(redirect, params) {
  const u = new URL(redirect);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { ...HEADERS, location: u.toString() } });
}
function authForm(q, message = '') {
  const hidden = Object.entries(q).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('');
  return page('Connect Claude to BetterSPICE', `<h1>Connect Claude to BetterSPICE</h1>
<p>In the BetterSPICE web app choose <b>Help &gt; Connect Claude</b>. It shows a pairing code. Type the code here, then press <b>Allow</b> in the BetterSPICE tab.</p>
${message ? `<p class="err">${esc(message)}</p>` : ''}
<form method="post" action="/oauth/authorize" autocomplete="off">${hidden}<input name="pairing" inputmode="text" maxlength="20" placeholder="XXXX-XXXX-XXXX" autofocus required aria-label="Pairing code"><button type="submit">Connect</button></form>`, message ? 400 : 200);
}

async function authorize(request, env) {
  const ip = ipOf(request);
  if (request.method === 'GET') {
    if (await limited(env, 'RL_AUTH', ip, 20, 60000)) return tooMany();
    const sp = new URL(request.url).searchParams;
    const r = readAuthParams(k => sp.get(k));
    if (r.fatal) return page('Connect Claude to BetterSPICE', `<h1>Connect Claude to BetterSPICE</h1><p class="err">${esc(r.fatal)}</p>`, 400);
    if (r.error) return redirectTo(r.redirect, { error: r.error, state: r.state });
    return authForm(r.q);
  }
  if (request.method !== 'POST') return oauthError(405, 'invalid_request', 'Use GET or POST.');
  // a code guess costs the guesser one of these: 10 a minute per address
  if (await limited(env, 'RL_GUESS', ip, 10, 60000)) return tooMany();
  const text = await readText(request, 4096);
  if (text === null) return oauthError(400, 'invalid_request', 'The form did not arrive.');
  const sp = new URLSearchParams(text);
  const r = readAuthParams(k => sp.get(k));
  if (r.fatal) return page('Connect Claude to BetterSPICE', `<h1>Connect Claude to BetterSPICE</h1><p class="err">${esc(r.fatal)}</p>`, 400);
  if (r.error) return redirectTo(r.redirect, { error: r.error, state: r.state });
  const code = normalizeCode(sp.get('pairing'));
  if (!code) return authForm(r.q, 'That is not a pairing code. It has 12 letters and digits, like ABCD-EFGH-JKLM.');
  const key = await pairKey(code);
  const out = await callDo(pairStub(env, key), '/claim', { challenge: r.q.code_challenge, redirect: r.redirect, client: r.q.client_id, from: redirectLabel(r.redirect) });
  if (out.status === 'ok') return redirectTo(r.redirect, { code: `a_${key}.${out.code}`, state: r.q.state });
  if (out.status === 'denied') return redirectTo(r.redirect, { error: 'access_denied', error_description: 'The user did not allow it in the BetterSPICE tab.', state: r.q.state });
  return authForm(r.q, 'That code is not valid, or it has expired or been used. Get a new one in BetterSPICE: Help > Connect Claude.');
}

async function token(request, env) {
  if (request.method !== 'POST') return oauthError(405, 'invalid_request', 'Use POST.');
  if (await limited(env, 'RL_AUTH', ipOf(request), 30, 60000)) return tooMany();
  const text = await readText(request, 4096);
  if (text === null) return oauthError(400, 'invalid_request', 'The body did not arrive.');
  const sp = new URLSearchParams(text);
  if (sp.get('grant_type') !== 'authorization_code') return oauthError(400, 'unsupported_grant_type', 'Only authorization_code is supported. Connect again when the session has ended.');
  const m = parseAuthCode(sp.get('code'));
  const verifier = sp.get('code_verifier') || '';
  if (!m || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oauthError(400, 'invalid_grant', 'The code is not valid.');
  const out = await callDo(pairStub(env, m[1]), '/token', { rand: m[2], verifier, redirect: sp.get('redirect_uri') || '', client: sp.get('client_id') || '' });
  if (out.status !== 'ok') return oauthError(400, 'invalid_grant', 'The code is not valid, or it has expired or been used.');
  return reply({ access_token: `p_${m[1]}.${out.token}`, token_type: 'Bearer' });
}

/* ------------------------------------------------------------ MCP */
const rpcOk = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const unauthorized = (url, error) => new Response(JSON.stringify({ error: error || 'unauthorized' }), {
  status: 401, headers: { ...HEADERS, 'content-type': 'application/json', 'www-authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp"${error ? `, error="${error}"` : ''}` },
});

/** One JSON-RPC message of a request that has a valid token. Returns the response object, or null for a notification. */
export async function answer(msg, relay) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return rpcErr(msg && msg.id, -32600, 'Invalid request.');
  if (msg.method === undefined) return null; // a response from the client: nothing to do
  const id = msg.id;
  if (id === undefined) return null; // a notification
  const p = msg.params && typeof msg.params === 'object' ? msg.params : {};
  switch (msg.method) {
    case 'initialize': {
      const v = PROTOCOLS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOLS[1];
      return rpcOk(id, { protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'bspice-web', title: 'BetterSPICE (web app)', version: '1' }, instructions: INSTRUCTIONS });
    }
    case 'ping': return rpcOk(id, {});
    case 'tools/list': return rpcOk(id, { tools: TOOLS });
    case 'resources/list': return rpcOk(id, { resources: [] });
    case 'prompts/list': return rpcOk(id, { prompts: [] });
    case 'tools/call': {
      const name = typeof p.name === 'string' ? p.name : '';
      if (!TOOL_NAMES.has(name)) return rpcErr(id, -32602, `Unknown tool \`${name.slice(0, 60)}\`. Call tools/list for the tools of the BetterSPICE web app.`);
      const args = p.arguments === undefined ? {} : p.arguments;
      if (!args || typeof args !== 'object' || Array.isArray(args)) return rpcErr(id, -32602, 'The tool arguments must be an object.');
      const out = await relay(name, args);
      if (out.error) return rpcOk(id, { content: [{ type: 'text', text: String(out.error) }], isError: true });
      return rpcOk(id, out.result);
    }
    default: return rpcErr(id, -32601, `Method \`${String(msg.method).slice(0, 60)}\` is not supported.`);
  }
}

async function mcp(request, env, url) {
  if (request.method !== 'POST') return reply({ error: { code: 'method', message: 'This MCP server answers POST requests only.' } }, 405, { allow: 'POST' });
  const origin = request.headers.get('origin');
  if (origin && !['https://claude.ai', 'https://claude.com', url.origin].includes(origin)) return reply({ error: { code: 'origin', message: 'Origin not allowed.' } }, 403);
  const bearer = /^Bearer (\S+)$/.exec(request.headers.get('authorization') || '');
  const t = bearer && parseToken(bearer[1]);
  if (!t) {
    if (await limited(env, 'RL_AUTH', ipOf(request), 30, 60000)) return tooMany();
    return unauthorized(url);
  }
  const stub = pairStub(env, t[1]);
  const body = await readText(request, MAX_MCP_BODY);
  if (body === null) return reply(rpcErr(null, -32700, 'The request was too big or too slow.'), 413);
  let parsed;
  try { parsed = JSON.parse(body); } catch { return reply(rpcErr(null, -32700, 'Parse error.'), 400); }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  if (!list.length || list.length > 20) return reply(rpcErr(null, -32600, 'Invalid request.'), 400);
  let dead = false;
  const out = [];
  for (const msg of list) {
    const needs = msg && msg.method === 'tools/call';
    const relay = async (tool, args) => {
      const r = await callDo(stub, '/rpc', { secret: t[2], tool, args });
      if (r.status === 401) { dead = true; return { error: 'unauthorized' }; }
      if (r.status === 429) return { error: 'Too many calls: wait a few seconds and go on. (At most 120 a minute, 4 at a time.)' };
      return r;
    };
    if (!needs) {
      // every request carries the token: confirm it is still a live pairing before answering
      const r = await callDo(stub, '/rpc', { secret: t[2], check: true });
      if (r.status === 401) return unauthorized(url, 'invalid_token');
      if (r.status === 429) return tooMany();
    }
    const a = await answer(msg, relay);
    if (dead) return unauthorized(url, 'invalid_token');
    if (a) out.push(a);
  }
  if (!out.length) return new Response(null, { status: 202, headers: HEADERS });
  return reply(Array.isArray(parsed) ? out : out[0]);
}

/* ------------------------------------------------------------ the tab's WebSocket */
async function tabSocket(request, env, url) {
  if (request.headers.get('upgrade') !== 'websocket') return reply({ error: { code: 'upgrade', message: 'This address is for the BetterSPICE web app only.' } }, 426);
  if (request.headers.get('origin') !== url.origin) return reply({ error: { code: 'origin', message: 'Only the BetterSPICE web app may connect here.' } }, 403);
  if (await limited(env, 'RL_PAIR', ipOf(request), 6, 60000)) return tooMany();
  const code = newPairingCode();
  const h = new Headers(request.headers);
  h.set('x-bs-code', code);
  return pairStub(env, await pairKey(code)).fetch(new Request('https://pairing.internal/ws', { headers: h }));
}

/** Called by worker.js for its paths; null for any other path. */
export async function handleClaude(request, env, url) {
  if (!env.PAIR) return null;
  const p = url.pathname;
  if (p === '/api/claude/ws') return tabSocket(request, env, url);
  if (p === '/mcp' || p === '/mcp/') return mcp(request, env, url);
  if (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp') return protectedResource(url);
  if (p === '/.well-known/oauth-authorization-server' || p === '/.well-known/oauth-authorization-server/mcp') return serverMetadata(url);
  if (p === '/oauth/register') return register(request, env);
  if (p === '/oauth/authorize') return authorize(request, env);
  if (p === '/oauth/token') return token(request, env);
  return null;
}

/* ------------------------------------------------------------ the Durable Object: one pairing */
/** One pairing between a browser tab and (at most) one Claude. Uses the WebSocket Hibernation API: between calls it is
 *  evicted from memory and costs no duration. Its storage holds only `st`, the phase and hashes, until it ends. */
export class Pairing {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.pending = new Map(); // call id -> resolve (in memory: a call in flight keeps the object awake)
    this.claim = null; // { id, resolve }
    this.stamps = []; // call times of the last minute
    this.seq = 0;
    this.ending = false;
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/ws') return this.openTab(request);
    let body = {};
    try { body = await request.json(); } catch { /* none */ }
    if (path === '/claim') return Response.json(await this.doClaim(body));
    if (path === '/token') return Response.json(await this.doToken(body));
    if (path === '/rpc') return Response.json(await this.doRpc(body));
    return new Response('not found', { status: 404 });
  }

  tab() { return this.ctx.getWebSockets()[0] || null; }
  send(msg) { try { this.tab()?.send(JSON.stringify(msg)); } catch { /* closing */ } }

  async openTab(request) {
    if (await this.ctx.storage.get('st')) return new Response('exists', { status: 409 });
    const now = Date.now();
    await this.ctx.storage.put('st', { phase: 'waiting', expires: now + PAIR_TTL_MS, last: now, claims: 0 });
    await this.ctx.storage.setAlarm(now + PAIR_TTL_MS);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].send(JSON.stringify({ t: 'code', code: showCode(request.headers.get('x-bs-code') || ''), ttl: Math.round(PAIR_TTL_MS / 1000) }));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async doClaim(b) {
    const st = await this.ctx.storage.get('st');
    if (!st || st.phase !== 'waiting' || !this.tab()) return { status: 'invalid' };
    if (st.claims >= MAX_CLAIMS) { await this.end('Too many attempts with this code. Get a new one.'); return { status: 'invalid' }; }
    st.phase = 'claiming'; st.claims++;
    await this.ctx.storage.put('st', st);
    const id = randomToken(9);
    const allowed = await new Promise(resolve => {
      const timer = setTimeout(() => { if (this.claim?.id === id) { this.claim = null; resolve(false); } }, CLAIM_WAIT_MS);
      this.claim = { id, resolve: v => { clearTimeout(timer); this.claim = null; resolve(v); } };
      this.send({ t: 'claim', id, from: String(b.from || 'Claude').slice(0, 80) });
    });
    const now = await this.ctx.storage.get('st');
    if (!now) return { status: 'invalid' }; // the tab closed while it was asked
    if (!allowed) {
      now.phase = 'waiting';
      await this.ctx.storage.put('st', now);
      this.send({ t: 'claim-over' });
      return { status: 'denied' };
    }
    const rand = randomToken(32);
    now.phase = 'approved';
    now.auth = { h: await sha256Hex(rand), challenge: String(b.challenge || ''), redirect: String(b.redirect || ''), client: String(b.client || ''), exp: Date.now() + 120000 };
    await this.ctx.storage.put('st', now);
    return { status: 'ok', code: rand };
  }

  async doToken(b) {
    const st = await this.ctx.storage.get('st');
    if (!st || st.phase !== 'approved' || !st.auth) return { status: 'invalid' };
    const a = st.auth;
    delete st.auth; st.phase = 'waiting'; // one try: any failure burns the code
    const ok = Date.now() < a.exp && sameText(a.h, await sha256Hex(String(b.rand))) && sameText(a.challenge, await sha256B64url(String(b.verifier)))
      && sameText(a.redirect, String(b.redirect)) && sameText(a.client, String(b.client));
    if (!ok) { await this.ctx.storage.put('st', st); this.send({ t: 'claim-over' }); return { status: 'invalid' }; }
    const tok = randomToken(32);
    const now = Date.now();
    st.phase = 'paired'; st.tok = await sha256Hex(tok); st.last = now; st.hardEnd = now + MAX_SESSION_MS; st.calls = 0;
    await this.ctx.storage.put('st', st);
    await this.ctx.storage.setAlarm(Math.min(now + IDLE_MS, st.hardEnd));
    this.send({ t: 'paired' });
    return { status: 'ok', token: tok };
  }

  async doRpc(b) {
    const st = await this.ctx.storage.get('st');
    if (!st || st.phase !== 'paired' || !this.tab() || !sameText(st.tok, await sha256Hex(String(b.secret)))) return { status: 401 };
    const now = Date.now();
    this.stamps = this.stamps.filter(x => now - x < 60000);
    if (this.stamps.length >= CALLS_PER_MIN || (b.tool && this.pending.size >= MAX_INFLIGHT)) return { status: 429 };
    this.stamps.push(now);
    if (now - st.last > 30000 || b.tool) {
      st.last = now;
      if (b.tool) st.calls = (st.calls || 0) + 1;
      await this.ctx.storage.put('st', st);
      await this.ctx.storage.setAlarm(Math.min(now + IDLE_MS, st.hardEnd));
    }
    if (b.check) return { status: 'ok' };
    const id = ++this.seq;
    const out = await new Promise(resolve => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ error: 'The BetterSPICE tab did not answer within 90 seconds. It may be busy with a long run: wait and try again.' }); }, CALL_WAIT_MS);
      this.pending.set(id, v => { clearTimeout(timer); resolve(v); });
      this.send({ t: 'call', id, tool: b.tool, args: b.args });
    });
    return out;
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > MAX_TAB_MESSAGE) { try { ws.close(1009, 'message too big'); } catch { /* gone */ } return; }
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'claim-reply') { if (this.claim && this.claim.id === m.id) this.claim.resolve(m.allow === true); }
    else if (m.t === 'result') { const r = this.pending.get(m.id); if (r) { this.pending.delete(m.id); r(m.error ? { error: String(m.error) } : { result: m.result }); } }
    else if (m.t === 'bye') await this.end('Disconnected from the tab.');
  }
  async webSocketClose() { await this.end('The BetterSPICE tab closed.'); }
  async webSocketError() { await this.end('The connection to the BetterSPICE tab failed.'); }

  async alarm() {
    const st = await this.ctx.storage.get('st');
    if (!st) return;
    const paired = st.phase === 'paired' || st.phase === 'approved';
    const due = paired && st.hardEnd ? Math.min(st.last + IDLE_MS, st.hardEnd) : st.expires;
    if (Date.now() >= due) { await this.end(paired ? (Date.now() >= (st.hardEnd || Infinity) ? 'The session reached its 12 hour limit.' : 'Claude was idle for 30 minutes.') : 'The pairing code expired.'); return; }
    await this.ctx.storage.setAlarm(due);
  }

  async end(reason) {
    if (this.ending) return;
    this.ending = true;
    for (const r of this.pending.values()) r({ error: 'The BetterSPICE tab was disconnected.' });
    this.pending.clear();
    this.claim?.resolve(false);
    const ws = this.tab();
    try { ws?.send(JSON.stringify({ t: 'ended', reason })); ws?.close(1000, 'ended'); } catch { /* gone */ }
    try { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); } catch { /* gone */ }
    this.ending = false;
  }
}
