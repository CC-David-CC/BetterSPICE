// Hunt HA: random edit sequences (ops, rotate / mirror / duplicate / paste / delete of the selection) then Undo all
// must give back the starting document exactly and Redo all the final one; undo / redo at every step changes nothing else.
//   node tools/qa/ha-undo-fuzz.mjs --url http://localhost:5391/ [--seeds 12]
import { start, sleep } from './bi-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const B = await start({ query: '' });
const { ev } = B;
const seeds = Number(process.argv.includes('--seeds') ? process.argv[process.argv.indexOf('--seeds') + 1] : 12);
for (let seed = 1; seed <= seeds; seed++) {
  const res = await ev(seed => {
    const { C } = window.__bsState;
    let s = seed * 2654435761 >>> 0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    C.openDoc({ bsc: 1, name: 'fz', sim: {}, parts: [], wires: [], labels: [], probes: [] });
    const types = ['res', 'cap', 'ind', 'diode', 'vdc', 'gnd', 'nmos', 'npn', 'opamp', 'led', 'vsin', 'idc'];
    const J = () => JSON.stringify(C.root.peek());
    const start0 = J();
    let n = 0; const log = [];
    const sel = () => { const d = C.doc.peek(); const ids = [...d.parts.map(p => p.id), ...d.wires.map(C.wireId), ...d.labels.map(C.labelId)]; const k = ri(1, Math.min(3, ids.length)); const out = []; for (let i = 0; i < k && ids.length; i++) out.push(ids[ri(0, ids.length - 1)]); C.select(out); return out; };
    for (let step = 0; step < 40; step++) {
      const d = C.doc.peek(); const a = ri(0, 11); const hist = [];
      try {
        if (a <= 2 || !d.parts.length) { log.push('add'); C.applyOps({ op: 'add', part: { type: types[ri(0, types.length - 1)], at: [ri(0, 30), ri(0, 20)], rot: ri(0, 3), mirror: rnd() < .3 } }); }
        else if (a === 3) { log.push('wire'); C.applyOps({ op: 'wire', a: [ri(0, 30), ri(0, 20)], b: [ri(0, 30), ri(0, 20)], via: rnd() < .5 ? 'hv' : 'vh' }); }
        else if (a === 4) { log.push('label'); C.applyOps({ op: 'label', name: 'N' + ri(1, 4), at: [ri(0, 30), ri(0, 20)] }); }
        else if (a === 5) { log.push('power'); C.applyOps({ op: 'power', net: ['VCC', '5V', 'VIN'][ri(0, 2)], at: [ri(0, 30), ri(0, 20)], ...(rnd() < .4 ? { v: ri(1, 12) } : {}) }); }
        else if (a === 6) { log.push('rot'); sel(); C.rotateSelection('user', rnd() < .5 ? 1 : -1); }
        else if (a === 7) { log.push('mirror'); sel(); C.mirrorSelection(); }
        else if (a === 8) { log.push('dup'); sel(); C.duplicateSelection('user', rnd() < .5 ? [ri(0, 40), ri(0, 30)] : undefined); }
        else if (a === 9) { log.push('copypaste'); sel(); C.copySelection(); C.paste([ri(0, 40), ri(0, 30)]); }
        else if (a === 10) { log.push('del'); sel(); C.deleteSelection(); }
        else { log.push('move'); sel(); C.nudgeSelection(ri(-3, 3), ri(-3, 3)); }
      } catch (e) { return { err: log.join() + ' ' + e.message }; }
      // every step: undo then redo is the identity
      const j = J();
      if (C.canUndo.peek()) { C.undo(); C.redo(); if (J() !== j) return { err: 'undo+redo differs after ' + log[log.length - 1] + ' step ' + step }; }
    }
    const end = J();
    let undone = 0; while (C.canUndo.peek() && undone < 500) { C.undo(); undone++; }
    const back = J();
    let redone = 0; while (C.canRedo.peek() && redone < 500) { C.redo(); redone++; }
    return { ok: back === start0 && J() === end, undone, redone, backOk: back === start0, endOk: J() === end, log: log.slice(-5).join() };
  }, seed);
  check(!res.err && res.ok, `seed ${seed}: undo all returns the start, redo all the end`, JSON.stringify(res));
}
await B.browser?.close?.();
console.log(fails ? `${fails} FAIL` : 'ALL PASS'); process.exit(fails ? 1 : 0);
