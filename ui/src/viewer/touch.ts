// Touch for the viewer (phones and tablets): the editor canvas reads the mouse only, so touches on the canvas become the
// mouse events it knows. One finger on a part, a pin or a wire is the left button (tap to select, drag a part to move it,
// drag from a pin for a wire, double tap to edit a value), and so is any finger while the Wire tool is on; one finger on
// empty sheet scrolls the page; two fingers pan and pinch-zoom (the trackpad and Ctrl+wheel paths of the editor).
type P = { x: number; y: number };

export function installTouch(root: HTMLElement) {
  let one: { target: Element; last: P } | null = null;
  let two: { mid: P; dist: number } | null = null;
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

  root.addEventListener('touchstart', e => {
    const c = canvasOf(e);
    if (!c) return;
    if (e.touches.length >= 2) {
      e.preventDefault();
      // a second finger: the one-finger gesture ends where it is, the view gesture starts
      if (one) { mouse('mouseup', window, one.last); one = null; }
      const [a, b] = [e.touches[0], e.touches[1]];
      two = { mid: midOf(a, b), dist: distOf(a, b) };
      return;
    }
    const p = pt(e.touches[0]);
    // over empty sheet with the Select tool (the editor's cursor stays 'default' there) the finger scrolls the page: the
    // canvas fills most of a phone screen, and taking every touch left no way to scroll past it. A touch on a part, a
    // pin or a wire, or with the Wire tool on, edits.
    mouse('mousemove', c, p);
    if ((c as HTMLElement).style.cursor === 'default' || !(c as HTMLElement).style.cursor) return;
    e.preventDefault();
    one = { target: c, last: p };
    mouse('mousedown', c, p);
  }, { passive: false });

  root.addEventListener('touchmove', e => {
    if (!one && !two) return;
    e.preventDefault();
    if (two && e.touches.length >= 2) {
      const [a, b] = [e.touches[0], e.touches[1]];
      const mid = midOf(a, b), dist = distOf(a, b);
      const c = document.querySelector('main.canvas canvas');
      if (!c) return;
      // pan: the editor's trackpad path (a wheel with a sideways part, pixels)
      const dx = mid.x - two.mid.x, dy = mid.y - two.mid.y;
      if (dx || dy) wheel(c, mid, { deltaX: -dx + 1e-4, deltaY: -dy + 1e-4 });
      // zoom: the pinch path (Ctrl+wheel), scale = exp(-deltaY * 0.01)
      const r = dist / two.dist;
      if (Math.abs(r - 1) > 0.002) wheel(c, mid, { deltaY: -Math.log(r) / 0.01, ctrlKey: true });
      two = { mid, dist };
      return;
    }
    if (one) {
      const p = pt(e.touches[0]);
      one.last = p;
      mouse('mousemove', one.target, p);
    }
  }, { passive: false });

  const end = (e: TouchEvent) => {
    if (two) { if (e.touches.length < 2) two = null; e.preventDefault(); return; }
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
}
