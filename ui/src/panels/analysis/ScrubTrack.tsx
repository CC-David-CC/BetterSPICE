// Scrub track for the playhead (scope Go to bar, Analysis plots). The track is the whole run; dragging moves the
// playhead by the visible span per track width, so zoomed in it moves at the plot's own scale (finer), zoomed out
// across the whole run. A click on the track jumps there; the shaded band is the window the plots show.
import { useRef } from 'preact/hooks';

export function ScrubTrack({ lo, hi, value, span, label, onChange }: {
  lo: number; hi: number; value: number | null;
  /** visible x span (the zoom): drag sensitivity and keyboard step */
  span: number;
  label: string;
  onChange: (x: number) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; v: number } | null>(null);
  const full = hi - lo || 1;
  const vis = Math.min(full, Math.max(full * 1e-9, span || full));
  const clamp = (x: number) => Math.max(lo, Math.min(hi, x));
  const at = (cx: number) => { const r = el.current!.getBoundingClientRect(); return lo + ((cx - r.left) / (r.width || 1)) * full; };
  const v = value ?? lo;
  const pct = (x: number) => `${((clamp(x) - lo) / full) * 100}%`;
  // the shaded window: centred on the playhead when zoomed (the plots follow it), the whole run otherwise
  const w0 = vis < full ? clamp(v - vis / 2) : lo, w1 = vis < full ? Math.min(hi, w0 + vis) : hi;
  return (
    <div ref={el} class="ws-track" role="slider" tabIndex={0} aria-label={label} aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={v}
      title="Drag to scrub: zoomed in it moves at the plot's scale. Click to jump. Arrow keys step (Shift: bigger steps)."
      onPointerDown={e => {
        const target = e.currentTarget as HTMLDivElement;
        try { target.setPointerCapture(e.pointerId); } catch { /* not an active pointer (synthetic events) */ }
        const thumb = (e.target as HTMLElement).classList.contains('ws-thumb');
        const start = thumb || value === null ? v : clamp(at(e.clientX));
        if (!thumb) onChange(start);
        drag.current = { x: e.clientX, v: start };
        e.preventDefault();
      }}
      onPointerMove={e => {
        const d = drag.current; if (!d) return;
        const r = el.current!.getBoundingClientRect();
        onChange(clamp(d.v + ((e.clientX - d.x) / (r.width || 1)) * vis));
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={e => {
        const step = vis / (e.shiftKey ? 20 : 200);
        const k = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
        if (k) { onChange(clamp(v + k * step)); e.preventDefault(); }
        else if (e.key === 'Home') { onChange(lo); e.preventDefault(); }
        else if (e.key === 'End') { onChange(hi); e.preventDefault(); }
      }}>
      <div class="ws-rail" />
      {vis < full && <div class="ws-win" style={{ left: pct(w0), width: `${((w1 - w0) / full) * 100}%` }} />}
      <div class="ws-thumb" style={{ left: pct(v) }} />
    </div>
  );
}
