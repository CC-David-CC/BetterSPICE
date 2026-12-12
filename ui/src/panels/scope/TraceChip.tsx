// A trace's name in a legend: the live scope's chip, also used by the Analysis plot. Click hides or shows the trace,
// right-click opens its menu, the x takes it off the plot.
import { useState } from 'preact/hooks';
import { Icon } from '@/shell/icons';
import './trace-chip.css';

export interface TraceChipProps {
  /** the name the chip shows (and the tooltip starts with) */
  label: string;
  color?: string;
  /** hidden from the plot (kept in the legend, dimmed) */
  off?: boolean;
  /** the value after the name (the scope's newest sample, a plot's value at the playhead) */
  value?: string;
  title: string;
  removeTitle: string;
  onToggle(): void;
  onMenu(e: MouseEvent): void;
  onRemove(): void;
  onEnter?(): void;
  onLeave?(): void;
  /** the live scope's chips can be dragged onto another scope */
  drag?: { type: string; data: string };
  /** double-click: name the trace's probe (engine/probeName.ts) */
  onRename?(e: MouseEvent): void;
  /** a math trace's chip (M1 = d/dt(V(OUT))): a click opens its row in the Math panel instead of hiding it */
  math?: { title: string; /** the hover tip ("Click to edit M1") */ tip?: string; onClick(e: MouseEvent): void };
}

export function TraceChip(p: TraceChipProps) {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  return (
    <span class={'lg tr-chip' + (p.off ? ' off' : '') + (p.math ? ' math' : '')} draggable={!!p.drag} title={p.title}
      onDragStart={p.drag ? (e => { e.dataTransfer!.setData(p.drag!.type, p.drag!.data); e.dataTransfer!.effectAllowed = 'move'; }) : undefined}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); p.onMenu(e as unknown as MouseEvent); }}
      onMouseEnter={e => { if (p.math) { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setTip({ x: r.left, y: r.bottom + 6 }); } p.onEnter?.(); }} onMouseLeave={() => { setTip(null); p.onLeave?.(); }}
      onClick={p.math ? (e => p.math!.onClick(e as unknown as MouseEvent)) : p.onToggle} onDblClick={p.onRename ? (e => { e.preventDefault(); e.stopPropagation(); p.onRename!(e as unknown as MouseEvent); }) : undefined}>
      <i style={{ background: p.color }} />{p.label}{p.math && tip && <span class="math-tip" role="tooltip" style={{ left: `${tip.x}px`, top: `${tip.y}px` }}>{p.math.tip ?? 'Click to edit'}</span>}{p.value !== undefined && <b>{p.value}</b>}
      <button class="lg-x" title={p.removeTitle} aria-label={p.removeTitle} onClick={e => { e.stopPropagation(); p.onRemove(); }}><Icon name="close" size={10} /></button></span>
  );
}
