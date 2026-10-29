// Logic analyzer panel: one row per digital trace (device channels group, probed nets group), buses as value
// segments (hex / dec / bin), time axis shared with the scope window, cursors, edge / pattern trigger.
// AG3 mounts it as the dock tab "Logic".
import { useEffect, useRef, useState } from 'preact/hooks';
import { signal, effect } from '@preact/signals';
import * as S from '../state/sim';
import { activeDoc } from '../state/circuit';
import { digital, valueAt, forEachEdge, type DigitalTrace } from './digital';
import { eng } from '../engine/format';

/** Time window shown: span (s) and end (s) or null = follow the live time. Shared so the scope can sync. */
export const logicView = signal<{ span: number | null; end: number | null }>({ span: null, end: null });
// another document tab: its run has its own times, so the window goes back to following it live
effect(() => { activeDoc.value; logicView.value = { span: null, end: null }; });
export type TrigMode = 'off' | 'normal' | 'single';
export const logicTrigger = signal<{ mode: TrigMode; trace: string; cond: string }>({ mode: 'off', trace: '', cond: 'rise' });

function fmtVal(v: number, width: number, f: 'hex' | 'dec' | 'bin') {
  if (!Number.isFinite(v)) return 'X';
  if (width === 1) return String(v);
  if (f === 'dec') return String(v);
  if (f === 'bin') return v.toString(2).padStart(width, '0');
  return '0x' + v.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0');
}
function readTheme(el: Element) {
  const cs = getComputedStyle(el), g = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
  return {
    bg: g('--scope-bg', '#0D0D0D'), rule: g('--rule', '#2A2A2A'), text: g('--text', '#FFF'), muted: g('--muted', '#888'),
    hi: g('--v-pos', '#22C55E'), lo: g('--v-zero', '#7A7A7A'), x: g('--danger', '#EF4444'), bus: g('--tr4', '#3B82F6'),
    cur: g('--accent', '#FF6B00'), cur2: g('--ai', '#8B5CF6'), font: g('--font-sans', 'Barlow, sans-serif'), surface: g('--surface', '#1A1A1A'),
  };
}

