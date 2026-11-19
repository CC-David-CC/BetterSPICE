// Connect Claude (web app): turns what the in-page agent dispatcher answers into an MCP tool result, and decides which
// arguments a tool call may carry. Pure, so ui/tests/web-claude.test.mjs runs it in node.
export type Json = any;
export interface McpResult { content: Json[]; isError?: boolean }

/** Most characters of text in one result (the desktop MCP server's limit). */
export const MAX_TEXT = 200_000;
/** A screenshot bigger than this is not sent: one message from the tab to the relay may not pass 1 MB. */
export const MAX_IMAGE_B64 = 700_000;

const text = (t: string): Json => ({ type: 'text', text: t });
export const errorResult = (message: string): McpResult => ({ content: [text(message)], isError: true });

/** An answer of the dispatcher ({ result } or { error }) as an MCP tool result. */
export function toMcpResult(tool: string, r: { result?: Json; error?: { message?: string; data?: Json } }): McpResult {
  if (r.error) {
    let t = String(r.error.message || 'The tool failed.');
    if (r.error.data !== undefined && r.error.data !== null) { try { t += '\n' + JSON.stringify(r.error.data).slice(0, 4000); } catch { /* not printable */ } }
    return errorResult(t);
  }
  const v = r.result ?? null;
  if (tool === 'screenshot' && v && typeof v.png === 'string') {
    const b64 = v.png.includes('base64,') ? v.png.split('base64,')[1] : v.png;
    if (b64.length > MAX_IMAGE_B64) return errorResult(`The screenshot is too large to send (${Math.round(b64.length / 1024)} kB). Zoom in on a part of the circuit with view_focus and try again.`);
    return { content: [{ type: 'image', data: b64, mimeType: 'image/png' }, text('screenshot (web app)')] };
  }
  let s = JSON.stringify(v);
  if (s === undefined) s = 'null';
  if (s.length <= MAX_TEXT) return { content: [text(s)] };
  if (Array.isArray(v)) {
    let lo = 0, hi = v.length;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (JSON.stringify(v.slice(0, mid)).length <= MAX_TEXT) lo = mid; else hi = mid - 1; }
    return { content: [text(JSON.stringify(v.slice(0, lo))), text(`Showing the first ${lo} of ${v.length} items (the full list is too large for one result). Narrow it with the filters of the tool or page with offset and limit.`)] };
  }
  const size = s.length;
  return { content: [text(JSON.stringify({ truncated: true, bytes: size, note: `The ${tool} result is ${size} characters, more than one result holds. partial is its first part. Use get_waveform with maxPoints, from and to, or narrower arguments.`, partial: s.slice(0, MAX_TEXT - 1000) }))] };
}

/** Most work one call may ask of the tab. A run past these is refused before it starts, with the number to use instead. */
export const LIMITS = { tranPoints: 400_000, acPoints: 20_000, dcPoints: 100_000, tolRuns: 300, opsPerApply: 400, requestJson: 200_000 };
/** Tools that open a circuit in a new tab, and how many new tabs, and how many queued calls, one pairing allows. */
export const TAB_OPEN_TOOLS = ['open_circuit', 'open_example', 'import_file'];
export const MAX_NEW_TABS = 8;
export const MAX_QUEUED = 4;

const SI: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, meg: 1e6, g: 1e9, t: 1e12 };
/** A number as an analysis parameter reads it: 12, "1e-6", "10m", "4.7k". NaN when it is none. */
export const si = (v: unknown): number => {
  if (typeof v === 'number') return v;
  const m = /^\s*([-+]?[0-9.]+(?:e[-+]?\d+)?)\s*(meg|[fpnumkgt])?/i.exec(String(v));
  return m ? parseFloat(m[1]) * (m[2] ? SI[m[2].toLowerCase()] : 1) : NaN;
};

