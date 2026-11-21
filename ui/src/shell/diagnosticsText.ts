// The text of Help > Report a problem, with no imports so it can be tested alone (diagnostics.ts collects the facts).
export const ISSUES_URL = 'https://github.com/arwidcool/BetterSPICE/issues/new';
/** Longest query string the issue page is sent: GitHub refuses addresses past about 8 kB. */
export const MAX_URL = 7000;
export const LOG_LINES = 200;

export interface DiagFacts {
  version: string; commit: string; build: string; os: string; engine: string; ngspice: string; webview: string; tauri: string;
  userAgent: string; desktop: boolean; gpu: string; memory: string; parts: number; sheets: number; log: string;
}

/** The part list the user may tick in: name, type, model variant and short parameters. No wires, labels, positions or file path. */
export function partList(doc: { parts: { id?: string; type?: string; variant?: string; p?: Record<string, unknown> }[] }): string {
  return doc.parts.map(p => {
    const ps = Object.entries(p.p ?? {}).filter(([, v]) => (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 40))).map(([k, v]) => `${k}=${v}`);
    return [p.id ?? '?', p.type ?? '', p.variant ?? '', ...ps].filter(Boolean).join(' ');
  }).join('\n');
}

export function buildDiagnostics(f: DiagFacts, o: { withParts: boolean; partsText?: string; withLog?: boolean }): string {
  const withLog = o.withLog !== false;
  const L = [
    '### BetterSPICE diagnostics',
    `- Version: ${f.version}${f.commit ? ` (commit ${f.commit})` : ''}`,
    `- Build: ${f.build}`,
    `- System: ${f.os}`,
    `- Engine: ${f.engine}`,
    `- ngspice: ${f.ngspice}`,
  ];
  if (f.webview) L.push(`- WebView: ${f.webview}`);
  if (f.tauri) L.push(`- Tauri: ${f.tauri}`);
  L.push(`- Browser agent: ${f.userAgent}`, `- Graphics: ${f.gpu}`, `- Memory: ${f.memory}`,
    `- Open circuit: ${f.parts} part${f.parts === 1 ? '' : 's'}${f.sheets ? `, ${f.sheets} sheet${f.sheets === 1 ? '' : 's'}` : ''} (no circuit content is included)`);
  if (o.withParts) L.push('', '### Parts of the open circuit', '```', o.partsText || '(none)', '```');
  if (withLog) L.push('', `### Log (last ${LOG_LINES} lines)`, '```', f.log || (f.desktop ? '(the log is empty)' : '(the log belongs to the desktop app. In a browser tab the errors are in the console, F12)'), '```');
  return L.join('\n');
}

/** The query of the new-issue address with the text prefilled, or null when it would be too long (then: paste it). */
export function issueQuery(text: string): string | null {
  const q = `body=${encodeURIComponent(['**What happened?**', '', '', '**Diagnostics**', '', text].join('\n'))}`;
  return q.length > MAX_URL ? null : q;
}
export const plainIssueUrl = (): string => ISSUES_URL;
