import { launch, sleep } from './lib.mjs';
const { browser, page, boot, ev } = await launch({ width: 1500, height: 950 });
await boot();
const n = await ev(async () => { const m = await import('/src/state/ui.ts'); m.showToast('Transient failed: no ground'); m.showToast('Transient failed: no ground'); m.showToast('Transient failed: no ground'); m.showToast('Other note'); return m.toasts.peek().map(t => t.text); });
console.log(JSON.stringify(n), n.length === 2 ? 'PASS' : 'FAIL');
await browser.close();
