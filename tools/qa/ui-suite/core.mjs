// The UI suite framework (beta suite, WP3). One app start, many checks:
//   * the app is started once by tools/qa/real-exe.py (a hidden desktop, a private identifier), this file connects once,
//     reloads once with ?e2e=1 and runs every check in the same page;
//   * reset() brings the page to a known state between checks (no reload): one blank tab, schematic view, no dialog, no
//     menu, simulation paused, select tool, dock closed. A check that crashed, hung or left a listener behind makes the next
//     one start from a reload;
//   * waitFor() polls a condition in the page, never a fixed sleep;
//   * page errors, console errors, CSP violations, failed requests and native JS dialogs during a check fail that check;
//   * one JSON line per check on stdout: {"id","ok","skip","ms","msg"} (the runner contract of tools/test/run_tier.py);
//   * browser.disconnect() at the end: a missing disconnect keeps the node process, and with it the app, alive.
import { mkdirSync, appendFileSync, writeFileSync, existsSync, readFileSync, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { connect, sleep, root } from '../real-exe-lib.mjs';

export { sleep, root };
export const TIERS = ['quick', 'prerelease', 'weekly'];
const registry = [];
/** S.check({ id, tier, prio, family, timeout, bug, needs, keepState, errorsOk }, async t => {...}) */
export function check(meta, fn) { registry.push({ tier: 'quick', prio: 'P1', timeout: 30000, ...meta, fn }); }
export function checks() { return registry; }

export class Fail extends Error {}
export class Skip extends Error {}

const BLANK = { bsc: 1, name: 'untitled', sim: { dt: 1e-6, speed: 1e-3, vRange: 10, start: 'rest' }, parts: [], wires: [], labels: [], probes: [] };
export const blankDoc = () => JSON.parse(JSON.stringify(BLANK));

/** A small circuit used by many checks: V1 5 V, R1 1k, R2 1k, a divider with a probe on OUT. Pins on the grid. */
export const DIVIDER = () => ({
  bsc: 1, name: 'divider', sim: { dt: 1e-6, speed: 1e-3, vRange: 10, start: 'rest' },
  parts: [
    { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } },
    { id: 'R1', type: 'res', pins: [[0, 0], [8, 0]], p: { r: 1000 } },
    { id: 'R2', type: 'res', pins: [[8, 0], [8, 4]], p: { r: 1000 } },
    { id: 'GND1', type: 'gnd', pins: [[0, 4]] },
  ],
  wires: [[0, 4, 8, 4]], labels: [{ name: 'OUT', at: [8, 0] }], probes: [{ label: 'V OUT', kind: 'v', at: [8, 0] }],
});