/** The work an analysis call asks for, or an Error with a sentence. Only what the call names: a missing stop or step is bounded where the run is made (bridge.ts). */
export function checkWork(tool: string, a: Json): void {
  if (tool === 'simulate' || tool === 'run_analysis' || tool === 'tolerance' || tool === 'temp_sweep') {
    const an = String(a.analysis ?? (tool === 'simulate' ? 'op' : 'tran')).toLowerCase();
    if (an === 'tran' && a.stop !== undefined && a.maxStep !== undefined) {
      const n = si(a.stop) / si(a.maxStep);
      if (Math.round(n) > LIMITS.tranPoints) throw new Error(`stop / maxStep is ${Math.round(n)} steps. The web app allows ${LIMITS.tranPoints}. Use a larger maxStep or a shorter stop.`);
    }
    if (a.ptsPerDec !== undefined) {
      const dec = Math.max(1, Math.log10(si(a.fStop ?? 1e6) / si(a.fStart ?? 1)));
      if (!(si(a.ptsPerDec) * dec <= LIMITS.acPoints)) throw new Error(`That is more than ${LIMITS.acPoints} frequency points, which is the most the web app runs. Use a smaller ptsPerDec or a narrower band.`);
    }
    if (an === 'dc' && a.step !== undefined && a.start !== undefined && a.stop !== undefined) {
      const n = Math.abs((si(a.stop) - si(a.start)) / si(a.step));
      if (Math.round(n) > LIMITS.dcPoints) throw new Error(`The DC sweep has ${Math.round(n)} points. The web app allows ${LIMITS.dcPoints}. Use a larger step.`);
    }
    if (tool === 'tolerance' && si(a.runs ?? 200) > LIMITS.tolRuns) throw new Error(`runs is limited to ${LIMITS.tolRuns} in the web app.`);
  }
  if (tool === 'apply' && Array.isArray(a.ops) && a.ops.length > LIMITS.opsPerApply) throw new Error(`apply takes at most ${LIMITS.opsPerApply} ops at a time. Send them in several calls.`);
}

/** Arguments the browser build refuses: it has no files to read. */
export const ARG_REFUSED: Record<string, string> = {
  open_circuit: 'path',
  import_file: 'path',
};

/** Arguments as the dispatcher gets them: a plain object, no `author` (the author is always Claude), no file paths. Throws an Error with a sentence. */
export function cleanArgs(tool: string, args: unknown): Json {
  if (args === undefined || args === null) return {};
  if (typeof args !== 'object' || Array.isArray(args)) throw new Error('The tool arguments must be an object.');
  const a: Json = { ...(args as Json) };
  delete a.author;
  const bad = ARG_REFUSED[tool];
  if (bad && a[bad] !== undefined) throw new Error(`${tool}: this is the web app, which has no files to read. Do not pass \`${bad}\`: give the circuit as \`json\`.`);
  let size = 0;
  try { size = JSON.stringify(a).length; } catch { throw new Error('The tool arguments are not JSON.'); }
  if (size > LIMITS.requestJson) throw new Error(`The arguments are ${Math.round(size / 1000)} kB. The web app takes at most ${Math.round(LIMITS.requestJson / 1000)} kB in one call.`);
  checkWork(tool, a);
  return a;
}

/** list_examples in the browser: the same filters as the desktop tool, over the examples the web app carries. */
export function filterExamples(list: { path: string; name: string; category: string; description: string }[], a: Json) {
  const q = typeof a.query === 'string' ? a.query.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const cat = typeof a.category === 'string' ? a.category.toLowerCase() : '';
  const hit = list.filter(e => (!cat || e.category.toLowerCase() === cat) && q.every((w: string) => `${e.name} ${e.category} ${e.description}`.toLowerCase().includes(w)));
  const off = Math.max(0, Math.floor(Number(a.offset) || 0));
  const lim = Math.max(1, Math.min(200, Math.floor(Number(a.limit) || 50)));
  return { total: hit.length, offset: off, examples: hit.slice(off, off + lim).map(e => ({ path: e.path, name: e.name, category: e.category, description: e.description })) };
}
