// Console: log() output from ctrl blocks and script errors, with timestamps.
import { consoleLog } from '@/state/ui';
import { diags, doc, selection, type Diag } from '@/shell/adapters';
import { VirtualList } from '@/panels/library/VirtualList';
import { sendConsoleText } from '@/state/sim';
import { signal } from '@preact/signals';

const existing = (ids: string[]) => ids.filter(id => doc.value.parts.some(p => p.id === id));
import { eng } from '@/shell/format';

const fmt = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour12: false });

type Row = { log: (typeof consoleLog.value)[number] } | { err: Diag };

/** USB-UART bridges in the document (chip, variant usb_uart): the Console is their USB side. */
const bridgeIds = () => doc.value.parts.filter(p => p.type === 'chip' && p.variant === 'usb_uart').map(p => p.id);
const target = signal('');
const draft = signal('');

/** Input line under the Console: what you type is sent to the bridge, which puts it on its TXD (to the MCU's RX). */
function SendBar({ ids }: { ids: string[] }) {
  const to = ids.includes(target.value) ? target.value : ids[0];
  const send = () => { const t = draft.value; if (!t) return; sendConsoleText(to, t); draft.value = ''; };
  return (
    <form class="con-send" onSubmit={e => { e.preventDefault(); send(); }}>
      {ids.length > 1
        ? <select class="input" aria-label="Send to" value={to} onChange={e => { target.value = (e.currentTarget as HTMLSelectElement).value; }}>{ids.map(id => <option key={id} value={id}>{id}</option>)}</select>
        : <span class="con-to">{to}</span>}
      <input class="input" aria-label={`Text to send through ${to}`} placeholder={`Type text for ${to} to send on TXD; Enter sends it with its line ending`} spellcheck={false}
        value={draft.value} onInput={e => { draft.value = (e.currentTarget as HTMLInputElement).value; }} />
      <button class="btn2" type="submit" disabled={!draft.value}>Send</button>
    </form>
  );
}

export function Console() {
  const ids = bridgeIds();
  const list = <ConsoleList bridges={ids.length > 0} />;
  if (!ids.length) return list;
  return <div class="con-wrap"><div class="con-body">{list}</div><SendBar ids={ids} /></div>;
}

function ConsoleList({ bridges }: { bridges: boolean }) {
  const logs = consoleLog.value;
  const scriptErrs = diags.value.filter(d => d.code === 'E_SCRIPT');
  if (!logs.length && !scriptErrs.length) return <div class="empty pad">{bridges ? 'Console is empty. Text the MCU sends to a USB-UART bridge appears here; type below to send text to it.' : 'Console is empty. log("…") calls in ctrl block code, MCU print lines, text received by a USB-UART bridge and script errors appear here.'}</div>;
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
