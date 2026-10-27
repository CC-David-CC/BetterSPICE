// Console: log() output from ctrl blocks and script errors, with timestamps.
import { consoleLog } from '@/state/ui';
import { diags, doc, selection, type Diag } from '@/shell/adapters';
import { VirtualList } from '@/panels/library/VirtualList';

const existing = (ids: string[]) => ids.filter(id => doc.value.parts.some(p => p.id === id));
import { eng } from '@/shell/format';

const fmt = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour12: false });

type Row = { log: (typeof consoleLog.value)[number] } | { err: Diag };

export function Console() {
  const logs = consoleLog.value;
  const scriptErrs = diags.value.filter(d => d.code === 'E_SCRIPT');
  if (!logs.length && !scriptErrs.length) return <div class="empty pad">Console is empty. log("…") calls in ctrl block code and script errors appear here.</div>;
  // virtualised and following the end while scrolled to the bottom: 5000 plain rows re-rendered per line froze the UI,
  // and a scroll keyed on the length stopped following once the log reached its cap
  const rows: Row[] = [...logs.map(log => ({ log })), ...scriptErrs.map(err => ({ err }))];
  return (
    <VirtualList items={rows} rowHeight={22} class="console" label="Console" stickToEnd render={r => 'log' in r ? (
      <div class={'con-row' + (r.log.level === 'error' ? ' err' : '')} onClick={() => { const here = existing([r.log.part]); if (here.length) selection.value = here; }}>
        <span class="ctime">{fmt(r.log.time)}</span>
        <span class="csim">{r.log.simTime != null ? 't = ' + eng(r.log.simTime, 's') : ''}</span>
        <span class="cpart">{r.log.part}</span>
        <span class="cmsg">{r.log.text}</span>
      </div>
    ) : (
      <div class="con-row err" onClick={() => { const here = existing(r.err.parts.slice(0, 1)); if (here.length) selection.value = here; }}>
        <span class="ctime">now</span><span class="csim">{r.err.time != null ? 't = ' + eng(r.err.time, 's') : ''}</span>
        <span class="cpart">{r.err.parts[0] ?? ''}</span><span class="cmsg">{r.err.message}</span>
      </div>
    )} />
  );
}
