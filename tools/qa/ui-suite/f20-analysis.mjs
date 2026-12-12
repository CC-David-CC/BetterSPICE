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
  { const r = await sim(t, { analysis: 'op' }); const v = r.nodeVoltages?.['V(OUT)']; // the op summary's node voltages (crates/bs-cli/tests/fixtures/sim-summary-shape.json)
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
// beta F20: the run's texts are checked while it goes (screenshots early, at about 25 % and, with BS_F20_HALF=1, at 50 %):
// the progress line says "Simulating in ngspice" (it said "Step 6 of 6: Wrapping up" from the first poll at 15 %), the
// time is projected from the recent progress and says "at least" while the run slows (the notice said "about 31 s" for
// a run of 640 to 870 s and never moved), and the points are projected from the recent progress (the warning said
// "heading for about 432,768 points" at 18 % for a run that made 4.95 million).
const FLYBACK = 'vendor-chip-regulators/offline-flyback-uc3843-230vac-12v.bsc';
/** The run's texts now: the progress line, the time notice, the memory warning, the percentage and the projections. */
const runTexts = t => t.ev(() => {
  const A = window.__bs.A, q = s => document.querySelector(s)?.innerText ?? '';
  return { line: q('[data-testid="run-status"]'), notice: q('[data-testid="run-notice"]'), mem: q('[data-testid="run-memory"]'), pct: A.runStatus.value?.percent ?? null,
    el: (A.runStatus.value?.elapsedMs ?? 0) / 1000, proj: A.runStatus.value?.proj ?? null, seconds: A.runNotice.value?.seconds ?? null, projected: A.runMemory.value?.projected ?? null };
});
/** Honest texts at one point of the flyback run: Simulating (not Wrapping up), a time that is never under the time already
 *  spent and says "at least" unless it is near the real run (640 s alone, 870 s beside other work), points heading for
 *  millions or said as "at least". */
const honest = (t, name, x) => {
  t.sub(`B3-20-mem/${name}-stage`, /Step 5 of 6: Simulating in ngspice/.test(x.line) && !/Wrapping up/.test(x.line), x.line.slice(0, 160));
  const lb = /at least/.test(x.notice) || /at least .* left/.test(x.line);
  const sec = x.seconds ?? x.proj?.total ?? null;
  const ok = sec == null || (sec >= x.el && (lb || sec > 400));
  t.sub(`B3-20-mem/${name}-time`, ok && !/[;!\u2014]/.test(x.notice + x.line), `${x.el.toFixed(0)} s at ${x.pct} %: ${x.notice.split('\n')[0]} | ${x.line}`);
  if (x.mem) t.sub(`B3-20-mem/${name}-points`, x.projected > 2e6 || /at least/.test(x.mem.split('\n')[0]), `${x.projected} points: ${x.mem.split('\n')[0]}`);
};

/** The run's error once it has ended with one (null while it runs, and for the memory stop the check waits for). */
const runError = t => t.ev(() => {
  const A = window.__bs.A;
  if (!A.analysisError.value || A.analysisBusy.value || (A.analysisErrorDiags.value ?? []).some(d => d.code === 'E_MEMORY')) return null;
  return String(A.analysisError.value);
});
/** A flyback run that ended with an error: a skip that says so when the vendor models are not installed (HN9: the run
 *  stopped at once and the check died 241 s later with puppeteer's "Waiting failed", naming neither), else a failure. */
const endedWith = (t, err) => {
  if (/Model library, which is not installed|BSPICE_MODELS/.test(err)) t.skip(`the vendor models are not installed (set BSPICE_MODELS to the Model library): ${err.slice(0, 200)}`);
  t.fail(`the flyback run ended with an error: ${err.slice(0, 300)}`);
};
/** Poll the page from node (a page-side wait past puppeteer's 180 s protocol timeout died with "Waiting failed"); ends early
 *  when the run ends with an error. */
const waitRun = async (t, fn, timeout) => {
  const v = await t.until(async () => (await t.ev(fn)) || ((await runError(t)) ? 'error' : null), timeout, 250);
  if (v === 'error') endedWith(t, await runError(t));
  return v;
};

check({ id: 'B3-20-mem', tier: 'prerelease', prio: 'P1', family: 'b3-20', timeout: process.env.BS_F20_HALF === '1' ? 1500000 : 600000, bug: 'F19' }, async t => {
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
  // early in the run (8 s): the line, the time and the points as they are then
  const early = await waitRun(t, () => (window.__bs.A.runStatus.value?.elapsedMs ?? 0) > 8000 && window.__bs.A.runStatus.value?.percent > 0, 60000);
  if (early) {
    const x = await runTexts(t);
    await t.shot('f20-run-early');
    honest(t, 'early', x);
  }
  const w = await waitRun(t, () => (document.querySelector('[data-testid="run-memory"]') || document.querySelector('[data-testid="run-memory-stop"]'))?.innerText, 200000);
  t.ok(w, 'a memory warning or stop while the flyback runs', await t.ev(() => JSON.stringify({ busy: window.__bs.A.analysisBusy.value, err: window.__bs.A.analysisError.value?.slice(0, 200) })));
  const mem = await t.ev(() => window.__bs.A.runMemory.value);
  await t.shot('f19-run-memory-warning');
  if (mem) {
    t.sub('B3-20-mem/warning', /This run is heading for (about|at least) [\d.,]+( million)? points of \d+ signals, (at least )?\d+ times the 90,000 steps/.test(w) && /[MG]B of results/.test(w) && !/[;!\u2014]/.test(w), w.slice(0, 400));
    t.sub('B3-20-mem/projection', mem.projected > 4 * mem.setupSteps && mem.setupSteps === 90000, `projected ${mem.projected} points against ${mem.setupSteps}`);
  }
  const low = mem?.limit != null && mem.limit < 7e9;
  if (low || !mem) {
    // 3. a limit under the run's need: it stops with E_MEMORY, every way out named, Keep less one click away
    const stop = await t.until(() => t.ev(() => document.querySelector('[data-testid="run-memory-stop"]')?.innerText), 200000, 250);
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
    // no low limit: the run goes on. Its texts at about 25 % (and at 50 % with BS_F20_HALF=1, about 7 more minutes)
    await t.ev(() => document.querySelector('[data-testid="run-memory-keep-going"]')?.click());
    for (const [pct, name] of [[25, 'run-25'], ...(process.env.BS_F20_HALF === '1' ? [[50, 'run-50']] : [])]) {
      // polled from node every 2 s (a page-side wait of several minutes ended in puppeteer's "Waiting failed")
      let at = false;
      for (const end = Date.now() + (pct === 25 ? 300000 : 900000); Date.now() < end; await sleep(2000)) {
        const s = await t.ev(() => ({ pct: window.__bs.A.runStatus.value?.percent ?? null, busy: window.__bs.A.analysisBusy.value }));
        if (s.pct >= pct) { at = true; break; }
        if (!s.busy) break;
      }
      if (!at) { t.sub(`B3-20-mem/${name}-stage`, false, `the run did not reach ${pct} %`); break; }
      const x = await runTexts(t);
      await t.shot(`f20-${name}`);
      honest(t, name.replace('run-', 'at'), x);
    }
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
  t.sub('B3-20-mem/pre-run-measured', !!again && n?.ratio > 4 && !n.lowerBound && /(as the last ngspice run of this circuit made|from the last ngspice run, which stopped early)/.test(again) && !!(await t.ev(() => document.querySelector('[data-testid="pre-run-thin"]'))), (again ?? 'no notice').slice(0, 300));
  await t.ev(() => window.__bs.A.cancelPreRun());
});

// Hunt HN11: an ngspice Keep less keeps the probed signals only, and with no probe it keeps every signal (bs_models
// save_for_run). The pre-run notice of a big vendor-model run with no probe offered Keep less anyway ("The 0 probed signals
// at every step (7 MB), the other signals left out"); it now says to add a probe, as the memory warning and the stop do.
check({ id: 'B3-20-noprobe', tier: 'prerelease', prio: 'P2', family: 'b3-20', timeout: 120000, bug: 'HN11' }, async t => {
  await t.ev(f => window.__bs.openExamplePath(f), FLYBACK);
  t.ok(await t.waitFor(() => window.__bsState.C.root?.value?.parts?.length > 40, [], 15000), 'the flyback example opened');
  await t.ev(async () => { const d = JSON.parse(JSON.stringify(window.__bsState.C.doc.peek())); d.probes = []; await window.__bs.openDocJson(d, 'flyback-noprobe'); });
  await sleep(800);
  await t.ev(() => window.__bs.A.setParam('tran', 'stop', '180m'));
  await t.ev(() => { window.__runP = window.__bs.runAnalysis('tran').catch(e => String(e?.message ?? e)); });
  const pre = await t.waitFor(() => window.__bs.A.preRun.value && document.querySelector('[data-testid="pre-run"]')?.innerText, [], 20000);
  const n = await t.ev(() => window.__bs.A.preRun.value && { probes: window.__bs.A.preRun.value.probes, ngspice: window.__bs.A.preRun.value.ngspice });
  const thin = await t.ev(() => document.querySelector('[data-testid="pre-run-thin"]')?.title ?? null);
  await t.shot('hn11-pre-run-no-probe');
  t.sub('B3-20-noprobe/no-keep-less', !!pre && n?.ngspice && n.probes === 0 && thin === null, `${JSON.stringify(n)} thin: ${thin} | ${(pre ?? 'no notice').slice(0, 200)}`);
  await t.ev(() => window.__bs.A.cancelPreRun());
});
