// Connect Claude (web app): the pairing and relay logic of web/claude.js (the Worker side), and the tab side's result shaping
// (ui/src/web/claude/shape.ts). The Durable Object runs here on a fake storage and fake sockets. Run: node --test ui/tests/web-claude.test.mjs
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../../web/claude.js';
import { toMcpResult, cleanArgs, filterExamples, MAX_TEXT } from '../src/web/claude/shape.ts';
import tools from '../../web/mcp-tools.json' with { type: 'json' };

/* ------------------------------------------------------------ fakes */
function fakeCtx() {
  const kv = new Map();
  const sockets = [];
  const ctx = {
    alarm: null,
    storage: {
      get: async k => (kv.has(k) ? structuredClone(kv.get(k)) : undefined),
      put: async (k, v) => { kv.set(k, structuredClone(v)); },
      deleteAll: async () => { kv.clear(); },
      setAlarm: async t => { ctx.alarm = t; },
      deleteAlarm: async () => { ctx.alarm = null; },
    },
    acceptWebSocket: ws => { sockets.push(ws); },
    getWebSockets: () => sockets.filter(s => !s.closed),
    sockets, kv,
  };
  return ctx;
}
function fakeSocket() {
  return { sent: [], closed: false, send(m) { this.sent.push(JSON.parse(m)); }, close() { this.closed = true; }, last(t) { return [...this.sent].reverse().find(x => x.t === t); } };
}
/** A Pairing with its tab already connected (the 101 response is not constructible in node, so openTab's side effects are used). */
async function openPairing(code = 'ABCDEFGHJKLM') {
  const ctx = fakeCtx();
  const tab = fakeSocket();
  globalThis.WebSocketPair = class { constructor() { this[0] = {}; this[1] = tab; } };
  const d = new W.Pairing(ctx, {});
  try { await d.openTab(new Request('https://x/ws', { headers: { 'x-bs-code': code } })); } catch (e) { assert.ok(e instanceof RangeError, String(e)); }
  return { d, ctx, tab };
}
const pkce = async (verifier = 'v'.repeat(50)) => ({ verifier, challenge: await W.sha256B64url(verifier) });
const claimBody = challenge => ({ challenge, redirect: 'https://claude.ai/api/mcp/auth_callback', client: W.makeClientId(['https://claude.ai/api/mcp/auth_callback']), from: 'Claude' });
/** The tab answers a claim as soon as it arrives. */
function tabAnswers(d, tab, allow) {
  const t = setInterval(() => { const c = tab.last('claim'); if (c && !c.done) { c.done = true; d.webSocketMessage(tab, JSON.stringify({ t: 'claim-reply', id: c.id, allow })); clearInterval(t); } }, 1);
}
/** The whole OAuth part: claim, Allow, token. Returns the secret half of the access token. */
async function pairUp(d, tab) {
  const { verifier, challenge } = await pkce();
  const b = claimBody(challenge);
  tabAnswers(d, tab, true);
  const c = await d.doClaim(b);
  assert.equal(c.status, 'ok');
  const t = await d.doToken({ rand: c.code, verifier, redirect: b.redirect, client: b.client });
  assert.equal(t.status, 'ok');
  return t.token;
}

