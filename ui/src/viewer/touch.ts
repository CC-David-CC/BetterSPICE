// Touch for the viewer (phones and tablets). The editor canvas reads the mouse only, so touches become the mouse and
// wheel events it knows.
//
// In a web page (?embed) it works like a map embedded in a page: one finger scrolls the page (a swipe over the circuit
// shows "Use two fingers to move the circuit"), two fingers move and zoom the circuit, and a tap is a click (select a
// part, the Wire tool's points, the buttons), which the browser makes from the tap itself.
//
// In its own window (no page to scroll) one finger on a part, a pin or a wire, or any finger with the Wire tool on, is
// the left button (drag a part to move it, drag from a pin for a wire); one finger on empty sheet does nothing; two
// fingers move and zoom.
type P = { x: number; y: number };

export function installTouch(root: HTMLElement, embed: boolean) {
  let one: { target: Element; last: P } | null = null;
  let two: { target: Element; mid: P; dist: number } | null = null;
  let swipe: { x: number; y: number; hinted: boolean } | null = null;
  let lastTap = { t: 0, x: 0, y: 0 };

  const mouse = (type: string, target: EventTarget, p: P, button = 0) => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, button, buttons: type === 'mouseup' ? 0 : 1, view: window }));
  };
  const wheel = (target: EventTarget, p: P, init: WheelEventInit) => {
    target.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, deltaMode: 0, ...init }));
  };
  const pt = (t: Touch): P => ({ x: t.clientX, y: t.clientY });
  const midOf = (a: Touch, b: Touch): P => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  const distOf = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
  const canvasOf = (e: TouchEvent) => (e.target instanceof Element ? e.target.closest('main.canvas canvas') : null);

  // the hint over the circuit ("Use two fingers ..."), shown while one finger scrolls the page over it
  let hint: HTMLElement | null = null, hintTimer = 0;
  const showHint = () => {
    const host = root.querySelector('main.canvas');
    if (!host) return;
    if (!hint || !hint.isConnected) {
      hint = document.createElement('div');
      hint.className = 'vtouch-hint';
      hint.setAttribute('role', 'status');
      hint.textContent = 'Use two fingers to move or zoom the circuit';
      host.appendChild(hint);
    }
    hint.classList.add('on');
    clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => hint?.classList.remove('on'), 1600);
  };
  const hideHint = () => { clearTimeout(hintTimer); hint?.classList.remove('on'); };

  const startTwo = (e: TouchEvent, c: Element) => {
    e.preventDefault();
    if (one) { mouse('mouseup', window, one.last); one = null; }
    swipe = null; hideHint();
    const [a, b] = [e.touches[0], e.touches[1]];
    two = { target: c, mid: midOf(a, b), dist: distOf(a, b) };
  };

  root.addEventListener('touchstart', e => {
    const c = canvasOf(e);
    if (!c) return;
    if (e.touches.length >= 2) { startTwo(e, c); return; }
    const p = pt(e.touches[0]);
    if (embed) {
      // the browser scrolls the page, or makes a click of a tap: nothing to do until a second finger comes
      swipe = { x: p.x, y: p.y, hinted: false };
      return;
    }
    mouse('mousemove', c, p);
    if ((c as HTMLElement).style.cursor === 'default' || !(c as HTMLElement).style.cursor) return;
    e.preventDefault();
    one = { target: c, last: p };
    mouse('mousedown', c, p);
  }, { passive: false });

  root.addEventListener('touchmove', e => {
    if (two && e.touches.length >= 2) {
      e.preventDefault();
      const [a, b] = [e.touches[0], e.touches[1]];
      const mid = midOf(a, b), dist = distOf(a, b), c = two.target;
      // pan: the editor's trackpad path (a wheel with a sideways part, pixels)
      const dx = mid.x - two.mid.x, dy = mid.y - two.mid.y;
      if (dx || dy) wheel(c, mid, { deltaX: -dx + 1e-4, deltaY: -dy + 1e-4 });
      // zoom: the pinch path (Ctrl+wheel), scale = exp(-deltaY * 0.01)
      const r = dist / two.dist;
      if (Math.abs(r - 1) > 0.002) wheel(c, mid, { deltaY: -Math.log(r) / 0.01, ctrlKey: true });
      two = { target: c, mid, dist };
      return;
    }
    if (swipe && e.touches.length === 1) {
      const p = pt(e.touches[0]);
      if (!swipe.hinted && Math.hypot(p.x - swipe.x, p.y - swipe.y) > 14) { swipe.hinted = true; showHint(); }
      return;
    }
    if (one) {
      e.preventDefault();
      const p = pt(e.touches[0]);
      one.last = p;
      mouse('mousemove', one.target, p);
    }
  }, { passive: false });

  const end = (e: TouchEvent) => {
    if (two) { if (e.touches.length < 2) two = null; e.preventDefault(); return; }
    if (swipe) { swipe = null; return; }
    if (!one) return;
    e.preventDefault();
    const p = e.changedTouches[0] ? pt(e.changedTouches[0]) : one.last, t = one.target;
    mouse('mouseup', t, p);
    one = null;
    if (e.type === 'touchcancel') return;
    // a tap: click, and a second tap close by soon after is a double click (edit a value, rename a label)
    t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, view: window }));
    const now = performance.now();
    if (now - lastTap.t < 350 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 24) {
      t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, view: window }));
      lastTap = { t: 0, x: 0, y: 0 };
    } else lastTap = { t: now, x: p.x, y: p.y };
  };
  root.addEventListener('touchend', end, { passive: false });
  root.addEventListener('touchcancel', end, { passive: false });

  // after a tap the hover card of the part under the finger stays up (a mouse would move on): with the Inspector
  // showing the same values, the card only covers the circuit, so it goes
  if (embed) root.addEventListener('click', e => {
    const c = e.target instanceof Element ? e.target.closest('main.canvas canvas') : null;
    // (not with the Wire tool: its next tap needs the point the last one left)
    const wiring = document.querySelector('.vedit button[aria-label="Wire"]')?.getAttribute('aria-pressed') === 'true';
    if (c && !wiring && (e as PointerEvent).pointerType === 'touch') setTimeout(() => c.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false })), 30);
  }, true);
}
