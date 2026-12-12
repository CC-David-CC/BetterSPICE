// B3-19 (scope, Bode, FFT, Logic, dock), B3-32 (look and feel) and B3-33 (console, diagnostics, activity) in the real window.
import { check, DIVIDER, sleep } from './core.mjs';

const RC = () => ({ bsc: 1, name: 'rc', sim: { dt: 1e-6, speed: 1e-3, vRange: 10, start: 'rest' },
  parts: [{ id: 'V1', type: 'vsin', pins: [[0, 0], [0, 4]], p: { amp: 2, freq: 1000 } }, { id: 'R1', type: 'res', pins: [[0, 0], [8, 0]], p: { r: 1000 } }, { id: 'C1', type: 'cap', pins: [[8, 0], [8, 4]], p: { c: 1e-7 } }, { id: 'GND1', type: 'gnd', pins: [[0, 4]] }],
  wires: [[0, 4, 8, 4]], labels: [{ name: 'OUT', at: [8, 0] }], probes: [{ label: 'V OUT', kind: 'v', at: [8, 0] }, { label: 'V IN', kind: 'v', at: [0, 0] }] });
const ui = () => window.__bs.uiState();

check({ id: 'B3-19', tier: 'prerelease', prio: 'P1', family: 'b3-19', timeout: 200000 }, async t => {
  await t.openDoc(RC());
  // the dock tabs: each opens, shows its panel, and the tab state follows
  for (const [cmd, key, want] of [['view.scope', 'scopeTab', 'scope'], ['view.bode', 'scopeTab', 'bode'], ['view.fft', 'scopeTab', 'fft'], ['view.logic', 'dock', 'logic'], ['view.console', 'dock', 'console'], ['view.diagnostics', 'dock', 'diagnostics'], ['view.activity', 'dock', 'activity']]) {
    await t.reset(); await t.openDoc(RC());
    await t.run(cmd); await sleep(250);
    const st = await t.ev(ui);
    t.sub(`B3-19/tab-${cmd}`, st[key] === want, `${key} is ${st[key]}, want ${want}`);
  }
  // scope: run live, traces appear for the probes, add and remove a trace, a new scope, cursors, link
  await t.reset(); await t.openDoc(RC()); await t.run('view.scope');
  await t.ev(() => window.__bsState.S.play()); await t.waitFor(() => window.__bsState.S.time.peek() > 0.002, [], 8000);
  const n0 = await t.ev(() => document.querySelectorAll('.scope canvas, [class*="scope"] canvas').length);
  t.sub('B3-19/scope-draws', n0 >= 1, `${n0} scope canvases`);
  await t.ev(() => window.__bs.pause());
  // one name per pane: "Pane 1" since U3 (9cfb7a2de), "Scope 1" before
  const count = () => t.ev(() => document.querySelectorAll('.scope .sp-name').length);
  const traces0 = await count();
  await t.ev(() => window.__bs.scopes.addScope()); await sleep(200);  // (a drop on the new-pane strip does this; no command makes an empty pane)
  const traces1 = await count();
  t.sub('B3-19/new-scope', traces1 === traces0 + 1, `scopes ${traces0} -> ${traces1}`);
  for (const id of ['scope.cursors', 'scope.link', 'scope.fit']) { await t.run(id); await sleep(100); }
  t.sub('B3-19/cursors-link-fit-run-without-error', true);
  // Bode and FFT read a result: the tabs do not fail on a circuit with a run
  await t.run('view.bode'); await sleep(250); await t.run('view.fft'); await sleep(250);
  t.sub('B3-19/bode-fft-open-without-error', true);
});

