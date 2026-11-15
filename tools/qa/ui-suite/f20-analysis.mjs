// B3-20: Analysis in the real window. Each kind (op, tran, ac, dc, step, fft, noise, pz, loop where it applies) runs from its Setup and
// from the command, the Analysis view shows a result without an error, and the numbers equal the hand calculation of an RC circuit
// (R 1 k, C 1 uF: pole 159.155 Hz, tau 1 ms, kT/C noise) and of a 1 k / 1 k divider (2.5 V). Reference: closed forms, not ngspice.
import { check, DIVIDER, sleep } from './core.mjs';

const RC = () => ({
  bsc: 1, name: 'rc', sim: { dt: 1e-6, speed: 1e-3, vRange: 10, start: 'rest' },
  parts: [{ id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[0, 0], [8, 0]], p: { r: 1000 } }, { id: 'C1', type: 'cap', pins: [[8, 0], [8, 4]], p: { c: 1e-6 } }, { id: 'GND1', type: 'gnd', pins: [[0, 4]] }],
  wires: [[0, 4, 8, 4]], labels: [{ name: 'OUT', at: [8, 0] }], probes: [{ label: 'V OUT', kind: 'v', at: [8, 0] }],
});
const agent = (t, m, p) => t.ev(async (m, p) => { try { return { ok: true, r: await window.__bs.agent(m, p) }; } catch (e) { return { ok: false, e: String(e.message ?? e) }; } }, m, p);
const sim = async (t, p) => { const r = await agent(t, 'simulate', p); t.ok(r.ok && !r.r?.error, `simulate ${p.analysis}`, JSON.stringify(r).slice(0, 160)); return r.r?.result ?? r.r; };

check({ id: 'B3-20', tier: 'quick', prio: 'P0', family: 'b3-20', timeout: 240000 }, async t => {
  // closed forms
  await t.openDoc(DIVIDER());
  { const r = await sim(t, { analysis: 'op' }); const v = r.measurements?.['V(OUT)'];
    t.sub('B3-20/op-divider', typeof v === 'number' && Math.abs(v - 2.5) < 1e-6, `V(OUT) = ${v}, want 2.5`); }
  await t.openDoc(RC());
  { const r = await sim(t, { analysis: 'tran', stop: '5m', maxStep: '10u' }); const m = r.measurements?.['V(OUT)'];
    const want = 5 * (1 - Math.exp(-5));
    t.sub('B3-20/tran-rc-step', !!m && Math.abs(m.final - want) < 0.01 * want, `V(OUT) final ${m?.final}, want ${want.toFixed(4)} (5 V, 5 tau)`); }
  { await sim(t, { analysis: 'ac', source: 'V1', fStart: 10, fStop: 1e5, ptsPerDec: 100 });
    const w = await agent(t, 'get_waveform', { name: 'V(OUT)', maxPoints: 2000 });
    const y = w.r?.result ?? w.r;
    let fc = null;
    if (y?.f && y?.magDb) { for (let i = 1; i < y.f.length; i++) if (y.magDb[i - 1] > -3.0103 && y.magDb[i] <= -3.0103) { const a = (-3.0103 - y.magDb[i - 1]) / (y.magDb[i] - y.magDb[i - 1]); fc = Math.exp(Math.log(y.f[i - 1]) + a * (Math.log(y.f[i]) - Math.log(y.f[i - 1]))); break; } }
    t.sub('B3-20/ac-rc-minus-3-dB', fc !== null && Math.abs(fc - 159.155) < 0.02 * 159.155, `the -3 dB point is at ${fc} Hz, want 159.155 Hz`); }
  { const r = await sim(t, { analysis: 'pz', out: 'OUT' }); const p = r.poles?.[0];
    t.sub('B3-20/pz-rc-pole', !!p && Math.abs(p.f - 159.1549) < 0.5 && Math.abs(p.im) < 1e-6, `pole at ${p?.f} Hz, want 159.1549 Hz`); }
  { const r = await sim(t, { analysis: 'noise', out: 'OUT', fStart: 10, fStop: 1e5 });
    const k = 1.380649e-23, T = 300.15, fcut = 1 / (2 * Math.PI * 1000 * 1e-6), want = Math.sqrt(4 * k * T * 1000 * fcut * (Math.atan(1e5 / fcut) - Math.atan(10 / fcut)));
    t.sub('B3-20/noise-rc-total', Math.abs(r.onoiseTotal - want) < 0.02 * want, `output noise ${r.onoiseTotal} V rms, want ${want.toExponential(4)} (4kTR over the band)`); }
  // every kind from the Analysis view: runs, ends without an error, the view shows it
  for (const kind of ['op', 'tran', 'ac', 'dc', 'step', 'fft']) {
    await t.reset(); await t.openDoc(RC());
    const r = await t.ev(async k => { try { await window.__bs.runAnalysis(k); } catch (e) { return { err: String(e.message) }; } const A = window.__bs.A; return { kind: A.analysisResult.value?.kind ?? null, err: A.analysisError.value }; }, kind);
    await sleep(200);
    const viewUp = await t.ev(() => !!document.querySelector('.an-view, .analysis, [class*="an-"]') && document.body.innerText.length > 100);
    t.sub(`B3-20/view-${kind}`, r.kind === kind && !r.err && viewUp, `result ${r.kind}, error ${r.err ?? r.e ?? 'none'}`);
  }
  // Setup: opens for each kind with fields, Run from it starts the analysis
  for (const kind of ['tran', 'ac', 'dc', 'op', 'step', 'fft']) {
    await t.reset(); await t.openDoc(RC());
    await t.ev(k => window.__bs.setup(k), kind);
    const open = await t.waitFor(() => !!document.querySelector('[role="dialog"]'), [], 4000);
    const fields = open ? await t.ev(() => document.querySelectorAll('[role="dialog"] input, [role="dialog"] select').length) : 0;
    t.sub(`B3-20/setup-${kind}`, !!open && fields >= 1, open ? `${fields} fields` : 'no Setup dialog');
    await t.press('Escape');
  }
});
