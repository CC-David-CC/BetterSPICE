// Console: log() output from ctrl blocks and script errors, with timestamps.
import { useEffect, useRef } from 'preact/hooks';
import { consoleLog } from '@/state/ui';
import { diags, doc, selection } from '@/shell/adapters';

const existing = (ids: string[]) => ids.filter(id => doc.value.parts.some(p => p.id === id));
import { eng } from '@/shell/format';

const fmt = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour12: false });

export function Console() {
  const ref = useRef<HTMLDivElement>(null);
  const logs = consoleLog.value;
  const scriptErrs = diags.value.filter(d => d.code === 'E_SCRIPT');
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [logs.length]);
  if (!logs.length && !scriptErrs.length) return <div class="empty pad">Console is empty. log("…") calls in ctrl block code and script errors appear here.</div>;
  return (
    <div class="console" ref={ref} role="log">
      {logs.map(e => (
        <div key={e.id} class={'con-row' + (e.level === 'error' ? ' err' : '')} onClick={() => { const here = existing([e.part]); if (here.length) selection.value = here; }}>
          <span class="ctime">{fmt(e.time)}</span>
          <span class="csim">{e.simTime != null ? 't = ' + eng(e.simTime, 's') : ''}</span>
          <span class="cpart">{e.part}</span>
          <span class="cmsg">{e.text}</span>
        </div>
      ))}
      {scriptErrs.map((d, i) => (
        <div key={'d' + i} class="con-row err" onClick={() => { const here = existing(d.parts.slice(0, 1)); if (here.length) selection.value = here; }}>
          <span class="ctime">now</span><span class="csim">{d.time != null ? 't = ' + eng(d.time, 's') : ''}</span>
          <span class="cpart">{d.parts[0] ?? ''}</span><span class="cmsg">{d.message}</span>
        </div>
      ))}
    </div>
  );
}
