// The MCP Apps side of the page (io.modelcontextprotocol/ui, spec 2026-01-26): JSON-RPC 2.0 over postMessage with the
// host window. The page asks `ui/initialize`, says `ui/notifications/initialized`, then the host sends the tool's input
// and result. No network: every message goes to window.parent.

export const PROTOCOL = '2026-01-26';

export interface ToolResult {
  content?: { type: string; text?: string }[];
  structuredContent?: unknown;
  _meta?: Record<string, unknown>;
  isError?: boolean;
}
export interface HostContext { theme?: 'light' | 'dark'; displayMode?: string; containerDimensions?: { height?: number; maxHeight?: number } }

type Handlers = {
  onResult?: (r: ToolResult) => void;
  onInput?: (args: Record<string, unknown>) => void;
  onContext?: (c: HostContext) => void;
  onTeardown?: () => void;
};

export class HostBridge {
  private next = 1;
  private waits = new Map<number, (m: { result?: unknown; error?: { message?: string } }) => void>();
  private target: Window;
  constructor(private h: Handlers, target?: Window) {
    this.target = target ?? window.parent;
    window.addEventListener('message', e => this.onMessage(e));
  }

  private post(m: object) { this.target.postMessage({ jsonrpc: '2.0', ...m }, '*'); }

  request(method: string, params: object = {}): Promise<unknown> {
    const id = this.next++;
    return new Promise((ok, fail) => {
      this.waits.set(id, m => (m.error ? fail(new Error(m.error.message ?? 'host error')) : ok(m.result)));
      this.post({ id, method, params });
    });
  }

  notify(method: string, params: object = {}) { this.post({ method, params }); }

  private onMessage(e: MessageEvent) {
    if (e.source && e.source !== this.target) return;
    const m = e.data as { id?: number; method?: string; params?: any; result?: unknown; error?: { message?: string } } | null;
    if (!m || typeof m !== 'object') return;
    if (m.method === undefined && typeof m.id === 'number') {
      const w = this.waits.get(m.id);
      if (w) { this.waits.delete(m.id); w(m); }
      return;
    }
    switch (m.method) {
      case 'ui/notifications/tool-input': this.h.onInput?.(m.params?.arguments ?? {}); break;
      case 'ui/notifications/tool-result': this.h.onResult?.(m.params ?? {}); break;
      case 'ui/notifications/host-context-changed': this.h.onContext?.(m.params ?? {}); break;
      case 'ui/resource-teardown': this.h.onTeardown?.(); if (m.id !== undefined) this.post({ id: m.id, result: {} }); break;
      case 'ping': if (m.id !== undefined) this.post({ id: m.id, result: {} }); break;
    }
  }

  /** The handshake. Resolves with the host context (theme, size). */
  async connect(): Promise<HostContext> {
    const r = await this.request('ui/initialize', {
      protocolVersion: PROTOCOL,
      appInfo: { name: 'BetterSPICE view', version: '1' },
      appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
    }) as { hostContext?: HostContext } | undefined;
    this.notify('ui/notifications/initialized');
    return r?.hostContext ?? {};
  }

  /** Ask the server for a tool result through the host (the view's own refresh). */
  callTool(name: string, args: object = {}): Promise<ToolResult> {
    return this.request('tools/call', { name, arguments: args }) as Promise<ToolResult>;
  }

  sizeChanged(width: number, height: number) { this.notify('ui/notifications/size-changed', { width, height }); }

  requestDisplayMode(mode: 'inline' | 'fullscreen') { return this.request('ui/request-display-mode', { mode }); }
}
