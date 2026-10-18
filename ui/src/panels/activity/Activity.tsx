// Activity panel: every edit and run with author (user / ai:<name>), time and summary. Click highlights parts.
import { useEffect, useRef } from 'preact/hooks';
import { activity } from '@/state/ui';
import { selection, editor } from '@/shell/adapters';

const fmt = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour12: false });

export function Activity() {
  const ref = useRef<HTMLDivElement>(null);
  const list = activity.value;
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [list.length]);
  if (!list.length) return <div class="empty pad">Nothing yet. Every edit and run, by you or an AI agent, is listed here.</div>;
  return (
    <div class="act-list" ref={ref} role="list">
      {list.map(e => {
        const ai = e.author.startsWith('ai:');
        return (
          <button key={e.id} class="act-row" onClick={() => { editor.highlight(e.partIds); if (e.partIds.length) { selection.value = e.partIds.slice(0, 1); editor.focus(e.partIds); } }}>
            <span class="atime">{fmt(e.time)}</span>
            <span class={'awho' + (ai ? ' ai' : '')}>{ai ? e.author.slice(3) : 'you'}</span>
            <span class="asum">{e.summary}</span>
            {e.partIds.length > 0 && <span class="aparts">{e.partIds.join(', ')}</span>}
          </button>
        );
      })}
    </div>
  );
}
