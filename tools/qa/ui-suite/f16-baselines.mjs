// B3-16: screenshot baselines. The 22 scenes of the layout audit are photographed in the real webview and compared with the stored
// picture (tests/fixtures/ui-baseline/<size>-<theme>-<scene>.png). A pixel differs when a colour channel differs by more than 12 of 255;
// a scene fails when more than 0.3 percent of the unmasked pixels differ. Masks cover what changes by itself: the status bar (frame
// rate, step cost), the toasts and the update pill. The comparison runs in the page, on two canvases, so it needs no image library.
//   quick: 1600x1000 dark.  prerelease: 1024x800 dark, and 1600x1000 and 1024x800 light.
// A missing baseline is a skip, never a pass (run once with BS_UPDATE_BASELINES=1 to take them; look at the pictures before committing).
// A real change of the look needs new baselines: take them the same way and say so in the commit.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { check, DIVIDER, sleep, root } from './core.mjs';
import { SCENES, scene, unscene } from './f15-layout.mjs';

const DIR = path.join(root, 'tests', 'fixtures', 'ui-baseline');
const UPDATE = process.env.BS_UPDATE_BASELINES === '1';
const PIX = 12, FRAC = 0.003;
// regions that change by themselves, in CSS pixels from the bottom or top edge of the window
// and the library list under its chips (x 0 to 280, from y 199 down): which groups are open depends on how far the catalog has loaded
const MASKS = [{ from: 'bottom', h: 30 }, { rect: [0, 199, 280, 975] }];

const DIFF = async (now, base, masks) => {
  const load = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('image did not load')); i.src = src; });
  const [a, b] = await Promise.all([load(now), load(base)]);
  if (a.width !== b.width || a.height !== b.height) return { size: `${a.width}x${a.height} against the baseline ${b.width}x${b.height}` };
  const g = i => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height); };
  const A = g(a), B = g(b), W = a.width, H = a.height;
  const dpr = window.devicePixelRatio || 1;
  let n = 0, bad = 0, minx = W, miny = H, maxx = 0, maxy = 0;
  for (let y = 0; y < H; y++) {
    if (masks.some(m => m.h && (m.from === 'bottom' ? y >= H - m.h * dpr : y < m.h * dpr))) continue;
    for (let x = 0; x < W; x++) {
      if (masks.some(m => m.rect && x >= m.rect[0] * dpr && x < m.rect[2] * dpr && y >= m.rect[1] * dpr && y < m.rect[3] * dpr)) continue;
      n++; const i = (y * W + x) * 4;
      if (Math.abs(A.data[i] - B.data[i]) > 12 || Math.abs(A.data[i + 1] - B.data[i + 1]) > 12 || Math.abs(A.data[i + 2] - B.data[i + 2]) > 12) { bad++; if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
    }
  }
  return { n, bad, frac: bad / n, box: bad ? [minx, miny, maxx, maxy] : null };
};

async function run(t, sizes, themes) {
  mkdirSync(DIR, { recursive: true });
  await t.reload(); // the baselines were taken from a fresh start: earlier checks leave panes, library groups and sizes changed
  for (const [w, h] of sizes) {
    await t.page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    for (const theme of themes) {
      for (const sc of SCENES.filter(x => x[0] !== 'light')) { // the 'light' scene of the layout audit is the theme switch itself
        const id = `${w}x${h}-${theme}-${sc[0]}`, tag = `B3-16/${id}`, file = path.join(DIR, id + '.png');
        try {
          await scene(t, sc);
          await t.run('sim.reset'); // the run before the pause left a few steps on the scope and a time on the clock
          const cur = await t.ev(() => window.__bs.uiState().theme);
          if (cur !== theme) { await t.run('view.theme.' + theme); await sleep(200); }
          await sleep(500); // the first frames after a scene change still move (the view settles, the dots stop)
          await t.ev(() => { for (const e of document.querySelectorAll('aside.lib *, [role="dialog"] *')) if (e.children.length === 0 && (/^Stored in /.test(e.textContent) || /appdata/i.test(e.textContent))) e.textContent = 'the scratch folder of this run'; /* its length changes the line breaks */ document.activeElement?.blur?.(); document.querySelectorAll('#toast').forEach(e => e.remove?.()); });
          const png = await t.page.screenshot({ type: 'png' });
          if (UPDATE) { writeFileSync(file, png); t.sub(tag, true, 'baseline written'); }
          else if (!existsSync(file)) t.sub(tag, true, 'no baseline (BS_UPDATE_BASELINES=1 takes it): skipped', { skip: true });
          else {
            const r = await t.ev(DIFF, 'data:image/png;base64,' + png.toString('base64'), 'data:image/png;base64,' + readFileSync(file).toString('base64'), MASKS);
            if (r.size) t.sub(tag, false, 'size ' + r.size);
            else { if (r.frac > FRAC) writeFileSync(path.join(t.shots, 'diff-' + id + '.png'), png); t.sub(tag, r.frac <= FRAC, r.frac > FRAC ? `${(r.frac * 100).toFixed(2)} percent of the pixels differ (limit ${FRAC * 100}), in the box ${r.box?.join(',')}` : `${(r.frac * 100).toFixed(3)} percent differ`); }
          }
          await unscene(t, sc); // the predictor scene turns it off again
          if (cur !== theme || (await t.ev(() => window.__bs.uiState().theme)) !== 'dark') { await t.ev(() => { if (window.__bs.uiState().theme !== 'dark') window.__bs.run('view.theme.dark'); }); }
        } catch (e) { t.sub(tag, false, 'scene failed: ' + String(e.message).slice(0, 150)); }
      }
    }
  }
  await t.page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
}

check({ id: 'B3-16', tier: 'quick', prio: 'P1', family: 'b3-16', timeout: 300000 }, async t => { mkdirSync(t.shots, { recursive: true }); await run(t, [[1600, 1000]], ['dark']); });
check({ id: 'B3-16x', tier: 'prerelease', prio: 'P1', family: 'b3-16', timeout: 600000 }, async t => { mkdirSync(t.shots, { recursive: true }); await run(t, [[1024, 800]], ['dark']); await run(t, [[1600, 1000], [1024, 800]], ['light']); });