export class Ctx {
  constructor(env) { Object.assign(this, env); this.notes = []; }
  ev(fn, ...a) { return this.page.evaluate(fn, ...a); }
  sleep(ms) { return sleep(ms); }
  fail(msg) { throw new Fail(msg); }
  skip(msg) { throw new Skip(msg); }
  ok(cond, msg, extra = '') { if (!cond) throw new Fail(msg + (extra ? ` (${extra})` : '')); }
  eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Fail(`${msg}: got ${JSON.stringify(a)?.slice(0, 160)}, want ${JSON.stringify(b)?.slice(0, 160)}`); }
  near(a, b, rel, msg) { if (!(Math.abs(a - b) <= Math.abs(b) * rel + 1e-12)) throw new Fail(`${msg}: got ${a}, want ${b} (tolerance ${rel * 100}%)`); }
  /** Poll `fn` in the page every 40 ms until it returns something truthy; resolves that value, or null on timeout. */
  async waitFor(fn, args = [], timeout = 8000) {
    try { const h = await this.page.waitForFunction(fn, { timeout, polling: 40 }, ...args); return await h.jsonValue(); } catch (e) { if (e?.name === 'TimeoutError' || /Timeout|timeout|exceeded/.test(String(e.message))) return null; throw e; }
  }
  /** Poll a node-side async predicate. */
  async until(fn, timeout = 8000, every = 50) {
    const t0 = Date.now();
    for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(every); }
  }
  async must(promise, what) { const v = await promise; if (!v) throw new Fail(`timed out waiting for ${what}`); return v; }
  /** "Ctrl+Shift+P", "F5", "Alt+1", "Escape", "Space", "ArrowLeft", "Delete", "A". */
  async press(combo) {
    const parts = combo.split('+').map(s => s.trim());
    const key = parts.pop(), mods = parts.map(m => ({ ctrl: 'Control', control: 'Control', shift: 'Shift', alt: 'Alt', meta: 'Meta', cmd: 'Meta' })[m.toLowerCase()]);
    const named = { space: 'Space', esc: 'Escape', escape: 'Escape', enter: 'Enter', return: 'Enter', tab: 'Tab', delete: 'Delete', del: 'Delete', backspace: 'Backspace',
      left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert' };
    let code = named[key.toLowerCase()] ?? key;
    if (/^[A-Za-z]$/.test(code)) code = 'Key' + code.toUpperCase();
    else if (/^[0-9]$/.test(code)) code = 'Digit' + code;
    else if (/^f\d+$/i.test(code)) code = code.toUpperCase();
    else if (code === '=' || code === '+') code = 'Equal';
    else if (code === '-') code = 'Minus';
    else if (code === ',') code = 'Comma';
    else if (code === '.') code = 'Period';
    else if (code === '/') code = 'Slash';
    else if (code === '[') code = 'BracketLeft';
    else if (code === ']') code = 'BracketRight';
    else if (code === '\\') code = 'Backslash';
    else if (code === '`') code = 'Backquote';
    for (const m of mods) await this.page.keyboard.down(m);
    try { await this.page.keyboard.press(code); } finally { for (const m of mods.reverse()) await this.page.keyboard.up(m); }
  }
  /** Mouse position of a grid point on screen: the editor's own conversion when it has one, else the canvas origin. */
  async canvasCentre() { return this.ev(() => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }); }
  async focusCanvas() { const [x, y] = await this.canvasCentre(); await this.page.mouse.click(x, y); }
  async openDoc(json) { await this.ev(d => { window.__bsState.C.openDoc(d); }, json); await sleep(30); }
  async run(id) { return this.ev(i => window.__bs.run(i), id); }
  docJson() { return this.ev(() => JSON.parse(JSON.stringify(window.__bsState.C.doc.peek()))); }
  rootJson() { return this.ev(() => JSON.parse(window.__bsState.C.serialize(window.__bsState.C.root.peek()))); }
  dialogOpen() { return this.ev(() => !!document.querySelector('[role="dialog"]')); }
  toastText() { return this.ev(() => document.querySelector('#toast')?.textContent ?? ''); }
  async shot(name) { mkdirSync(this.shots, { recursive: true }); const p = path.join(this.shots, name + '.png'); await this.page.screenshot({ path: p }); return p; }
  // ---- the native-dialog hook (src-tauri test-dialogs feature): the next dialog gets this path or `cancel` ----
  get hasDialogHook() { return process.env.BS_UI_HOOK === '1'; }
  answerDialog(p) { appendFileSync(this.dialogQueue, (p === null ? 'cancel' : (process.platform === 'win32' ? String(p).split('/').join(path.sep) : String(p))) + '\n'); }
  dialogLog() { const f = this.dialogQueue + '.log'; return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { const [kind, title, suggested] = l.split('\t'); return { kind, title, suggested }; }) : []; }
  clearDialogQueue() { writeFileSync(this.dialogQueue, ''); }
  needHook() { if (!this.hasDialogHook) this.skip('the exe has no native-dialog hook (build with --features test-dialogs): skipped'); }
  /** The bspice command line (BS_BSPICE, set by tools/qa/ui-suite.py --bspice): headless, port 1, stdin closed. Returns stdout. */
  bspice(args, timeout = 30000) {
    const bin = process.env.BS_BSPICE;
    if (!bin) this.skip('BS_BSPICE is not set (pass --bspice <bspice.exe>): skipped');
    return execFileSync(bin, args, { env: { ...process.env, BSPICE_PORT: '1' }, stdio: ['ignore', 'pipe', 'pipe'], timeout, maxBuffer: 1 << 26 }).toString('utf8');
  }
  fileExists(p) { try { return statSync(p).isFile(); } catch { return false; } }
  readText(p) { return readFileSync(p, 'utf8'); }
  rm(p) { try { rmSync(p, { force: true }); } catch { /* gone */ } }
  scratchPath(name) { return path.join(this.out, name).replace(/\\/g, '/'); }
  note(m) { this.notes.push(m); }
  /** One more result line for a check that sweeps many things (a command, a screen, a file). When a check reports subs, its own
   *  line is left out unless it failed as a whole. Errors the page raised since the last sub are charged to this one. */
  sub(id, ok, msg = '', { skip = false, bug = null } = {}) {
    const errs = this.log.errors.slice(this.subMark ?? this.e0).filter(e => !(this.meta.errorsOk && this.meta.errorsOk.test(e)));
    this.subMark = this.log.errors.length;
    const now = Date.now();
    let m = msg;
    if (ok && errs.length) { ok = false; m = ('page errors: ' + errs.slice(0, 2).map(x => x.slice(0, 160)).join(' | ')); }
    if (bug && !ok) m = `${bug}: ${m}`;
    this.subs = (this.subs ?? 0) + 1;
    this.report({ id, ok: ok || skip, skip, ms: now - (this.subT ?? this.t0), msg: m.slice(0, 400) }, ok, skip);
    this.subT = Date.now();
  }
  /** A fresh page, as at the start of the run (panes, library groups, sizes back to their defaults). */
  async reload() { await this.page.goto(this.page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' }); await this.page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 }); await hardReset(this.page); this.subMark = this.log.errors.length; }
  async reset() { await hardReset(this.page); this.subMark = this.log.errors.length; }
}

const RESET_JS = async () => {
  const w = window, { C } = w.__bsState, B = w.__bs;
  try { B.pause(); } catch { /* not running */ }
  w.__bsState.S.pause?.();
  for (const id of ['escape']) B.run(id);
  document.activeElement?.blur?.();
  // the floating user guide stays open across dialogs: F1 toggles it, else its own close button
  if (document.querySelector('aside.guide-float')) {
    B.run('help.guide');
    await new Promise(r => setTimeout(r, 120));
    const g = document.querySelector('aside.guide-float');
    if (g) [...g.querySelectorAll('button')].find(b => /close|^x$|×|✕/i.test((b.getAttribute('aria-label') || '') + b.textContent + (b.title || '')))?.click();
  }
  // tabs: close all but one, then a blank document in it
  for (let i = 0; i < 40 && C.docs.peek().length > 1; i++) C.closeTab(C.docs.peek()[C.docs.peek().length - 1].id);
  C.openDoc({ bsc: 1, name: 'untitled', sim: { dt: 1e-6, speed: 1e-3, vRange: 10, start: 'rest' }, parts: [], wires: [], labels: [], probes: [] });
  C.tool.value = { kind: 'select' };
  B.select([]);
  B.dock('none');
  B.run('view.schematic');
  return true;
};

export async function startSuite({ onlyDeadline } = {}) {
  const { browser, page, log, ev } = await connect();
  await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
  return { browser, page, log, ev };
}

async function hardReset(page) {
  // close every dialog with Esc (a lazy one, the symbol editor, may need a second press: the checks that open one wait for it first)
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Escape').catch(() => {});
    await new Promise(r => setTimeout(r, 40));
    if (!(await page.evaluate(() => !!document.querySelector('[role="dialog"]')))) break;
    await new Promise(r => setTimeout(r, 120));
  }
  await page.evaluate(RESET_JS);
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3000, polling: 30 }).catch(() => {});
}

