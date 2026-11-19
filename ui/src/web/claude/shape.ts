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
