// Help > Report a problem > Send: the report the user sees in the dialog, as the JSON that goes to the report Worker
// (web/report/worker.js), and the one function that sends it. No imports from the app, so it can be tested alone.
// Nothing here runs unless the user presses Send; the preview text names every field and attachment of the body.

/** The report Worker (docs/REPORTS.md). */
export const REPORT_URL = 'https://report.bspicesim.com';
/** The Worker's limits (web/report/worker.js LIMITS): the dialog checks them first, so a refusal is rare. */
export const LIMITS = { description: 20000, contact: 200, circuit: 1000000, screenshot: 1400000, diagnostics: 200000 };

export interface Attachment { name: string; text: string }
export interface Picture { type: 'image/png' | 'image/jpeg'; data: string; width: number; height: number }
export interface ReportInput {
  description: string; version: string; build: string; os: string; diagnostics: string;
  contact?: string | null; circuit?: Attachment | null; screenshot?: Picture | null;
}
export interface ReportBody {
  v: 1; description: string; version: string; build: string; os: string; diagnostics: string;
  contact?: string; circuit?: { name: string; text: string }; screenshot?: { type: string; data: string };
}

/** The JSON body: optional items only when they are given. */
export function reportBody(r: ReportInput): ReportBody {
  const b: ReportBody = { v: 1, description: r.description.trim(), version: r.version || 'unknown', build: r.build || 'unknown', os: r.os || 'unknown', diagnostics: r.diagnostics };
  const c = (r.contact ?? '').trim();
  if (c) b.contact = c;
  if (r.circuit) b.circuit = { name: r.circuit.name, text: r.circuit.text };
  if (r.screenshot) b.screenshot = { type: r.screenshot.type, data: r.screenshot.data };
  return b;
}

const kb = (n: number) => (n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1048576).toFixed(2)} MB`);
/** Bytes of a base64 text once decoded. */
export const b64Bytes = (d: string) => Math.floor((d.length * 3) / 4) - (d.endsWith('==') ? 2 : d.endsWith('=') ? 1 : 0);

/** What the dialog shows under "This is what will be sent": every field of the body, in words. */
export function reportPreview(b: ReportBody, shot?: { width: number; height: number } | null): string {
  const L = [
    'What happened:',
    b.description || '(not written yet)',
    '',
    `Version: ${b.version}`,
    `Build: ${b.build}`,
    `System: ${b.os}`,
    `Contact address: ${b.contact ?? 'none'}`,
    `Circuit file: ${b.circuit ? `${b.circuit.name} (${kb(new TextEncoder().encode(b.circuit.text).length)})` : 'not attached'}`,
    `Screenshot: ${b.screenshot ? `${b.screenshot.type === 'image/png' ? 'PNG' : 'JPEG'}${shot ? ` ${shot.width} x ${shot.height} px` : ''}, ${kb(b64Bytes(b.screenshot.data))} (shown below)` : 'not attached'}`,
    '',
    'Diagnostics:',
    b.diagnostics,
  ];
  return L.join('\n');
}

/** Why the report cannot be sent yet, or null when it can. */
export function reportProblem(b: ReportBody): string | null {
  if (!b.description) return 'Write what happened first.';
  if (b.description.length > LIMITS.description) return `The description is longer than ${LIMITS.description} characters.`;
  if (b.contact && (b.contact.length > LIMITS.contact || /[\r\n]/.test(b.contact))) return `The contact address is longer than ${LIMITS.contact} characters.`;
  if (b.circuit && b.circuit.text.length > LIMITS.circuit) return 'The circuit is bigger than 1 MB. Leave it out, or attach it to a GitHub issue.';
  if (b.screenshot && b.screenshot.data.length > LIMITS.screenshot) return 'The screenshot is too big to send. Leave it out.';
  if (b.diagnostics.length > LIMITS.diagnostics) return 'The diagnostics are too long. Leave out the log.';
  return null;
}

export type SendResult = { ok: true; id: string } | { ok: false; message: string };

/** The Worker's answer (HTTP status and text) as a result the dialog shows. */
export function readAnswer(status: number, text: string): SendResult {
  let j: { id?: unknown; error?: { message?: unknown } } | null = null;
  try { j = JSON.parse(text); } catch { j = null; }
  if (status === 201 && j && typeof j.id === 'string') return { ok: true, id: j.id };
  const msg = j && j.error && typeof j.error.message === 'string' ? j.error.message : `The report service answered ${status}.`;
  return { ok: false, message: msg };
}

/** The address reports go to: REPORT_URL, or a loopback test Worker named in localStorage bs.reportUrl (tests only). */
export function reportUrl(stored: string | null): string {
  if (stored && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(stored)) return stored.replace(/\/$/, '');
  return REPORT_URL;
}

/** Send with the page's fetch (the web app, and the desktop app opened in a browser tab). */
export async function sendWithFetch(base: string, body: ReportBody, f: typeof fetch = fetch): Promise<SendResult> {
  try {
    const r = await f(`${base}/api/report`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bspice': '1' }, body: JSON.stringify(body), credentials: 'omit', referrerPolicy: 'no-referrer' });
    return readAnswer(r.status, await r.text());
  } catch {
    return { ok: false, message: 'No answer from the report service. Check the internet connection.' };
  }
}
