// Release body -> a short list of plain-text items for the mail. No dependencies.
const MAX_LEN = 130;

export function stripMarkdown(s) {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// A long bullet ("Label: a paragraph") becomes its label; else its first sentence; else cut at a word.
export function shorten(t) {
  if (t.length <= MAX_LEN) return t;
  const c = t.indexOf(': ');
  if (c >= 4 && c <= 80) return t.slice(0, c).replace(/[.:]+$/, '');
  const m = /^(.{20,}?[.!?])(\s|$)/.exec(t);
  if (m && m[1].length <= MAX_LEN) return m[1];
  const cut = t.slice(0, MAX_LEN - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[\s,;:]+$/, '') + '…';
}

function bullets(lines) {
  const out = [];
  let cur = null, started = false;
  for (const raw of lines) {
    if (/^#{1,6}\s/.test(raw) && started) break;     // the next heading ends the list
    const b = /^(\s*)[-*+]\s+(.*)$/.exec(raw);
    if (b && b[1].length < 2) { cur = b[2]; out.push(cur); started = true; out[out.length - 1] = cur; continue; }
    if (started && /^\s+\S/.test(raw) && out.length) out[out.length - 1] += ' ' + raw.trim();   // wrapped or nested line
  }
  return out;
}

export function parseNotes(body, max = 6) {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const h = lines.findIndex(l => /^#{1,6}\s/.test(l));
  let raw = h >= 0 ? bullets(lines.slice(h + 1)) : [];
  if (!raw.length) raw = bullets(lines);               // no heading, or no bullets under it: the first list anywhere
  const items = raw.map(stripMarkdown).filter(Boolean).map(shorten).slice(0, max);
  return items.length ? items : ['See the full notes on GitHub.'];
}
