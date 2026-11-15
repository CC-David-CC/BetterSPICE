// Beta hunt HM2: the JS fallback engine's Rhai subset (rhai.ts) against Rhai 1.26.1 as ctrl.rs runs it (strict variables).
// Backtick strings fill in ${...} (tokenizer.rs parse_string_literal, parser.rs InterpolatedString, eval/expr.rs), "..."
// strings have Rhai's escapes, line continuation and doubled quotes, raw #"..."# strings, nested block comments, the ";"
// rule between statements, and an undefined variable or an assignment to a constant is an error when the code loads.
// Checked in closed form and against the ctrl block of the WASM engine (real Rhai) through its Console lines and errors
// (BSPICE_LIVE_PKG, else ui/src/engine/wasm/pkg; those tests skip without one).
// Run: node --test ui/tests/js-fallback-hm2.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
const here = path.dirname(fileURLToPath(import.meta.url));
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { JsEngine } = await vite.ssrLoadModule('/src/engine/js/JsEngine.ts');
const { Script } = await vite.ssrLoadModule('/src/engine/js/rhai.ts');

const pkg = process.env.BSPICE_LIVE_PKG || path.join(here, '..', 'src', 'engine', 'wasm', 'pkg');
let wasm = null;
if (fs.existsSync(path.join(pkg, 'bs_wasm.js'))) {
  wasm = await import(pathToFileURL(path.join(pkg, 'bs_wasm.js')).href);
  wasm.initSync({ module: fs.readFileSync(path.join(pkg, 'bs_wasm_bg.wasm')) });
}
const noWasm = wasm ? false : 'no WASM package (BSPICE_LIVE_PKG or ui/src/engine/wasm/pkg)';

/** a ctrl block running `body` (once, at the first sample, unless it has its own fn step) for 3 x 10 us in both engines */
function rhaiBoth(body) {
  const code = body.includes('fn step') ? body : `fn step(s, t, ain) { if s.done == () { s.done = true; ${body} } }`;
  const doc = { bsc: 1, name: 'rhai', sim: { dt: 1e-6 }, wires: [[8, 0, 8, 4]], labels: [], probes: [],
    parts: [{ id: 'U1', type: 'ctrl', pins: [[0, 0], [2, 0], [4, 0], [6, 0], [8, 0]], p: { code, inputs: 2, outputs: 2, fs: 1e5 } }, { id: 'G0', type: 'gnd', pins: [[8, 4]] }] };
  const W = { logs: [], errs: [] }, J = { logs: [], errs: [] };
  if (wasm) {
    let e = null;
    try { e = new wasm.Engine(JSON.stringify(doc)); } catch (x) { W.errs.push(`load: ${String(x?.message ?? x).split(' Fix the code')[0]}`); }
    if (e) {
      e.setDt(1e-6);
      for (let n = 0; n < 3; n++) { const r = e.advance(1e-5, 1e9); for (const d of r.diags ?? []) W.errs.push(d.message); for (const l of e.takeLogs()) W.logs.push(String(l.text)); if (r.stopped) break; }
      e.free();
    }
  }
  const j = new JsEngine();
  for (const d of j.load(structuredClone(doc))) if (d.severity !== 'warning') J.errs.push(`load: ${d.message}`);
  j.setDt(1e-6);
  for (let n = 0; n < 3 && !J.errs.length; n++) { const a = j.advance(1e-5, 1e9); for (const d of a.diags) J.errs.push(d.message); for (const l of j.takeLogs()) J.logs.push(l.text); if (a.halted) break; }
  return { W, J };
}

