// Browser mode (src-tauri/src/browser.rs; manual: Install details, The installed app in your browser): the installed app serves this UI on
// http://127.0.0.1:47810/ and the page reaches the app the way the window does. The UI talks to the app only through
// window.__TAURI_INTERNALS__ (Tauri's `invoke` and the event plugin's `listen` / `unlisten`); here those go over the
// app's local server instead, so every other module runs unchanged and isDesktop() is true:
//   invoke(cmd, args)       -> POST /ipc/<cmd> (JSON args; the reply is JSON, or an ArrayBuffer for raw replies)
//   listen / unlisten       -> one EventSource on /events, dispatched here
// Imported first in main.tsx, before any module asks isDesktop().
//
// The token comes once in the launch URL (?bs=...), is kept in this origin's storage (a bookmark keeps working while
// the app runs in browser mode) and is removed from the address bar.

const KEY = 'bs.browserToken';

interface BrowserMode { token: string; origin: string }

/** Set when this page runs in browser mode. */
export function browserMode(): BrowserMode | null {
  return (typeof window !== 'undefined' && (window as any).__BS_BROWSER__) || null;
}

/** True in browser mode (the installed app, in a browser tab). */
export function isBrowserMode(): boolean {
  return !!browserMode();
}

/** The native live engine's base address in browser mode (live_native.rs behind /bslive/<token>/). */
export function browserLiveBase(): string | null {
  const b = browserMode();
  return b ? `${b.origin}/bslive/${b.token}/` : null;
}

function install(): void {
  if (typeof window === 'undefined' || (window as any).__TAURI_INTERNALS__) return;
  if (location.protocol !== 'http:' || !/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return;
  const url = new URL(location.href);
  let token = url.searchParams.get('bs');
  if (token) {
    try { localStorage.setItem(KEY, token); } catch { /* storage blocked: this load still works */ }
    url.searchParams.delete('bs');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } else {
    try { token = localStorage.getItem(KEY); } catch { token = null; }
  }
  if (!token || !/^[0-9a-f]{32,}$/i.test(token)) return;
  const tok = token;

  const callbacks = new Map<number, (x: unknown) => void>();
  let nextCallback = 1;
  const listeners = new Map<number, { event: string; handler: number }>();
  let nextListener = 1;
  let source: EventSource | null = null;
  const deliver = (event: string, payload: unknown) => {
    for (const [id, l] of listeners) if (l.event === event) callbacks.get(l.handler)?.({ event, id, payload });
  };
  const events = () => {
    if (source) return;
    // EventSource reconnects by itself (a reload of the app's side, a sleep); the open stream also tells the app this
    // tab is open (it quits a while after the last tab closes)
    source = new EventSource(`/events?t=${encodeURIComponent(tok)}`);
    source.onmessage = m => {
      try { const { event, payload } = JSON.parse(m.data); deliver(event, payload); } catch { /* not ours */ }
    };
  };

  const lost = (cmd: string, e: unknown) =>
    `"${cmd}" did not reach BetterSPICE (${e instanceof Error ? e.message : String(e)}). The app that serves this page has stopped: start BetterSPICE in browser mode again (View > Open in browser, or betterspice --browser), then reload this page.`;

  (window as any).__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback(cb?: (x: unknown) => void, once = false): number {
      const id = nextCallback++;
      callbacks.set(id, x => { if (once) callbacks.delete(id); cb?.(x); });
      return id;
    },
    unregisterCallback(id: number) { callbacks.delete(id); },
    convertFileSrc(path: string) { return path; },
    async invoke(cmd: string, args: any = {}, options?: { headers?: Record<string, string> }): Promise<unknown> {
      if (cmd === 'plugin:event|listen') {
        const id = nextListener++;
        listeners.set(id, { event: args.event, handler: args.handler });
        events();
        return id;
      }
      if (cmd === 'plugin:event|unlisten') { listeners.delete(args.eventId); return null; }
      if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_to') { deliver(args.event, args.payload); return null; }
      const raw = args instanceof ArrayBuffer || ArrayBuffer.isView(args);
      let r: Response;
      try {
        r = await fetch(`/ipc/${encodeURIComponent(cmd)}`, {
          method: 'POST',
          headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', 'X-BS-Token': tok, ...(options?.headers ?? {}) },
          body: raw ? (args as BodyInit) : JSON.stringify(args ?? {}),
        });
      } catch (e) {
        throw lost(cmd, e);
      }
      const type = r.headers.get('content-type') ?? '';
      // the command's own rejection comes as 200 with X-BS-Error (src-tauri/src/browser.rs)
      if (r.ok && r.headers.has('x-bs-error')) throw await r.json();
      if (r.ok) return type.includes('octet-stream') ? r.arrayBuffer() : r.json();
      if (r.status === 403) throw `BetterSPICE refused "${cmd}": this page's key is not the app's. Open the page again from the app (View > Open in browser).`;
      let err: unknown;
      try { err = type.includes('json') ? await r.json() : await r.text(); } catch { err = `"${cmd}" failed (${r.status})`; }
      throw err;
    },
  };
  (window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener(_event: string, id: number) { listeners.delete(id); } };
  (window as any).__BS_BROWSER__ = { token: tok, origin: location.origin } satisfies BrowserMode;
  document.documentElement.dataset.browserMode = '1';
}

install();