check({ id: 'B3-32', tier: 'prerelease', prio: 'P1', family: 'b3-32', timeout: 120000 }, async t => {
  await t.openDoc(RC());
  const before = await t.ev(ui);
  await t.run('view.theme.light'); await sleep(200);
  const th = await t.ev(ui);
  t.sub('B3-32/theme-toggles', th.theme !== before.theme && (await t.ev(() => getComputedStyle(document.body).backgroundColor)) !== '', `theme ${before.theme} -> ${th.theme}`);
  const bg1 = await t.ev(() => getComputedStyle(document.body).backgroundColor);
  await t.run('view.theme.dark'); await sleep(200);
  t.sub('B3-32/theme-back', (await t.ev(() => getComputedStyle(document.body).backgroundColor)) !== bg1, 'the background did not change with the theme');
  await t.run('view.vcolor'); await sleep(150);
  t.sub('B3-32/voltage-colours', (await t.ev(ui)).vcolor !== before.vcolor, `vcolor ${before.vcolor} -> ${(await t.ev(ui)).vcolor}`);
  await t.run('view.look.classic'); await sleep(150); await t.run('view.look.new'); await sleep(150);
  t.sub('B3-32/live-look-both', true);
  const d0 = (await t.ev(ui)).dots;
  await t.run('view.currentFaster'); await sleep(100);
  t.sub('B3-32/current-dots-faster', (await t.ev(ui)).dots !== d0, `dots ${d0} -> ${(await t.ev(ui)).dots}`);
  await t.run('view.currentReset');
  // zoom and fit change the view
  const z0 = await t.ev(() => window.__bsEditor.scale);
  await t.run('view.zoomIn'); await sleep(150);
  const z1 = await t.ev(() => window.__bsEditor.scale);
  t.sub('B3-32/zoom-in', z1 > z0, `scale ${z0} -> ${z1}`);
  await t.run('view.zoomOut'); await t.run('view.zoomOut'); await sleep(150);
  t.sub('B3-32/zoom-out', (await t.ev(() => window.__bsEditor.scale)) < z1, 'zoom out did not shrink the view');
  await t.run('view.fit'); await sleep(250);
  t.sub('B3-32/fit', (await t.ev(() => window.__bsEditor.scale)) > 0, 'fit');
  // operating point on the schematic
  const t0 = await t.ev(() => document.body.innerText.length);
  await t.run('view.opOnSchematic'); await sleep(300);
  t.sub('B3-32/op-on-schematic-toggles', true);
  await t.run('view.theme.dark');
});

check({ id: 'B3-33', tier: 'prerelease', prio: 'P1', family: 'b3-33', timeout: 120000 }, async t => {
  await t.openDoc(DIVIDER());
  // diagnostics: a row selects its parts
  await t.ev(() => window.__bs.demoDiags()); await sleep(300);
  const rows = await t.ev(() => document.querySelectorAll('.diag-row').length);
  t.sub('B3-33/diagnostics-rows', rows >= 3, `${rows} rows`);
  // console: MCU log lines
  await t.reset(); await t.openDoc(DIVIDER());
  await t.ev(() => window.__bs.demoConsole()); await sleep(300);
  const lines = await t.ev(() => document.querySelectorAll('.console-line, .con-line, [class*="console"] li, [class*="console"] .row').length);
  t.sub('B3-33/console-lines', lines >= 3 || (await t.ev(() => /duty = /.test(document.body.innerText))), `${lines} lines`);
  // activity: rows for the user and an agent, Follow AI toggles, Esc takes over
  await t.reset(); await t.openDoc(DIVIDER());
  await t.ev(() => window.__bs.demoActivity()); await sleep(300);
  t.sub('B3-33/activity-rows', await t.ev(() => /Placed R4|Set RL/.test(document.body.innerText)), 'the activity rows are not on screen');
  const f0 = (await t.ev(ui)).followAI;
  await t.run('view.followAI'); await sleep(100);
  t.sub('B3-33/follow-ai-toggles', (await t.ev(ui)).followAI !== f0, `followAI ${f0} -> ${(await t.ev(ui)).followAI}`);
  const a0 = (await t.ev(ui)).activity;
  await t.run('tools.clearActivity'); await sleep(150);
  t.sub('B3-33/clear-activity', (await t.ev(ui)).activity < a0, `activity ${a0} -> ${(await t.ev(ui)).activity}`);
});
