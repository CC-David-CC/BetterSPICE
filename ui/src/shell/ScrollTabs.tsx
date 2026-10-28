// A tab strip that may be wider than its room (the dock at 1024 px cut off Console, Diagnostics and Activity with no
// sign they were there): it scrolls, ‹ / › arrows appear on the side that has more tabs, and the selected tab
// (aria-selected) is scrolled into view.
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

/** `cls`: class of the scrolling strip (default `stabs`, the dock's tab style; the document tabs use their own). */
export function ScrollTabs({ children, label, cls = 'stabs' }: { children: ComponentChildren; label?: string; cls?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const update = () => {
      const left = el.scrollLeft > 1, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdge(e => (e.left === left && e.right === right ? e : { left, right }));
    };
    update();
    // only when the selection changes: a re-render must not undo the user's scrolling
    const sel = [...el.querySelectorAll<HTMLElement>('[aria-selected="true"]')].pop() ?? null;
    // on the next frame: the arrows that appear with the overflow narrow the strip (the new tab's × was left cut off)
    if (sel && sel.textContent !== shown.current) { shown.current = sel.textContent; requestAnimationFrame(() => sel.scrollIntoView({ block: 'nearest', inline: 'nearest' })); }
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', update); ro.disconnect(); };
  });
  const step = (d: number) => ref.current?.scrollBy({ left: d * Math.max(80, (ref.current.clientWidth * 2) / 3), behavior: 'smooth' });
  return (
    <div class="stabs-wrap">
      {edge.left && <button class="stabs-arrow" aria-label="Earlier tabs" title="Earlier tabs" onClick={() => step(-1)}>‹</button>}
      <div class={cls} role="tablist" aria-label={label} ref={ref}
        onWheel={e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && ref.current) { ref.current.scrollLeft += e.deltaY; e.preventDefault(); } }}>
        {children}
      </div>
      {edge.right && <button class="stabs-arrow" aria-label="More tabs" title="More tabs" onClick={() => step(1)}>›</button>}
    </div>
  );
}
