// The mouse wheel over any number: the shared listener for sliders and number fields, and the marks it shows (a ring on
// the field and one short line under it; on the schematic a small tile above the part with the new value and its
// series). The steps are wheelStep.ts. Fields with their own text (EngInput, the timebase) step themselves and call
// showWheelTip; this listener leaves an event they handled (defaultPrevented) alone.
import { wheelDir, wheelMode, wheelValue } from './wheelStep';

const CSS = `
.wm-wrap { position: fixed; inset: 0; pointer-events: none; z-index: 900; }
.wm-ring { position: fixed; border: 2px solid var(--accent); border-radius: 6px; box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent); }
.wm-ring.part { border-radius: 10px; }
.wm-tip { position: fixed; display: flex; gap: 12px; padding: 6px 10px; background: var(--surface, #1d1f22); border: 1px solid var(--rule); border-radius: 8px; box-shadow: 0 6px 18px rgba(0,0,0,.4); font-size: 12px; color: var(--muted); white-space: nowrap; animation: wm-in .18s ease-out; }
.wm-tip kbd { color: var(--text); margin-right: 5px; font: inherit; font-size: 11px; padding: 0 5px; border: 1px solid var(--rule); border-radius: 4px; background: var(--ground); }
.wm-badge { position: fixed; display: grid; place-items: center; align-content: center; gap: 2px; width: 64px; height: 64px; background: var(--surface, #1d1f22); border: 1px solid var(--rule); border-radius: 12px; box-shadow: 0 6px 18px rgba(0,0,0,.4); color: var(--text); animation: wm-in .18s ease-out; }
.wm-badge b { font-size: 15px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.wm-badge span { font-size: 10px; color: var(--muted); letter-spacing: .04em; }
.wm-wrap.out > * { opacity: 0; transition: opacity .25s; }
@keyframes wm-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
`;

let wrap: HTMLDivElement | null = null, timer = 0, leave: (() => void) | null = null;
function layer(): HTMLDivElement {
  if (!document.getElementById('wm-css')) {
    const st = document.createElement('style'); st.id = 'wm-css'; st.textContent = CSS; document.head.appendChild(st);
  }
  if (!wrap || !wrap.isConnected) { wrap = document.createElement('div'); wrap.className = 'wm-wrap'; document.body.appendChild(wrap); }
  wrap.classList.remove('out');
  return wrap;
}
/** The tile above a part is showing: the schematic leaves out the part's hover mark and card meanwhile. */
export const wheelBadgeOn = () => !!wrap && wrap.dataset.for === 'part' && wrap.childElementCount > 0 && !wrap.classList.contains('out');
function hideSoon(ms: number) {
  clearTimeout(timer);
  timer = window.setTimeout(hideWheelMarks, ms);
}
export function hideWheelMarks() {
  clearTimeout(timer);
  if (leave) { leave(); leave = null; }
  const w = wrap; if (!w) return;
  w.classList.add('out');
  window.setTimeout(() => { if (w.classList.contains('out')) w.replaceChildren(); }, 260);
}
const px = (n: number) => `${Math.round(n * 100) / 100}px`;

/** The ring on a field the wheel just changed and the short line under it; gone when the pointer leaves or after a pause. */
export function showWheelTip(el: Element) {
  const r = el.getBoundingClientRect(), w = layer();
  const same = w.dataset.for === 'field' && w.firstElementChild && (w.firstElementChild as HTMLElement).dataset.x === `${r.left},${r.top}`;
  if (!same) {
    const ring = document.createElement('div'); ring.className = 'wm-ring'; ring.dataset.x = `${r.left},${r.top}`;
    Object.assign(ring.style, { left: px(r.left - 3), top: px(r.top - 3), width: px(r.width + 6), height: px(r.height + 6) });
    const tip = document.createElement('div'); tip.className = 'wm-tip';
    tip.innerHTML = '<span><kbd>Wheel</kbd>step</span><span><kbd>Shift</kbd>fine</span><span><kbd>Alt</kbd>×10</span>';
    Object.assign(tip.style, { left: px(r.left), top: px(r.bottom + 5) });
    w.replaceChildren(ring, tip); w.dataset.for = 'field';
    // (kept inside the window: a field at the right edge puts its line to the left)
    const tr = tip.getBoundingClientRect();
    if (tr.right > innerWidth - 4) tip.style.left = px(Math.max(4, innerWidth - 4 - tr.width));
    if (leave) leave();
    const off = () => hideWheelMarks();
    el.addEventListener('pointerleave', off, { once: true });
    leave = () => el.removeEventListener('pointerleave', off);
  }
  hideSoon(1600);
}

/** The tile above a part on the schematic (screen px box of the part and its value label): the new value and its series ("270 Ω", "E12"). */
export function showWheelBadge(box: { left: number; top: number; right: number; bottom: number }, value: string, series: string) {
  const w = layer();
  // the ring: the part and its value label (the box given) with room round it, at least 60 px high; the tile above its middle
  const cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2;
  const rw = box.right - box.left + 20, rh = Math.max(60, box.bottom - box.top + 12), top = cy - rh / 2;
  const ring = document.createElement('div'); ring.className = 'wm-ring part';
  Object.assign(ring.style, { left: px(cx - rw / 2), top: px(top), width: px(rw), height: px(rh) });
  const badge = document.createElement('div'); badge.className = 'wm-badge';
  const b = document.createElement('b'); b.textContent = value;
  badge.appendChild(b);
  if (series) { const s = document.createElement('span'); s.textContent = series; badge.appendChild(s); }
  Object.assign(badge.style, { left: px(cx - 32), top: px(Math.max(4, top - 64 - 14)) });
  // a value wider than the tile widens it, still centred on the part
  w.replaceChildren(ring, badge); w.dataset.for = 'part';
  const bw = badge.getBoundingClientRect().width;
  if (bw > 64) badge.style.left = px(cx - bw / 2);
  if (leave) { leave(); leave = null; }
  hideSoon(1200);
}

/** Set a native input's value as typing would, so its own input / change handlers run. */
function setNative(el: HTMLInputElement, v: number) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  set ? set.call(el, String(v)) : (el.value = String(v));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Sliders and number fields anywhere in the app: the wheel over one steps it (Wheel step, Shift fine, Alt x10). A
 *  slider's step is a twentieth of its range; a number field's its own step (else 1-2-5). Ctrl+wheel stays the zoom. */
export function installWheelNumbers(): () => void {
  const on = (e: WheelEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey) return;
    const el = (e.target as Element | null)?.closest?.('input[type="range"], input[type="number"]') as HTMLInputElement | null;
    if (!el || el.disabled || el.readOnly || el.dataset.wheel === 'off') return;
    const dir = wheelDir(e);
    if (!dir) return;
    const v = Number(el.value);
    if (!isFinite(v)) return;
    e.preventDefault();
    const min = el.min !== '' ? Number(el.min) : -Infinity, max = el.max !== '' ? Number(el.max) : Infinity;
    const own = el.step && el.step !== 'any' ? Number(el.step) : undefined;
    const step = el.type === 'range' && isFinite(min) && isFinite(max) ? Math.max(own ?? 0, (max - min) / 20) : own;
    let nv = wheelValue(v, dir, wheelMode(e), step);
    nv = Math.max(min, Math.min(max, nv));
    if (nv !== v) setNative(el, nv);
    showWheelTip(el);
  };
  window.addEventListener('wheel', on, { passive: false });
  return () => window.removeEventListener('wheel', on);
}
