// Virtualized list for 50k+ items. Visible rows render in normal flow (natural height, so wrapped text never
// overlaps the next row) between two spacers sized from estimated row heights.
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';

interface Props<T> {
  items: T[];
  /** estimated height of one row in px (may depend on the item) */
  rowHeight: number | ((item: T) => number);
  render: (item: T, index: number) => ComponentChildren;
  class?: string; overscan?: number; label?: string;
  /** scroll back to the top when this value changes (e.g. a new search) */
  resetOn?: unknown;
  /** logs: follow new items at the end while the user is scrolled to the bottom */
  stickToEnd?: boolean;
  /** keyboard selection: scroll this row into view when it changes */
  focusIndex?: number;
  /** logs: bump to scroll to the end and follow it again (a "Follow" button) */
  endTick?: number;
  /** logs: told when the list is scrolled to its end or away from it */
  onAtEnd?: (atEnd: boolean) => void;
}

export function VirtualList<T>({ items, rowHeight, render, class: cls = '', overscan = 6, label, resetOn, stickToEnd, focusIndex, endTick, onAtEnd }: Props<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current!;
    setH(el.clientHeight);
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => { if (ref.current) { ref.current.scrollTop = 0; setTop(0); } }, [resetOn]);
  const atEnd = useRef(true);
  const lastTick = useRef(endTick);
  useLayoutEffect(() => {
    if (endTick === lastTick.current) return;
    lastTick.current = endTick; atEnd.current = true;
    const el = ref.current; if (el) { el.scrollTop = el.scrollHeight; setTop(el.scrollTop); }
  }, [endTick]);
  // Rows keep their real height once drawn, so moving the window changes the list's end (rows that wrap are taller than the
  // estimate): following the end after every move never settled for such rows and the page froze in a loop of layout
  // effects. The list follows the end a few times per change of its items or size, which is enough to settle.
  const follow = useRef<{ items: unknown; h: number; n: number }>({ items, h, n: 0 });
  useLayoutEffect(() => {
    const el = ref.current, f = follow.current;
    if (f.items !== items || f.h !== h) { f.items = items; f.h = h; f.n = 0; }
    if (stickToEnd && el && atEnd.current && f.n++ < 4) { el.scrollTop = el.scrollHeight; setTop(el.scrollTop); }
  }, [items, h, top]);

  const prefix = useMemo(() => {
    const p = new Float64Array(items.length + 1);
    for (let i = 0; i < items.length; i++) p[i + 1] = p[i] + (typeof rowHeight === 'number' ? rowHeight : rowHeight(items[i]));
    return p;
  }, [items, rowHeight]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || focusIndex === undefined || focusIndex < 0 || focusIndex >= items.length) return;
    const y0 = prefix[focusIndex], y1 = prefix[focusIndex + 1];
    if (y0 < el.scrollTop) el.scrollTop = y0;
    else if (y1 > el.scrollTop + el.clientHeight) el.scrollTop = y1 - el.clientHeight;
    setTop(el.scrollTop);
  }, [focusIndex]);
  const find = (y: number) => { let lo = 0, hi = items.length; while (lo < hi) { const m = (lo + hi) >> 1; if (prefix[m + 1] <= y) lo = m + 1; else hi = m; } return lo; };
  const first = Math.max(0, find(top) - overscan);
  const last = Math.min(items.length, find(top + h) + overscan + 1);
  const rows: ComponentChildren[] = [];
  for (let i = first; i < last; i++) rows.push(<div key={i} class="vrow" role="listitem">{render(items[i], i)}</div>);
  return (
    <div ref={ref} class={'vlist ' + cls} role="list" aria-label={label} onScroll={e => { const el = e.currentTarget as HTMLDivElement; const e2 = el.scrollHeight - el.scrollTop - el.clientHeight < 24; if (e2 !== atEnd.current) onAtEnd?.(e2); atEnd.current = e2; setTop(el.scrollTop); }}>
      <div style={{ height: `${prefix[first]}px` }} />
      {rows}
      <div style={{ height: `${prefix[items.length] - prefix[last]}px` }} />
    </div>
  );
}
