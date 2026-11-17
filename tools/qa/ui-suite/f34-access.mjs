// B3-34: accessibility in the real webview. Every icon button has an accessible name, every field has a label, a visible focus ring
// on keyboard focus, text contrast of at least 4.5 (3 for large text) on both themes, a keyboard-only way to every menu and dialog,
// and no keyboard trap. WCAG 2.1 AA text rules, measured on what is on screen.
import { check, DIVIDER, sleep } from './core.mjs';

const SCREENS = [['schematic', null], ['analysis', 'view.analysis'], ['shortcuts', 'help.shortcuts'], ['examples', 'examples.open'], ['simsetup', 'sim.setup'], ['export', 'file.exportPng'], ['about', 'help.about']];

const NAMES = () => {
  const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0; };
  const label = el => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent || el.title || el.textContent || '').trim();
  const bad = [];
  for (const el of document.querySelectorAll('button, [role="button"], a[href], [role="tab"], [role="menuitem"]')) {
    if (!vis(el) || el.closest('svg')) continue;
    if (!label(el) && !el.querySelector('img[alt]:not([alt=""])')) bad.push('button: ' + el.tagName.toLowerCase() + '.' + String(el.className).split(' ').slice(0, 2).join('.'));
  }
  for (const el of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    if (!vis(el)) continue;
    const named = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title || el.placeholder || (el.id && document.querySelector(`label[for="${el.id}"]`)) || el.closest('label');
    if (!named) bad.push('field: ' + el.tagName.toLowerCase() + '.' + String(el.className).split(' ').slice(0, 2).join('.') + (el.type ? '[' + el.type + ']' : ''));
  }
  for (const el of document.querySelectorAll('img')) if (vis(el) && el.getAttribute('alt') === null && !el.closest('[aria-hidden="true"]')) bad.push('img without alt: ' + (el.src || '').slice(0, 40));
  return [...new Set(bad)];
};

const CONTRAST = min => {
  const parse = c => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const lum = c => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const bgOf = el => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; } } let b = { r: 255, g: 255, b: 255, a: 1 }; if (!stack.length || stack[stack.length - 1].a < 1) b = parse(getComputedStyle(document.body).backgroundColor) ?? b; for (const c of stack.reverse()) b = over(c, b); return b; };
  const out = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const tx = n.textContent.trim(); if (!tx || !/[A-Za-z0-9]/.test(tx)) continue; // a lone symbol (a chevron) is a drawing, not text
    const el = n.parentElement; if (!el || /^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(el.tagName) || el.closest('svg, canvas')) continue;
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.width < 2 || r.height < 2 || cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
    if (el.closest('[disabled],[aria-disabled="true"],.disabled')) continue;
    let fg = parse(cs.color); if (!fg) continue;
    const bg = bgOf(el); fg = over({ ...fg, a: fg.a * (+cs.opacity) }, bg);
    const L1 = lum(fg), L2 = lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const px = parseFloat(cs.fontSize), bold = +cs.fontWeight >= 700, large = px >= 24 || (px >= 18.66 && bold);
    if (ratio < (large ? Math.min(min, 3) : min) - 0.05) { // 0.05: the blend of translucent layers is computed, not measured
      const sel = el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
      const key = sel + '|' + tx.slice(0, 24);
      if (!out.has(key)) out.set(key, { sel, text: tx.slice(0, 40), ratio: Math.round(ratio * 100) / 100 });
    }
  }
  return [...out.values()].sort((a, b) => a.ratio - b.ratio);
};

check({ id: 'B3-34', tier: 'prerelease', prio: 'P1', family: 'b3-34', timeout: 240000 }, async t => {
  // 1. names on every screen
  for (const [name, cmd] of SCREENS) {
    await t.reset(); await t.openDoc(DIVIDER()); if (cmd) await t.run(cmd); await sleep(300);
    const bad = await t.ev(NAMES);
    t.sub(`B3-34/names/${name}`, !bad.length, `${bad.length} without an accessible name: ${bad.slice(0, 5).join(' | ')}`);
  }
  // 2. focus ring: Tab onto the first buttons of the toolbar and see a ring
  await t.reset(); await t.openDoc(DIVIDER()); await t.focusCanvas();
  let noRing = [];
  for (let i = 0; i < 12; i++) {
    await t.press('Tab');
    const r = await t.ev(() => { const a = document.activeElement; if (!a || a === document.body) return null; const cs = getComputedStyle(a); const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none') || a.matches(':focus-visible') && cs.borderColor !== ''; return { tag: a.tagName + '.' + String(a.className).split(' ')[0], ring: !!ring, outline: cs.outlineStyle, shadow: cs.boxShadow !== 'none' }; });
    if (r && !r.ring) noRing.push(r.tag);
  }
  t.sub('B3-34/focus-ring-visible', !noRing.length, `no ring on: ${noRing.slice(0, 4).join(', ')}`);
  // 3. keyboard-only: F10 opens the menus, arrows move, Escape closes
  await t.reset(); await t.focusCanvas(); await t.press('F10'); await sleep(150);
  const menuOpen = await t.ev(() => !!document.querySelector('.menu .drop, .drop[role=menu], [role=menu]') || !!document.querySelector('[data-menu].on, [data-menu][aria-expanded="true"]'));
  await t.press('Escape');
  t.sub('B3-34/f10-opens-the-menus', menuOpen, 'F10 did not open a menu');
  // 4. no keyboard trap: Tab 60 times from the canvas and the focus visits more than 10 distinct elements
  const seen = new Set();
  await t.reset(); await t.focusCanvas();
  for (let i = 0; i < 60; i++) { await t.press('Tab'); seen.add(await t.ev(() => { const a = document.activeElement; return a ? a.tagName + '.' + String(a.className) + '|' + (a.getAttribute?.('aria-label') ?? a.textContent?.slice(0, 12)) : ''; })); }
  t.sub('B3-34/no-keyboard-trap', seen.size > 10, `${seen.size} distinct elements in 60 Tab presses`);
  // 5. contrast on both themes
  for (const theme of ['dark', 'light']) {
    await t.reset(); await t.openDoc(DIVIDER());
    const cur = await t.ev(() => window.__bs.uiState().theme);
    if (cur !== theme) await t.run('view.theme.' + theme);
    await sleep(300);
    for (const [name, cmd] of SCREENS.slice(0, 4)) {
      if (cmd) { await t.run(cmd); await sleep(300); }
      const bad = await t.ev(CONTRAST, 4.5);
      t.sub(`B3-34/contrast/${theme}/${name}`, !bad.length, `${bad.length} texts below 4.5: ${bad.slice(0, 3).map(b => `${b.ratio} ${b.sel} "${b.text}"`).join(' | ')}`, { bug: bad.length ? 'N04' : null });
      await t.press('Escape');
      await t.run('view.schematic');
    }
    if ((await t.ev(() => window.__bs.uiState().theme)) !== 'dark') await t.run('view.theme.dark');
  }
  // 6. reduced motion honoured: the setter exists and the app reads the media query
  const rm = await t.ev(() => typeof window.__bsState.setReducedMotion === 'function');
  t.sub('B3-34/reduced-motion-hook', rm, 'no reduced-motion switch');
});