const emit = o => process.stdout.write(JSON.stringify(o) + '\n');
const counts = { pass: 0, bad: 0, skipped: 0 };

/** Run the registered checks. opts: { tier, only: RegExp|null, family, out, shots, dialogQueue, deadlineMs } */
export async function runAll(opts) {
  const rank = TIERS.indexOf(opts.tier);
  const sel = registry.filter(c => (opts.exact ? TIERS.indexOf(c.tier) === rank : TIERS.indexOf(c.tier) <= rank) && (!opts.only || opts.only.test(c.id) || opts.only.test(c.family ?? '')) && (!opts.family || (c.family ?? '').split(',').some(f => opts.family.includes(f))));
  if (opts.list) { for (const c of sel) console.log(`${c.id}\t${c.tier}\t${c.prio}\t${c.family ?? ''}`); return 0; }
  mkdirSync(opts.out, { recursive: true });
  writeFileSync(opts.dialogQueue, '');
  const t00 = Date.now();
  let app;
  try { app = await startSuite(); } catch (e) { for (const c of sel) emit({ id: c.id, ok: false, skip: false, ms: 0, msg: 'the app did not start: ' + String(e.message).slice(0, 200) }); return 1; }
  const { browser, page, log } = app;
  const env = { page, log, out: opts.out, shots: opts.shots, dialogQueue: opts.dialogQueue, browser, startMs: t00 };
  let dirty = false;
  const watchdog = setTimeout(() => { console.error('ui-suite: global deadline reached, ending the run'); emit({ id: 'ui-suite:deadline', ok: false, skip: false, ms: Date.now() - t00, msg: 'the suite hit its own deadline' }); browser.disconnect().finally(() => process.exit(1)); }, opts.deadlineMs ?? 3300000);
  try {
    await hardReset(page);
    for (const c of sel) {
      const t0 = Date.now();
      const t = new Ctx(env);
      t.meta = c; t.t0 = t.subT = t0;
      t.report = (o, ok, skip) => { emit(o); if (skip) counts.skipped++; else if (ok) counts.pass++; else counts.bad++; };
      let ok = true, skip = false, msg = '';
      try {
        if (dirty) { await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' }); await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 }); dirty = false; }
        if (!c.keepState) await hardReset(page);
        t.e0 = log.errors.length;
        let timer;
        await Promise.race([c.fn(t), new Promise((_, rej) => { timer = setTimeout(() => rej(new Fail(`timed out after ${c.timeout / 1000} s`)), c.timeout); })]).finally(() => clearTimeout(timer));
        const errs = log.errors.slice(t.subs ? (t.subMark ?? t.e0) : t.e0).filter(e => !(c.errorsOk && c.errorsOk.test(e)));
        if (errs.length) throw new Fail('page errors: ' + errs.slice(0, 3).map(s => s.slice(0, 200)).join(' | '));
        const csp = await page.evaluate(() => window.__csp?.splice(0) ?? []).catch(() => []);
        if (csp.length) throw new Fail('CSP violation: ' + csp[0]);
        msg = t.notes.join('; ');
      } catch (e) {
        if (e instanceof Skip) { skip = true; msg = e.message.includes('skipped') ? e.message : e.message + ': skipped'; } else { ok = false; msg = (e instanceof Fail ? e.message : 'error: ' + String(e?.stack ?? e).split('\n').slice(0, 2).join(' ')).slice(0, 400); dirty = true; }
      }
      if (c.bug && !ok) msg = `${c.bug}: ${msg}`;
      if (c.bug && ok && !skip) msg = (msg ? msg + '; ' : '') + `${c.bug} fixed? this check passes now`;
      // a sweep that reported its own lines needs no line of its own, unless it failed or was skipped as a whole (a skip
      // after a sub said nothing: B3-20-mem without the vendor models, HN9)
      if (!t.subs || !ok || skip) { emit({ id: c.id, ok: ok || skip, skip, ms: Date.now() - t0, msg }); if (skip) counts.skipped++; else if (ok) counts.pass++; else counts.bad++; }
    }
  } finally {
    clearTimeout(watchdog);
    await browser.disconnect().catch(() => {});
  }
  console.error(`ui-suite: ${counts.pass} passed, ${counts.bad} failed, ${counts.skipped} skipped (${sel.length} checks) in ${((Date.now() - t00) / 1000).toFixed(1)} s`);
  return counts.bad ? 1 : 0;
}
