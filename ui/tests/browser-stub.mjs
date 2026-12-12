// Test-only harness for the Set-2 behaviour tests of tracker item 3.7 (W77-37-set2).
//
// Why this exists: the real app modules (the editor, the live view, the library catalog) leave a live-engine retry
// timer and a MessagePort in node's event loop, so a node test that imports them through vite never lets
// `node --test` exit (probe of 2026-12-08, recorded in agents/W77-37-set2/REPORT.md). So a test builds ONE vite
// SSR bundle of the real modules, then re-runs its own file as a plain node child with BSPICE_CHECK_CHILD set: the
// child installs the browser globals the app expects, imports that bundle, runs the checks and exits explicitly.
// The parent test asserts the JSON the child printed. The product modules are the real ones, only the bundle
// boundary and the browser globals are test scaffolding.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

export const uiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const noop = () => {};
const style = () => ({ setProperty: noop, removeProperty: noop, getPropertyValue: () => '' });
const classList = () => ({ contains: () => false, add: noop, remove: noop, toggle: noop });
const storage = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), get length() { return m.size; }, key: i => [...m.keys()][i] ?? null };
};

/** The browser globals the app touches at import and while its UI code runs (no DOM library is installed). */
export function installBrowser() {
  const stub = { downloads: [], inputs: [], sockets: [], urls: [] };
  const el = tag => {
    const e = { tagName: String(tag || '').toUpperCase(), style: style(), classList: classList(), setAttribute: noop, appendChild: noop, addEventListener: noop, removeEventListener: noop, remove: noop, focus: noop, getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }), getContext: () => null };
    if (e.tagName === 'INPUT') { e.click = () => setTimeout(() => e.oncancel && e.oncancel(), 0); stub.inputs.push(e); }
    else e.click = () => stub.downloads.push(e.download);
    return e;
  };
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  globalThis.window = { addEventListener: noop, removeEventListener: noop, dispatchEvent: noop, focus: noop, open: () => null, innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1, matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop }), location: { href: 'http://localhost/', search: '', hash: '' }, getComputedStyle: () => ({ getPropertyValue: '' }) };
  globalThis.document = { baseURI: 'http://localhost/', addEventListener: noop, removeEventListener: noop, documentElement: { style: style(), classList: classList(), addEventListener: noop, removeEventListener: noop }, head: { appendChild: noop }, body: { classList: classList(), style: style(), appendChild: noop }, createElement: el, createElementNS: (_ns, tag) => el(tag), createTextNode: () => ({}), querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
  globalThis.location = { protocol: 'http:', hostname: 'localhost', host: 'localhost', origin: 'http://localhost', href: 'http://localhost/', search: '', hash: '', pathname: '/' };
  globalThis.history = { state: null, replaceState: noop };
  globalThis.getComputedStyle = () => ({ getPropertyValue: '' });
  globalThis.addEventListener = noop;
  globalThis.matchMedia = () => ({ matches: false, addEventListener: noop, addListener: noop });
  globalThis.EventSource = class { constructor() {} close() {} };
  globalThis.Event = globalThis.Event ?? class { constructor(t) { this.type = t; } };
  globalThis.fetch = async () => { throw new Error('no network in this test'); };
  globalThis.URL.createObjectURL = () => { const u = 'blob:' + stub.urls.length; stub.urls.push(u); return u; };
  globalThis.URL.revokeObjectURL = noop;
  globalThis.WebSocket = class { static OPEN = 1; constructor(url) { this.url = String(url); this.readyState = 1; this.sent = []; stub.sockets.push(this); } send(m) { this.sent.push(JSON.parse(String(m))); } close() { this.readyState = 3; } };
  globalThis.Worker = class { constructor() { this.onmessage = null; this.onerror = null; } postMessage() {} terminate() {} };
  // the live engine makes a MessageChannel on the UI thread; a real port keeps node alive, this one does not
  globalThis.MessageChannel = class { constructor() { this.port1 = { onmessage: null }; this.port2 = { postMessage: noop }; } };
  globalThis.requestAnimationFrame = f => { const t = setTimeout(f, 16); t.unref?.(); return t; };
  globalThis.cancelAnimationFrame = t => clearTimeout(t);
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  const req = () => ({ result: null, error: null, onsuccess: null, onerror: null });
  const store = { getAll: () => { const q = req(); q.result = []; queueMicrotask(() => q.onsuccess && q.onsuccess()); return q; }, put: () => { const q = req(); queueMicrotask(() => q.onsuccess && q.onsuccess()); return q; }, delete: () => { const q = req(); queueMicrotask(() => q.onsuccess && q.onsuccess()); return q; } };
  globalThis.indexedDB = { open: () => { const r = req(); r.result = { createObjectStore: noop, transaction: () => ({ objectStore: () => store, set oncomplete(f) { queueMicrotask(f); }, onerror: null }) }; queueMicrotask(() => { r.onupgradeneeded && r.onupgradeneeded(); r.onsuccess && r.onsuccess(); }); return r; } };
  globalThis.browserStub = stub;
  return stub;
}

/** One vite SSR bundle of the real ui/src modules: entries is [namespace, path under ui/src]. */
export async function buildBundle(entries) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-w77-'));
  const entry = path.join(out, 'entry.ts');
  const lib = p => path.join(uiRoot, 'src', p).replace(/\\/g, '/');
  fs.writeFileSync(entry, entries.map(([ns, p]) => `export * as ${ns} from '${lib(p)}';`).join('\n') + '\n');
  const { build } = await import('vite');
  await build({
    configFile: false, root: uiRoot, logLevel: 'silent', publicDir: false, cacheDir: path.join(out, '.vite'),
    resolve: { alias: { '@': path.join(uiRoot, 'src') } },
    ssr: { noExternal: true },
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    build: { ssr: entry, outDir: out, emptyOutDir: false, minify: false, rollupOptions: { output: { format: 'es', entryFileNames: '[name].mjs' } } },
  });
  return path.join(out, 'entry.mjs');
}

/** The parent side: build the bundle, run this test file as the child, return what the child measured. */
export async function runBrowserChecks(selfUrl, entries, { timeout = 240000 } = {}) {
  const bundle = await buildBundle(entries);
  // the child is a plain process, not a test-runner child: with node --test's NODE_TEST_CONTEXT (child-v8) its own
  // node:test reports in binary frames on stdout, and the result line ends up glued to one (never found in WSL)
  const env = { ...process.env, BSPICE_CHECK_CHILD: bundle, BSPICE_PORT: '1' };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [fileURLToPath(selfUrl)], {
    env,
    encoding: 'utf8', timeout, cwd: uiRoot,
  });
  const line = (r.stdout || '').split('\n').reverse().find(l => l.startsWith('##CHECKS##'));
  if (!line) throw new Error(`the child check did not finish (status ${r.status}, signal ${r.signal}): ${(r.stderr || '').split('\n').filter(Boolean).slice(-8).join(' | ')}`);
  return JSON.parse(line.slice('##CHECKS##'.length));
}

/** The child side: called by a test file when BSPICE_CHECK_CHILD is set. */
export async function childMain(checks) {
  const stub = installBrowser();
  const M = await import(pathToFileURL(process.env.BSPICE_CHECK_CHILD).href);
  const data = await checks(M, stub);
  // exit once the line is handed to the pipe (a pipe on Linux is written asynchronously)
  // (never resolves: the test file's own tests must not run in the child)
  await new Promise(() => process.stdout.write('##CHECKS##' + JSON.stringify(data) + '\n', () => process.exit(0)));
}