/* ------------------------------------------------------------ codes, ids and limits */
test('pairing codes: 12 characters of the 32 letter alphabet, no look-alikes, never the same twice', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) { const c = W.newPairingCode(); assert.match(c, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/); seen.add(c); }
  assert.equal(seen.size, 500);
  assert.equal(W.showCode('ABCDEFGHJKLM'), 'ABCD-EFGH-JKLM');
});
test('what a person types is accepted in any case with dashes or spaces, nothing else is', () => {
  assert.equal(W.normalizeCode('abcd-efgh-jklm'), 'ABCDEFGHJKLM');
  assert.equal(W.normalizeCode(' ABCD EFGH JKLM '), 'ABCDEFGHJKLM');
  for (const bad of ['', 'ABCD', 'ABCD-EFGH-JKLM-N', 'ABCD-EFGH-JKL0', 'ABCD-EFGH-JKLI', null, undefined, '../../x']) assert.equal(W.normalizeCode(bad), null, String(bad));
});
test('the Durable Object name hides the code and differs per code', async () => {
  const a = await W.pairKey('ABCDEFGHJKLM'), b = await W.pairKey('ABCDEFGHJKLN');
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
  assert.equal(a, await W.pairKey('ABCDEFGHJKLM'));
  assert.ok(!a.includes('ABCD'));
});
test('only Claude callback addresses may be registered', () => {
  for (const ok of ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3118/callback', 'http://127.0.0.1:54321/callback']) assert.equal(W.redirectAllowed(ok), true, ok);
  for (const bad of ['https://evil.example/cb', 'https://claude.ai/api/mcp/auth_callback/x', 'https://claude.ai.evil.example/api/mcp/auth_callback', 'http://claude.ai/api/mcp/auth_callback',
    'http://localhost/callback', 'http://localhost:80/cb', 'http://localhost.evil.example:3000/callback', 'javascript:alert(1)', 'http://127.0.0.1:1234/callback?x=1', '', null, 5]) assert.equal(W.redirectAllowed(bad), false, String(bad));
});
test('a client id carries its redirect addresses and a forged one is refused', () => {
  const id = W.makeClientId(['https://claude.ai/api/mcp/auth_callback']);
  assert.deepEqual(W.readClientId(id), ['https://claude.ai/api/mcp/auth_callback']);
  const forged = 'bs1.' + W.b64url(new TextEncoder().encode(JSON.stringify({ r: ['https://evil.example/cb'] })));
  assert.equal(W.readClientId(forged), null);
  for (const bad of ['', 'x', 'bs1.', 'bs1.!!!', 'bs1.' + 'A'.repeat(2000), null]) assert.equal(W.readClientId(bad), null);
});
test('codes and tokens have a fixed shape', () => {
  const k = 'a'.repeat(32), r = W.randomToken(32);
  assert.equal(r.length, 43);
  assert.ok(W.parseToken(`p_${k}.${r}`));
  assert.equal(W.parseToken(`p_${k}.${r}x`), null);
  assert.equal(W.parseToken(`a_${k}.${r}`), null);
  assert.ok(W.parseAuthCode(`a_${k}.${r}`));
  assert.equal(W.parseAuthCode(`p_${k}.${r}`), null);
  assert.equal(W.sameText('abc', 'abc'), true);
  assert.equal(W.sameText('abc', 'abd'), false);
  assert.equal(W.sameText('abc', 'ab'), false);
});
test('the memory limit lets a burst through up to the limit and recovers after the window', () => {
  W.resetLimits();
  const t = 1000;
  for (let i = 0; i < 5; i++) assert.equal(W.memLimit('ip1', 5, 60000, t), false);
  assert.equal(W.memLimit('ip1', 5, 60000, t), true);
  assert.equal(W.memLimit('ip2', 5, 60000, t), false); // another address is not held up
  assert.equal(W.memLimit('ip1', 5, 60000, t + 61000), false);
});

/* ------------------------------------------------------------ the MCP messages */
const rel = async () => ({ result: { content: [{ type: 'text', text: 'ok' }] } });
test('initialize, ping and the tool list', async () => {
  const i = await W.answer({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, rel);
  assert.equal(i.result.protocolVersion, '2025-06-18');
  assert.ok(i.result.capabilities.tools);
  assert.match(i.result.instructions, /browser tab/);
  assert.equal((await W.answer({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, rel)).result.protocolVersion, '2025-06-18');
  assert.deepEqual((await W.answer({ jsonrpc: '2.0', id: 2, method: 'ping' }, rel)).result, {});
  const l = (await W.answer({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, rel)).result.tools;
  assert.equal(l.length, tools.length);
  for (const t of l) { assert.ok(t.name && t.description && t.inputSchema.type === 'object', t.name); }
});
test('the web tool list leaves out what needs the disk or the desktop, and its prose is plain', () => {
  const names = tools.map(t => t.name);
  for (const out of ['save_circuit', 'create_part', 'create_symbol', 'get_report', 'verify_circuit', 'get_events', 'check_drawing', 'list_parts']) assert.ok(!names.includes(out), out);
  for (const t of ['open_circuit', 'apply', 'add_part', 'add_wire', 'simulate', 'run_analysis', 'screenshot', 'get_circuit', 'get_waveform', 'list_examples', 'open_example']) assert.ok(names.includes(t), t);
  assert.ok(!('path' in tools.find(t => t.name === 'open_circuit').inputSchema.properties));
  assert.ok(!('path' in tools.find(t => t.name === 'import_file').inputSchema.properties));
  assert.ok(!JSON.stringify(tools).includes('justify'));
});
test('every tool the web list offers is a method of the in-page dispatcher or a tool of the tab', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/agent/bridge.ts', import.meta.url), 'utf8');
  for (const t of tools) {
    if (t.name === 'list_examples') continue; // answered by ui/src/web/claude/link.ts
    assert.match(src, new RegExp(`^  (async )?${t.name}\\b|^  '?${t.name}'?:`, 'm'), t.name);
  }
});
test('notifications and responses get no answer, bad messages and unknown tools get an error', async () => {
  assert.equal(await W.answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, rel), null);
  assert.equal(await W.answer({ jsonrpc: '2.0', id: 4, result: {} }, rel), null);
  assert.equal((await W.answer({ id: 1, method: 'ping' }, rel)).error.code, -32600);
  assert.equal((await W.answer(null, rel)).error.code, -32600);
  assert.equal((await W.answer({ jsonrpc: '2.0', id: 5, method: 'nope' }, rel)).error.code, -32601);
  const u = await W.answer({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'save_circuit', arguments: {} } }, rel);
  assert.equal(u.error.code, -32602);
  assert.equal((await W.answer({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_circuit', arguments: [] } }, rel)).error.code, -32602);
  assert.equal((await W.answer({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: '__proto__' } }, rel)).error.code, -32602);
});
test('a tool call goes to the tab with its name and arguments, and its result comes back as it is', async () => {
  let seen;
  const a = await W.answer({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'add_part', arguments: { type: 'res', at: [4, 4] } } }, async (t, args) => { seen = [t, args]; return { result: { content: [{ type: 'text', text: 'R1' }] } }; });
  assert.deepEqual(seen, ['add_part', { type: 'res', at: [4, 4] }]);
  assert.equal(a.result.content[0].text, 'R1');
  const e = await W.answer({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'get_circuit' } }, async () => ({ error: 'The tab is gone.' }));
  assert.equal(e.result.isError, true);
  assert.equal(e.result.content[0].text, 'The tab is gone.');
});

/* ------------------------------------------------------------ the Durable Object */
test('the whole pairing: code, claim, Allow, token, calls, Disconnect', async () => {
  const { d, ctx, tab } = await openPairing();
  assert.deepEqual(tab.sent[0], { t: 'code', code: 'ABCD-EFGH-JKLM', ttl: 600 });
  assert.ok(ctx.alarm > Date.now());
  const secret = await pairUp(d, tab);
  assert.ok(tab.last('paired'));
  assert.equal((await d.doRpc({ secret, check: true })).status, 'ok');
  const p = d.doRpc({ secret, tool: 'get_circuit', args: {} });
  await new Promise(r => setTimeout(r, 5));
  const call = tab.last('call');
  assert.deepEqual([call.tool, call.args], ['get_circuit', {}]);
  await d.webSocketMessage(tab, JSON.stringify({ t: 'result', id: call.id, result: { content: [{ type: 'text', text: '{}' }] } }));
  assert.deepEqual(await p, { result: { content: [{ type: 'text', text: '{}' }] } });
  await d.webSocketMessage(tab, JSON.stringify({ t: 'bye' }));
  assert.equal(ctx.kv.size, 0, 'nothing is kept');
  assert.equal(tab.closed, true);
  assert.equal((await d.doRpc({ secret, check: true })).status, 401);
});
test('a wrong or missing secret is refused, and the right one is not needed to learn whether the pairing exists', async () => {
  const { d, tab } = await openPairing();
  const secret = await pairUp(d, tab);
  for (const bad of ['', 'x', secret.slice(1), secret + 'a', 'A'.repeat(43), undefined]) assert.equal((await d.doRpc({ secret: bad, check: true })).status, 401, String(bad));
  assert.equal((await d.doRpc({ secret, check: true })).status, 'ok');
});
test('a call before pairing is refused', async () => {
  const { d } = await openPairing();
  assert.equal((await d.doRpc({ secret: 'x'.repeat(43), tool: 'get_circuit', args: {} })).status, 401);
});
test('the tab declining ends the claim and no code is issued', async () => {
  const { d, tab } = await openPairing();
  const { challenge } = await pkce();
  tabAnswers(d, tab, false);
  assert.deepEqual(await d.doClaim(claimBody(challenge)), { status: 'denied' });
  assert.ok(tab.last('claim-over'));
  const { token } = (await d.doToken({ rand: 'x', verifier: 'v'.repeat(50) })) || {};
  assert.equal(token, undefined);
});
test('a claim the tab never answers is denied after 60 seconds', async () => {
  const { d } = await openPairing();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const p = d.doClaim(claimBody((await pkce()).challenge));
    await new Promise(r => setImmediate(r));
    mock.timers.tick(W.CLAIM_WAIT_MS + 1);
    assert.deepEqual(await p, { status: 'denied' });
  } finally { mock.timers.reset(); }
});
test('a second client cannot claim while one is being asked or once Claude is paired', async () => {
  const { d, tab } = await openPairing();
  const b = claimBody((await pkce()).challenge);
  const first = d.doClaim(b);
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(await d.doClaim(b), { status: 'invalid' }); // asked already
  tabAnswers(d, tab, true);
  assert.equal((await first).status, 'ok');
  assert.deepEqual(await d.doClaim(b), { status: 'invalid' }); // approved, not yet exchanged
  const { d: d2, tab: tab2 } = await openPairing();
  await pairUp(d2, tab2);
  assert.deepEqual(await d2.doClaim(b), { status: 'invalid' }); // paired
});
test('the authorization code works once, only with its PKCE verifier, redirect address and client', async () => {
  const cases = [
    ['wrong verifier', (b, c) => ({ rand: c.code, verifier: 'w'.repeat(50), redirect: b.redirect, client: b.client })],
    ['wrong redirect', (b, c, v) => ({ rand: c.code, verifier: v, redirect: 'https://claude.ai/other', client: b.client })],
    ['wrong client', (b, c, v) => ({ rand: c.code, verifier: v, redirect: b.redirect, client: 'bs1.x' })],
    ['wrong code', (b, c, v) => ({ rand: 'z'.repeat(43), verifier: v, redirect: b.redirect, client: b.client })],
  ];
  for (const [name, mk] of cases) {
    const { d, tab } = await openPairing();
    const { verifier, challenge } = await pkce();
    const b = claimBody(challenge);
    tabAnswers(d, tab, true);
    const c = await d.doClaim(b);
    assert.equal((await d.doToken(mk(b, c, verifier))).status, 'invalid', name);
    // the code is burned by the failed try
    assert.equal((await d.doToken({ rand: c.code, verifier, redirect: b.redirect, client: b.client })).status, 'invalid', name + ' then right');
  }
  const { d, tab } = await openPairing();
  const { verifier, challenge } = await pkce();
  const b = claimBody(challenge);
  tabAnswers(d, tab, true);
  const c = await d.doClaim(b);
  const args = { rand: c.code, verifier, redirect: b.redirect, client: b.client };
  assert.equal((await d.doToken(args)).status, 'ok');
  assert.equal((await d.doToken(args)).status, 'invalid', 'replay');
});
test('an authorization code expires after two minutes', async () => {
  const { d, tab } = await openPairing();
  const { verifier, challenge } = await pkce();
  const b = claimBody(challenge);
  tabAnswers(d, tab, true);
  const c = await d.doClaim(b);
  const real = Date.now;
  Date.now = () => real() + 121000;
  try { assert.equal((await d.doToken({ rand: c.code, verifier, redirect: b.redirect, client: b.client })).status, 'invalid'); } finally { Date.now = real; }
});
test('three claims and the pairing ends: a code cannot be tried again and again', async () => {
  const { d, tab, ctx } = await openPairing();
  const b = claimBody((await pkce()).challenge);
  for (let i = 0; i < W.MAX_CLAIMS; i++) { tabAnswers(d, tab, false); tab.sent.length = 0; assert.equal((await d.doClaim(b)).status, 'denied'); }
  assert.equal((await d.doClaim(b)).status, 'invalid');
  assert.equal(ctx.kv.size, 0);
  assert.ok(tab.last('ended'));
});
test('closing the tab ends the pairing, drops calls in flight and forgets the token', async () => {
  const { d, tab, ctx } = await openPairing();
  const secret = await pairUp(d, tab);
  const p = d.doRpc({ secret, tool: 'simulate', args: { analysis: 'op' } });
  await new Promise(r => setTimeout(r, 5));
  tab.closed = true;
  await d.webSocketClose();
  assert.match((await p).error, /disconnected/);
  assert.equal(ctx.kv.size, 0);
  assert.equal((await d.doRpc({ secret, check: true })).status, 401);
});
test('a pairing nobody claims ends after 10 minutes, an idle one after 30', async () => {
  const real = Date.now;
  try {
    let { d, ctx, tab } = await openPairing();
    Date.now = () => real() + W.PAIR_TTL_MS - 1000;
    await d.alarm();
    assert.equal(ctx.kv.size, 1);
    Date.now = () => real() + W.PAIR_TTL_MS + 1000;
    await d.alarm();
    assert.equal(ctx.kv.size, 0);
    assert.match(tab.last('ended').reason, /expired/);
    Date.now = real;
    ({ d, ctx, tab } = await openPairing());
    const secret = await pairUp(d, tab);
    Date.now = () => real() + W.IDLE_MS - 1000;
    await d.alarm();
    assert.equal(ctx.kv.size, 1);
    Date.now = () => real() + W.IDLE_MS + 1000;
    await d.alarm();
    assert.equal(ctx.kv.size, 0);
    assert.match(tab.last('ended').reason, /idle/);
    assert.equal((await d.doRpc({ secret, check: true })).status, 401);
  } finally { Date.now = real; }
});
test('a call renews the idle time', async () => {
  const real = Date.now;
  try {
    const { d, ctx, tab } = await openPairing();
    const secret = await pairUp(d, tab);
    Date.now = () => real() + W.IDLE_MS - 5000;
    const p = d.doRpc({ secret, tool: 'get_circuit', args: {} });
    await new Promise(r => setTimeout(r, 5));
    await d.webSocketMessage(tab, JSON.stringify({ t: 'result', id: tab.last('call').id, result: {} }));
    await p;
    Date.now = () => real() + W.IDLE_MS + 5000;
    await d.alarm();
    assert.equal(ctx.kv.size, 1, 'still paired');
  } finally { Date.now = real; }
});
test('a flood: 120 calls a minute at most, 4 at once', async () => {
  const { d, tab } = await openPairing();
  const secret = await pairUp(d, tab);
  const open = [];
  for (let i = 0; i < W.MAX_INFLIGHT; i++) open.push(d.doRpc({ secret, tool: 'get_circuit', args: {} }));
  await new Promise(r => setTimeout(r, 5));
  assert.equal((await d.doRpc({ secret, tool: 'get_circuit', args: {} })).status, 429, 'fifth at once');
  for (const c of tab.sent.filter(m => m.t === 'call')) await d.webSocketMessage(tab, JSON.stringify({ t: 'result', id: c.id, result: {} }));
  await Promise.all(open);
  let refused = 0;
  for (let i = 0; i < 200; i++) if ((await d.doRpc({ secret, check: true })).status === 429) refused++;
  assert.ok(refused >= 70, `refused ${refused}`);
  assert.equal((await d.doRpc({ secret: 'x'.repeat(43), check: true })).status, 401);
});
test('messages from the tab that are too big or not JSON are ignored or close the tab', async () => {
  const { d, tab } = await openPairing();
  await d.webSocketMessage(tab, 'not json');
  await d.webSocketMessage(tab, JSON.stringify({ t: 'result', id: 999, result: {} }));
  await d.webSocketMessage(tab, JSON.stringify(['x']));
  assert.equal(tab.closed, false);
  await d.webSocketMessage(tab, 'x'.repeat(1200000));
  assert.equal(tab.closed, true);
});
test('a tab that answers a call that is not its own (a made-up id) changes nothing', async () => {
  const { d, tab } = await openPairing();
  const secret = await pairUp(d, tab);
  const p = d.doRpc({ secret, tool: 'get_circuit', args: {} });
  await new Promise(r => setTimeout(r, 5));
  const id = tab.last('call').id;
  await d.webSocketMessage(tab, JSON.stringify({ t: 'result', id: id + 100, result: { forged: true } }));
  await d.webSocketMessage(tab, JSON.stringify({ t: 'result', id, result: { real: true } }));
  assert.deepEqual(await p, { result: { real: true } });
});

/* ------------------------------------------------------------ the tab's side: shaping results */
test('results become MCP content: text, a screenshot as an image, errors with their data', () => {
  assert.deepEqual(toMcpResult('get_circuit', { result: { parts: [] } }), { content: [{ type: 'text', text: '{"parts":[]}' }] });
  assert.deepEqual(toMcpResult('get_circuit', { result: null }).content[0].text, 'null');
  const img = toMcpResult('screenshot', { result: { png: 'data:image/png;base64,AAAA' } });
  assert.equal(img.content[0].type, 'image');
  assert.equal(img.content[0].data, 'AAAA');
  const big = toMcpResult('screenshot', { result: { png: 'A'.repeat(800000) } });
  assert.equal(big.isError, true);
  const err = toMcpResult('add_part', { error: { message: 'No such part.', data: { diags: [1] } } });
  assert.equal(err.isError, true);
  assert.match(err.content[0].text, /No such part\.\n\{"diags":\[1\]\}/);
});
test('a result that is too big is cut into valid JSON, a list keeps whole items', () => {
  const list = Array.from({ length: 5000 }, (_, i) => ({ name: 'example ' + i, d: 'x'.repeat(60) }));
  const r = toMcpResult('list_examples', { result: list });
  assert.ok(r.content[0].text.length <= MAX_TEXT);
  JSON.parse(r.content[0].text);
  assert.match(r.content[1].text, /Showing the first \d+ of 5000/);
  const obj = toMcpResult('get_waveform', { result: { y: 'z'.repeat(300000) } });
  const w = JSON.parse(obj.content[0].text);
  assert.equal(w.truncated, true);
});
test('arguments: author and file paths are not passed on', () => {
  assert.deepEqual(cleanArgs('add_part', { type: 'res', author: 'ai:someone-else' }), { type: 'res' });
  assert.deepEqual(cleanArgs('get_circuit', undefined), {});
  assert.throws(() => cleanArgs('open_circuit', { path: 'C:/x.bsc' }), /no files/);
  assert.throws(() => cleanArgs('import_file', { path: '/etc/passwd' }), /no files/);
  assert.throws(() => cleanArgs('get_circuit', [1]), /object/);
  assert.ok(cleanArgs('open_circuit', { json: {} }));
});
test('list_examples filters like the desktop tool', () => {
  const l = [{ path: 'examples/a.bsc', name: 'RC low-pass', category: 'Filters', description: 'passive' }, { path: 'examples/b.bsc', name: 'Buck', category: 'Power', description: 'switching' }];
  assert.equal(filterExamples(l, { query: 'buck' }).examples.length, 1);
  assert.equal(filterExamples(l, { category: 'filters' }).examples[0].name, 'RC low-pass');
  assert.equal(filterExamples(l, { limit: 1, offset: 1 }).examples[0].name, 'Buck');
  assert.equal(filterExamples(l, {}).total, 2);
});