export function LogicAnalyzer(props: { class?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [fmt, setFmt] = useState<'hex' | 'dec' | 'bin'>('hex');
  const [hidden] = useState<Set<string>>(new Set());
  const [, force] = useState(0);
  const cursors = useRef<{ a: number | null; b: number | null }>({ a: null, b: null });
  const lastTrig = useRef<number>(-Infinity);
  /** trigger mode at the last redraw, and the sim time it was armed at (off -> normal / single): only edges after
   *  arming trigger, as on a scope (Single fired at once on an edge recorded long before) */
  const lastMode = useRef<TrigMode>('off');
  const armedAt = useRef(-Infinity);
  const lastNow = useRef(0);
  const nameW = useRef(140);
  const fmtRef = useRef(fmt); fmtRef.current = fmt;
  const hiddenRef = useRef(hidden); hiddenRef.current = hidden;

  useEffect(() => {
    const c = cv.current!, h = host.current!;
    let th = readTheme(h);
    let dirty = true, raf = 0;
    const ro = new ResizeObserver(() => { dirty = true; });
    ro.observe(h);
    const mo = new MutationObserver(() => { th = readTheme(h); dirty = true; });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ground', 'data-vcolor', 'class', 'style'] });
    const un = effect(() => { digital.value; logicView.value; logicTrigger.value; S.time.value; dirty = true; });
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (!dirty) return;
      dirty = false;
      draw();
    };
    const window_ = () => {
      const lv = logicView.peek();
      let span = lv.span ?? S.traces.peek().window ?? 0.06;
      const now = S.time.peek();
      let end = lv.end ?? now;
      // always show the recording: a held window that lies outside it (left over from a scope zoom, a Restart or a
      // long run) goes back to the live end, and the automatic span widens until the busiest trace shows a few edges
      const trs = digital.peek().traces;
      if (trs.length) {
        let first = Infinity, edgesIn = 0;
        const recent: number[] = [];
        for (const tr of trs) {
          if (isFinite(tr.first)) first = Math.min(first, tr.first);
          let n = 0;
          forEachEdge(tr, t => { if (t > end - span && t <= end) n++; });
          edgesIn += n;
        }
        if (lv.end !== null && (end < first || end - span > now)) { end = now; queueMicrotask(() => { logicView.value = { span: lv.span, end: null }; }); }
        if (lv.span === null && edgesIn === 0) {
          for (const tr of trs) { const ts: number[] = []; forEachEdge(tr, t => { if (t <= end) ts.push(t); }); if (ts.length > recent.length) recent.splice(0, recent.length, ...ts); }
          if (recent.length >= 2) span = Math.max(span, (end - recent[Math.max(0, recent.length - 8)]) * 1.15);
        }
      }
      // time went back (Restart, another circuit): the last trigger belongs to the old run
      if (now < lastNow.current) { lastTrig.current = -Infinity; armedAt.current = -Infinity; }
      lastNow.current = now;
      // trigger: latest matching edge with enough post-trigger data, newer than the last one
      const tg = logicTrigger.peek();
      if (tg.mode !== 'off' && lastMode.current === 'off') armedAt.current = now;
      lastMode.current = tg.mode;
      if (tg.mode !== 'off' && tg.trace) {
        const tr = digital.peek().traces.find(t => t.name === tg.trace);
        if (tr) {
          let found = -Infinity, prev = tr.base;
          forEachEdge(tr, (t, v) => {
            const ok = tg.cond === 'rise' ? prev === 0 && v >= 1 : tg.cond === 'fall' ? prev >= 1 && v === 0 : tg.cond === 'any' ? true
              : Number(tg.cond.replace(/^=/, '')) === v;
            if (ok && t <= now - span / 2 && t > lastTrig.current && t > armedAt.current) found = t;
            prev = v;
          });
          if (found > -Infinity) {
            lastTrig.current = found;
            // single: pause and hold the window on the edge (the view stays there, not back at the live end)
            if (tg.mode === 'single') { S.pause(); lastMode.current = 'off'; logicTrigger.value = { ...tg, mode: 'off' }; logicView.value = { span: lv.span, end: found + span / 2 }; }
          }
          if (lastTrig.current > -Infinity) end = lastTrig.current + span / 2;
        }
      }
      return { span, end, start: end - span };
    };
    const draw = () => {
      const d = devicePixelRatio || 1, r = h.getBoundingClientRect();
      const W = Math.max(1, r.width), H = Math.max(1, r.height - 34);
      if (c.width !== Math.round(W * d) || c.height !== Math.round(H * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); c.style.width = W + 'px'; c.style.height = H + 'px'; }
      const ctx = c.getContext('2d')!;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
      const traces = digital.peek().traces.filter(t => !hiddenRef.current.has(t.name));
      ctx.font = `500 11px ${th.font}`;
      const NW = nameW.current = Math.min(Math.max(110, ...traces.map(t => ctx.measureText(t.name).width + 70)), Math.max(110, W * 0.4));
      const AX = 22; // time axis height
      const { span, start, end } = window_();
      const X = (t: number) => NW + ((t - start) / span) * (W - NW - 8);
      // grid + axis
      ctx.strokeStyle = th.rule; ctx.lineWidth = 1; ctx.beginPath();
      for (let k = 0; k <= 6; k++) { const x = Math.round(NW + (k / 6) * (W - NW - 8)) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, H - AX); }
      ctx.moveTo(NW + 0.5, 0); ctx.lineTo(NW + 0.5, H); ctx.stroke();
      ctx.fillStyle = th.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `500 10px ${th.font}`;
      // enough digits that neighbouring ticks read differently (1.0601 s, 1.0602 s, not 1.06 s three times)
      let td = 3, ticks: string[] = [];
      for (; td <= 12; td++) { ticks = Array.from({ length: 7 }, (_, k) => eng(start + (k / 6) * span, 's', td)); if (new Set(ticks).size === 7) break; }
      for (let k = 0; k <= 6; k++) ctx.fillText(ticks[k], Math.min(W - 24, Math.max(NW + 20, NW + (k / 6) * (W - NW - 8))), H - AX / 2);
      if (!traces.length) {
        ctx.fillStyle = th.muted; ctx.textAlign = 'center'; ctx.font = `500 12px ${th.font}`;
        ctx.fillText('No digital signals: add logic parts, a ctrl block, or Add to logic analyzer on a net.', W / 2, (H - AX) / 2);
        return;
      }
      const rowH = Math.max(18, Math.min(30, (H - AX - 16) / Math.max(1, traces.length + 1)));
      let y = 4, group = '';
      const ca = cursors.current.a, cb = cursors.current.b;
      for (const tr of traces) {
        if (tr.group !== group) {
          group = tr.group;
          ctx.fillStyle = th.muted; ctx.textAlign = 'left'; ctx.font = `600 10px ${th.font}`;
          ctx.fillText(group === 'device' ? 'DEVICE OUTPUTS' : 'PROBED NETS', 8, y + 7);
          y += 14;
        }
        const top = y + 3, bot = y + rowH - 3, mid = (top + bot) / 2;
        ctx.fillStyle = th.text; ctx.font = `500 11px ${th.font}`; ctx.textAlign = 'left';
        ctx.fillText(tr.name, 8, mid);
        const vc = ca !== null ? valueAt(tr, ca) : valueAt(tr, end);
        ctx.fillStyle = th.muted; ctx.textAlign = 'right';
        ctx.fillText(fmtVal(vc, tr.width, fmtRef.current), NW - 8, mid);
        // waveform
        ctx.save(); ctx.beginPath(); ctx.rect(NW, y, W - NW - 8, rowH); ctx.clip();
        const segs: [number, number, number][] = []; // [t0, t1, v]
        let v = valueAt(tr, start), t0 = start;
        forEachEdge(tr, (t, nv) => { if (t <= start) return; if (t >= end) return; segs.push([t0, t, v]); t0 = t; v = nv; });
        segs.push([t0, Math.min(end, S.time.peek()), v]);
        for (const [a0, b, val] of segs) {
          const a = Math.max(a0, tr.first);
          if (b <= a) continue;
          const xa = X(a), xb = X(b);
          if (xb < NW) continue;
          if (!Number.isFinite(val)) { ctx.fillStyle = th.x; ctx.globalAlpha = 0.35; ctx.fillRect(xa, top, xb - xa, bot - top); ctx.globalAlpha = 1; continue; }
          if (tr.width === 1) {
            ctx.strokeStyle = val ? th.hi : th.lo; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(xa, val ? top : bot); ctx.lineTo(xb, val ? top : bot); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(xb, top); ctx.lineTo(xb, bot); ctx.lineWidth = 1; ctx.strokeStyle = th.lo; ctx.stroke();
          } else {
            const e = Math.min(4, (xb - xa) / 2);
            ctx.strokeStyle = th.bus; ctx.lineWidth = 1.5; ctx.beginPath();
            ctx.moveTo(xa, mid); ctx.lineTo(xa + e, top); ctx.lineTo(xb - e, top); ctx.lineTo(xb, mid); ctx.lineTo(xb - e, bot); ctx.lineTo(xa + e, bot); ctx.closePath(); ctx.stroke();
            const label = fmtVal(val, tr.width, fmtRef.current);
            ctx.font = `600 10px ${th.font}`;
            const lw = ctx.measureText(label).width;
            if (lw + 10 < xb - xa) { ctx.fillStyle = th.text; ctx.textAlign = 'center'; ctx.fillText(label, (Math.max(xa, NW) + xb) / 2, mid); }
          }
        }
        ctx.restore();
        ctx.strokeStyle = th.rule; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, y + rowH + 0.5); ctx.lineTo(W, y + rowH + 0.5); ctx.stroke();
        y += rowH;
      }
      // cursors
      const cur = (t: number | null, col: string, tag: string) => {
        if (t === null || t < start || t > end) return;
        const x = Math.round(X(t)) + 0.5;
        ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H - AX); ctx.stroke();
        ctx.fillStyle = col; ctx.font = `700 10px ${th.font}`; ctx.textAlign = 'left'; ctx.fillText(tag, x + 3, H - AX - 8);
      };
      cur(ca, th.cur, 'A'); cur(cb, th.cur2, 'B');
      if (ca !== null && cb !== null) {
        const dtt = Math.abs(cb - ca);
        const txt = `Δt ${eng(dtt, 's', 4)} · ${eng(dtt > 0 ? 1 / dtt : NaN, 'Hz', 4)}`;
        ctx.font = `600 11px ${th.font}`;
        const tw = ctx.measureText(txt).width + 16;
        ctx.fillStyle = th.surface; ctx.fillRect(W - tw - 10, 4, tw, 20); ctx.strokeStyle = th.rule; ctx.strokeRect(W - tw - 10 + 0.5, 4.5, tw, 20);
        ctx.fillStyle = th.text; ctx.textAlign = 'left'; ctx.fillText(txt, W - tw - 2, 14.5);
      }
      // the trigger point: while armed, and on the window a Single trigger holds
      if ((logicTrigger.peek().mode !== 'off' || logicView.peek().end !== null) && lastTrig.current > -Infinity) {
        const x = Math.round(X(lastTrig.current)) + 0.5;
        ctx.fillStyle = th.cur; ctx.beginPath(); ctx.moveTo(x - 5, 0); ctx.lineTo(x + 5, 0); ctx.lineTo(x, 7); ctx.closePath(); ctx.fill();
      }
    };
    // mouse: click = cursor A, shift-click = B, wheel = zoom, drag = pan, double-click = follow live
    let drag: { x: number; end: number; moved: boolean } | null = null;
    const tAt = (x: number) => { const r = c.getBoundingClientRect(), { span, start } = window_(); return start + ((x - r.left - nameW.current) / (r.width - nameW.current - 8)) * span; };
    const down = (e: MouseEvent) => { drag = { x: e.clientX, end: window_().end, moved: false }; };
    const move = (e: MouseEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 3) drag.moved = true;
      if (drag.moved) { const r = c.getBoundingClientRect(), { span } = window_(); logicView.value = { span: logicView.peek().span ?? span, end: drag.end - (dx / (r.width - nameW.current - 8)) * span }; }
    };
    const up = (e: MouseEvent) => {
      if (drag && !drag.moved) {
        const r = c.getBoundingClientRect();
        if (e.clientX - r.left > nameW.current) { const t = tAt(e.clientX); if (e.shiftKey) cursors.current.b = t; else cursors.current.a = t; dirty = true; force(n => n + 1); }
      }
      drag = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { span, end } = window_();
      const t = tAt(e.clientX), f = Math.exp(e.deltaY * 0.0015), ns = Math.max(1e-15, span * f);
      const newEnd = t + (end - t) * (ns / span);
      logicView.value = { span: ns, end: logicView.peek().end === null && f < 1 && Math.abs(newEnd - S.time.peek()) < span * 0.02 ? null : newEnd };
    };
    const dbl = () => { logicView.value = { span: null, end: null }; lastTrig.current = -Infinity; };
    c.addEventListener('mousedown', down); window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    c.addEventListener('wheel', wheel, { passive: false }); c.addEventListener('dblclick', dbl);
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); un();
      c.removeEventListener('mousedown', down); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      c.removeEventListener('wheel', wheel); c.removeEventListener('dblclick', dbl);
    };
  }, []);

  const d = digital.value;
  const tg = logicTrigger.value;
  const lv = logicView.value;
  const btn = 'background:none;border:1px solid var(--rule);border-radius:2px;color:var(--text);font:500 12px var(--font-sans);padding:3px 10px;cursor:pointer;white-space:nowrap';
  const sel = 'background:var(--surface);border:1px solid var(--rule);border-radius:2px;color:var(--text);font:500 12px var(--font-sans);padding:2px 6px';
  const zoom = (f: number) => { const span = (lv.span ?? S.traces.peek().window) * f; logicView.value = { span, end: lv.end }; };
  return (
    <div ref={host} class={'bs-logic ' + (props.class || '')} style="position:relative;display:flex;flex-direction:column;width:100%;height:100%;min-height:0;background:var(--scope-bg);font-family:var(--font-sans);color:var(--text)">
      <div style="display:flex;align-items:center;gap:8px;height:34px;padding:0 8px;flex:0 0 auto;border-bottom:1px solid var(--rule);flex-wrap:nowrap;overflow:hidden">
        <button style={btn} title="Follow the live time (double-click the plot)" aria-pressed={lv.end === null} onClick={() => { logicView.value = { span: lv.span, end: lv.end === null ? S.time.peek() : null }; }}>{lv.end === null ? 'Live' : 'Hold'}</button>
        <button style={btn} aria-label="Zoom in" onClick={() => zoom(0.5)}>+</button>
        <button style={btn} aria-label="Zoom out" onClick={() => zoom(2)}>−</button>
        <select style={sel} aria-label="Bus format" value={fmt} onChange={e => setFmt((e.target as HTMLSelectElement).value as any)}>
          <option value="hex">Hex</option><option value="dec">Dec</option><option value="bin">Bin</option>
        </select>
        <span style="color:var(--muted);font-size:12px;margin-left:8px">Trigger</span>
        <select style={sel} aria-label="Trigger mode" value={tg.mode} onChange={e => { logicTrigger.value = { ...tg, mode: (e.target as HTMLSelectElement).value as TrigMode }; }}>
          <option value="off">Off</option><option value="normal">Normal</option><option value="single">Single</option>
        </select>
        <select style={sel} aria-label="Trigger signal" value={tg.trace} onChange={e => { logicTrigger.value = { ...tg, trace: (e.target as HTMLSelectElement).value }; }}>
          <option value="">Signal</option>
          {d.traces.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
        </select>
        <select style={sel} aria-label="Trigger condition" value={/^=/.test(tg.cond) ? '=' : tg.cond} onChange={e => { const v = (e.target as HTMLSelectElement).value; logicTrigger.value = { ...tg, cond: v === '=' ? '=0' : v }; }}>
          <option value="rise">Rising edge</option><option value="fall">Falling edge</option><option value="any">Any change</option><option value="=">Value =</option>
        </select>
        {/^=/.test(tg.cond) && <input style={sel + ';width:64px'} aria-label="Trigger value" value={tg.cond.slice(1)} onInput={e => { logicTrigger.value = { ...tg, cond: '=' + (e.target as HTMLInputElement).value }; }} />}
        <button style={btn} onClick={() => { cursors.current = { a: null, b: null }; force(n => n + 1); }}>Clear cursors</button>
        <span style="margin-left:auto;color:var(--muted);font-size:12px;white-space:nowrap">{d.source === 'engine' ? 'engine channels' : d.source === 'threshold' ? 'thresholded outputs' : ''}</span>
      </div>
      <canvas ref={cv} style="display:block;flex:1 1 auto;min-height:0" aria-label="Logic analyzer" />
    </div>
  );
}

export type { DigitalTrace };
