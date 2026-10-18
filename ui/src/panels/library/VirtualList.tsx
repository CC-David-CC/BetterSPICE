// Fixed-row-height virtualized list: renders only visible rows, fine for 50k+ items.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';

interface Props<T> { items: T[]; rowHeight: number; render: (item: T, index: number) => ComponentChildren; class?: string; overscan?: number; label?: string }

export function VirtualList<T>({ items, rowHeight, render, class: cls = '', overscan = 8, label }: Props<T>) {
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
  useLayoutEffect(() => { if (ref.current) { ref.current.scrollTop = 0; setTop(0); } }, [items]);
  const first = Math.max(0, Math.floor(top / rowHeight) - overscan);
  const last = Math.min(items.length, Math.ceil((top + h) / rowHeight) + overscan);
  const rows: ComponentChildren[] = [];
  for (let i = first; i < last; i++) {
    rows.push(<div key={i} class="vrow" style={{ position: 'absolute', left: 0, right: 0, top: `${i * rowHeight}px`, height: `${rowHeight}px` }}>{render(items[i], i)}</div>);
  }
  return (
    <div ref={ref} class={'vlist ' + cls} role="list" aria-label={label} onScroll={e => setTop((e.currentTarget as HTMLDivElement).scrollTop)}>
      <div style={{ position: 'relative', height: `${items.length * rowHeight}px` }}>{rows}</div>
    </div>
  );
}
