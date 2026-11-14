// One entry for QA scripts that run against a dev server (lib.mjs, headless Chrome) or the real exe (real-exe-lib.mjs,
// when tools/qa/real-exe.py sets BS_CDP). Same shape as lib.mjs launch(): { browser, page, boot, ev, close }.
import { sleep } from './lib.mjs';

export async function open({ width = 1600, height = 1000 } = {}) {
  if (process.env.BS_CDP) {
    const { connect } = await import('./real-exe-lib.mjs');
    const { browser: real, page, ev, log } = await connect({});
    // close() of a connected exe only disconnects: real-exe.py stops the app
    const browser = new Proxy(real, { get: (t, k) => { if (k === 'close') return () => t.disconnect(); const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v; } });
    const boot = async (q = '') => {
      await page.goto(page.url().split('?')[0] + '?e2e=1' + q, { waitUntil: 'load' });
      await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
      await sleep(1200);
    };
    // the exe's window keeps its size; the script only disconnects (real-exe.py stops the app)
    return { browser, page, boot, ev, close: () => real.disconnect(), errors: log.errors, takeErrors: () => log.errors.splice(0, log.errors.length) };
  }
  const { launch } = await import('./lib.mjs');
  const t = await launch({ width, height });
  return { ...t, close: () => t.browser.close() };
}