test('Rhai strings in closed form: ${...} in backtick strings, verbatim backtick text, escapes of "..." strings, raw strings', () => {
  const v = (src) => new Script(`fn f() { ${src} }`, { builtins: {}, budget: 1e5 }).call('f', []);
  assert.equal(v('let x = 5; `x=${x}`'), 'x=5');
  assert.equal(v('let x = 5; `a ${x + 1} b ${"s"} c ${[1, 2.0]} d ${()} e`'), 'a 6 b s c [1, 2.0] d  e');
  assert.equal(v('`nested ${`in ${1 + 1}`} out`'), 'nested in 2 out');
  assert.equal(v('`${let y = 3; y * 2}`'), '6');
  assert.equal(v('`${2.0}|${#{a: 1}.a}`'), '2.0|1');
  assert.equal(v('`\n  next line`'), '  next line');
  assert.equal(v('`back\\slash \\n`'), 'back\\slash \\n');
  assert.equal(v('`a``b`'), 'a`b');
  assert.equal(v('`\\${x}`'), '${x}');
  assert.equal(v('"a\\x41\\u0042\\U00000043\\t\\"\\\\"'), 'aABC\t"\\');
  assert.equal(v('"dq "" doubled"'), 'dq " doubled');
  assert.equal(v('"cont \\\n   inued"'), 'cont inued');
  assert.equal(v('#"raw \\n "#'), 'raw \\n ');
  assert.throws(() => v('"bad \\q"'), /Invalid escape sequence: '\\q'/);
  assert.throws(() => v('"bad \\0"'), /Invalid escape sequence: '\\0'/);
  assert.throws(() => v('`open ${1}'), /Open string is not terminated/);
});

test('Rhai strict variables and statements in closed form: undefined variables and constant assignments refused at load, ";" between statements, nested comments', () => {
  const load = (src) => new Script(src, { builtins: {}, budget: 1e5 });
  const err = (src, re) => assert.throws(() => load(src), re, src);
  err('fn step(s, t, ain) { if t > 1.0 { print(qq); } }', /Undefined variable: qq/);
  err('let g = 1; fn step(s, t, ain) { g }', /Undefined variable: g/);
  err('fn step(s, t, ain) { let a = a + 1; }', /Undefined variable: a/);
  err('fn step(s, t, ain) { { let inner = 1; } inner }', /Undefined variable: inner/);
  err('fn step(s, t, ain) { for i in 0..2 { } i }', /Undefined variable: i/);
  err('fn step(s, t, ain) { y = 3; }', /Undefined variable: y/);
  err('fn step(s, t, ain) { `${zz}` }', /Undefined variable: zz/);
  err('fn step(s, t, ain) { const K = 5; K = 6; }', /Cannot assign to constant K/);
  err('fn step(s, t, ain) { let a = 1 let b = 2; }', /Expecting ';' to terminate this statement/);
  err('fn step(s, t, ain) { print(1', /Expecting|Script is incomplete|expected/);
  err('fn step(s, t, ain) { print(.5); }', /Unexpected '\.'/);
  err('fn step(s, t, ain) { print(-0x10); }', /Invalid number: 'x10'/);
  const e = (() => { try { load('fn step(s, t, ain) { if t > 1.0 { print(qq); } }'); } catch (x) { return x; } })();
  assert.deepEqual([e.line, e.col], [1, 41]);
  // these load
  load('fn step(s, t, ain) { const K = 5; { let K = 1; K = 2; } if true { 1 } else { 2 } for i in 0..1 { i } while false { } { 3 } }');
  load('/* outer /* nested */ still comment */ fn step(s, t, ain) { }');
  load('fn helper() { 1 } fn step(s, t, ain) { let x = 1; x += 1 }');
});

