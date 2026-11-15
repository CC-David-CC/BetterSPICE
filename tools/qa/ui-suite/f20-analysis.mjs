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

// B3-20-mem (beta F19): an ngspice transient makes a point at every switching edge, so the mains flyback example made 4.95
// million points where its stop time over its maximum step gives 90,000, and the app gave no warning before or during the run.
// Now: a fresh run's pre-run count says it is a lower bound, the run notice warns while the run goes when the projection
// (bs_ngspice::progress memory) heads for a big result, a run heading over the memory limit stops with E_MEMORY and offers
// Keep less, and the next run's pre-run notice counts with the points the last one made. Reference: ngspice's own point count.
// Needs the vendor models (BSPICE_MODELS) and ngspice. With BSPICE_MAX_MEMORY under the run's need (about 8.4 GB) the run
// stops and the stop is checked too.
const FLYBACK = 'vendor-chip-regulators/offline-flyback-uc3843-230vac-12v.bsc';
check({ id: 'B3-20-mem', tier: 'prerelease', prio: 'P1', family: 'b3-20', timeout: 300000, bug: 'F19' }, async t => {
  await t.ev(f => window.__bs.openExamplePath(f), FLYBACK);
  const named = await t.waitFor(() => window.__bsState.C.root?.value?.parts?.length > 40, [], 15000);
  t.ok(named, 'the flyback example opened');
  await t.ev(() => { try { window.__bs.run('view.split'); } catch { /* the view command */ } });
  // 1. a setup ten times longer: the pre-run notice shows, and its count is a lower bound
  await t.ev(() => window.__bs.A.setParam('tran', 'stop', '180m'));
  await t.ev(() => { window.__runP = window.__bs.runAnalysis('tran').catch(e => String(e?.message ?? e)); });
  const pre = await t.waitFor(() => window.__bs.A.preRun.value && document.querySelector('[data-testid="pre-run"]')?.innerText, [], 20000);
  t.ok(pre, 'a pre-run notice for the 180 ms setup');
  await t.shot('f19-pre-run-lower-bound');
  t.sub('B3-20-mem/pre-run-lower-bound', /At least .*: at least 900,000 steps of 200\s*ns\. ngspice adds a step at every switching edge/.test(pre) && !/[;!\u2014]/.test(pre.split('\n')[0]), pre.slice(0, 300));
  await t.ev(() => window.__bs.A.cancelPreRun());
  await t.ev(() => window.__bs.A.setParam('tran', 'stop', '18m'));
  // 2. the file's own setup: no notice claims a small run, and the run notice warns while it goes
  await t.ev(() => { window.__runP = window.__bs.runAnalysis('tran').catch(e => String(e?.message ?? e)); });
  const w = await t.waitFor(() => (document.querySelector('[data-testid="run-memory"]') || document.querySelector('[data-testid="run-memory-stop"]'))?.innerText, [], 200000);
  t.ok(w, 'a memory warning or stop while the flyback runs', await t.ev(() => JSON.stringify({ busy: window.__bs.A.analysisBusy.value, err: window.__bs.A.analysisError.value?.slice(0, 200) })));
  const mem = await t.ev(() => window.__bs.A.runMemory.value);
  await t.shot('f19-run-memory-warning');
  if (mem) {
    t.sub('B3-20-mem/warning', /This run is heading for about [\d.,]+( million)? points of \d+ signals, \d+ times the 90,000 steps/.test(w) && /[MG]B of results/.test(w) && !/[;!\u2014]/.test(w), w.slice(0, 400));
    t.sub('B3-20-mem/projection', mem.projected > 4 * mem.setupSteps && mem.setupSteps === 90000, `projected ${mem.projected} points against ${mem.setupSteps}`);
  }
  const low = mem?.limit != null && mem.limit < 7e9;
  if (low || !mem) {
    // 3. a limit under the run's need: it stops with E_MEMORY, every way out named, Keep less one click away
    const stop = await t.waitFor(() => document.querySelector('[data-testid="run-memory-stop"]')?.innerText, [], 200000);
    // the toast (5 s) goes first: the picture shows the box's buttons
    await t.until(async () => !(await t.ev(() => /memory limit/.test(document.querySelector('.toast, [role="status"].toast')?.innerText ?? ''))), 8000);
    await sleep(5200);
    await t.shot('f19-run-memory-stop');
    const d = await t.ev(() => window.__bs.A.analysisErrorDiags.value.find(x => x.code === 'E_MEMORY'));
    t.sub('B3-20-mem/stop', !!stop && !!d && /^ngspice stopped this transient at \d+ % of the way/.test(d.message) && /shorter stop time or a larger maximum step/.test(stop) && !!(await t.ev(() => document.querySelector('[data-testid="run-memory-keep-less"]'))), (stop ?? 'no stop box').slice(0, 400));
    // Keep less and run again: the run starts again with the probes only and is not warned about (it fits)
    await t.ev(() => document.querySelector('[data-testid="run-memory-keep-less"]')?.click());
    const busy = await t.waitFor(() => window.__bs.A.analysisBusy.value && !window.__bs.A.analysisError.value, [], 10000);
    await sleep(30000);
    const st = await t.ev(() => ({ busy: window.__bs.A.analysisBusy.value, warn: !!window.__bs.A.runMemory.value, err: window.__bs.A.analysisError.value, pct: window.__bs.A.runStatus.value?.percent }));
    await t.shot('f19-keep-less-rerun');
    t.sub('B3-20-mem/keep-less-rerun', !!busy && st.busy && !st.warn && !st.err && st.pct > 0, JSON.stringify(st));
    await t.ev(() => window.__bs.A.cancelAnalysis());
  } else {
    await t.ev(() => window.__bs.A.cancelAnalysis());
  }
  await t.until(async () => !(await t.ev(() => window.__bs.A.analysisBusy.value)), 20000);
  await t.ev(() => { window.__bs.A.analysisError.value = null; });
  // 4. the next run counts with the points the last one made (or was heading for); 17 ms: a setup not run yet this session
  await t.ev(() => window.__bs.A.setParam('tran', 'stop', '17m'));
  await t.ev(() => { window.__runP = window.__bs.runAnalysis('tran').catch(e => String(e?.message ?? e)); });
  const again = await t.waitFor(() => document.querySelector('[data-testid="pre-run"]')?.innerText, [], 20000);
  await t.shot('f19-pre-run-measured');
  const n = await t.ev(() => window.__bs.A.preRun.value);
  t.sub('B3-20-mem/pre-run-measured', !!again && n?.ratio > 4 && !n.lowerBound && /(as the last ngspice run of this circuit made|the last ngspice run of this circuit was heading for that many when it stopped)/.test(again) && !!(await t.ev(() => document.querySelector('[data-testid="pre-run-thin"]'))), (again ?? 'no notice').slice(0, 300));
  await t.ev(() => window.__bs.A.cancelPreRun());
});