test('Rhai strings, strict variables and statements against the WASM ctrl block (real Rhai 1.26.1): the same Console lines and error texts with their positions', { skip: noWasm }, () => {
  const cases = [
    'let x = 5; print(`x=${x}`);', 'let x = 5; print(`a ${x + 1} b ${"s"} c ${[1, 2.0]} d ${()} e`);', 'print(`multi\nline`);',
    'print(`\nstarts on next line`);', 'print(`back\\slash \\n no escape`);', 'print(`dbl `` tick`);', 'print(`esc \\${x} lit`);',
    'print(`nested ${`in ${1 + 1}`} out`);', 'print(`${}`);', 'print(`${let y = 3; y * 2}`);', 'print(`${2.0}`);',
    'print("a\\x41\\u0042\\U00000043");', 'print("bad \\q escape");', 'print("bad \\0 escape");', 'print("dq "" doubled");',
    'print("cont \\\n   inued");', 'print(`${zz}`);', 'print(`unterminated ${1}', 'print(`$ {1} $x \\$ ok`);',
    'let v = 1.5; print(`v=${v} ` + `${v * 2}`);', 'print(`${1/0}`);', 'print("ab\\x4g");', 'print("\\uD800");',
    'fn step(s, t, ain) { let q = 1; print(`\\${q}`); let r = zz; }', 'fn step(s, t, ain) { print(#"raw \\n "# + "x"); }',
    'fn step(s, t, ain) { if s.n == () { s.n = 0; } s.n += 1; if s.n < 3 { print(`${s.n}: ${[1, "a"]} ${#{a: 1.5}} t=${t}`); } }',
    // strict variables
    'let a = 1; if false { print(undefinedthing); }', 'fn step(s, t, ain) { if t > 1.0 { print(qq); } }', 'fn helper(x) { x + glob } fn step(s, t, ain) { }',
    'let g = 1;\nfn step(s, t, ain) { print(g); }', 'fn step(s, t, ain) { let a = a + 1; }', 'fn step(s, t, ain) { { let inner = 1; } print(inner); }',
    'fn step(s, t, ain) { for i in 0..2 { } print(i); }', 'fn step(s, t, ain) { y = 3; }', 'fn step(s, t, ain) { let f = helper; } fn helper() { 1 }',
    'const K = 5; K = 6; fn step(s, t, ain) { }', 'fn step(s, t, ain) { const K = 5; K = 6; print(K); }', 'fn step(s, t, ain) { const K = 5; { let K = 1; K = 2; } }',
    'fn step(s, t, ain) { const K = 5; K += 1; }',
    // statements, comments, numbers, properties
    'let a = 1 let b = 2; print(a + b);', 'let a = 1; print(a) print(2);', 'fn step(s, t, ain) { if true { print(1) } else { print(2) } print(3) }',
    'fn step(s, t, ain) { let x = 1; x += 1 }', 'fn step(s, t, ain) { for i in 0..1 { print(i) }; while false { }; loop { break } }',
    'fn step(s, t, ain) { { print(1) } print(2) }', 'fn step(s, t, ain) { return }', 'fn step(s, t, ain) { let a = 1;; ; print(a) }',
    'let k = 1;\nfn step(s, t, ain) { }\nlet z = 2', 'fn init(s) { s.a = 1 } fn step(s, t, ain) { }', '/* outer /* nested */ still comment */ print("nc");',
    'print(1_000.5); print(1e+3); print(.5);', 'print(-0x10);', 'print(-0b101);', 'print(); debug("d"); debug(1);',
    'fn step(s, t, ain) { let x = 1; x.y = 2; }', 'fn step(s, t, ain) { print(s.nope.x); }', 'fn step(s, t, ain) { let a = 1; a.nofn(); }',
    'fn step(s, t, ain) { let a = 5; print(a.foo); }', 'fn step(s, t, ain) { let a = [1]; print(a.is_empty); print("".is_empty); print(a.foo); }',
    'fn step(s, t, ain) { print(1 +); }', 'fn step(s, t, ain) { if s.k == () { s.k = 0 } s.k += 1; print(s.k) }',
  ];
  let lines = 0;
  for (const c of cases) {
    const { W, J } = rhaiBoth(c);
    assert.deepEqual(J, W, c);
    lines += W.logs.length + W.errs.length;
  }
  assert.ok(lines > 80, `lines compared: ${lines}`);
});
