// Language packs (G1): reading a pack and looking a text up in it. No DOM here (dom.ts applies it to the page).
//
// A pack is a JSON object keyed by the English text, the value is the text in the pack's language:
//   { "_language_native": "简体中文", "_language_english": "Chinese (Simplified)", "_author": "...", "_version": "1.0",
//     "File": "文件", "Missing parameter {x}.": "缺少参数 {x}。", ... }
// Keys that start with "_" describe the pack. {x} stands for a part the app fills in (a name, a number); the translation
// keeps the same {x} in its own order, or names them {1}, {2}... when the language needs another order.
// A text the pack does not have, or has empty, stays English.

export interface PackMeta { native: string; english: string; author: string; version: string; code: string }
export interface ReadPack { meta: PackMeta; texts: Map<string, string> }

/** Names of packs whose file has no _language_native / _language_english. */
const KNOWN: Record<string, [string, string]> = {
  en: ['English', 'English'], 'zh-cn': ['简体中文', 'Chinese (Simplified)'], 'zh-hans': ['简体中文', 'Chinese (Simplified)'],
  'zh-tw': ['繁體中文', 'Chinese (Traditional)'], 'zh-hant': ['繁體中文', 'Chinese (Traditional)'], ja: ['日本語', 'Japanese'],
  ko: ['한국어', 'Korean'], de: ['Deutsch', 'German'], fr: ['Français', 'French'], es: ['Español', 'Spanish'],
  it: ['Italiano', 'Italian'], pt: ['Português', 'Portuguese'], 'pt-br': ['Português (Brasil)', 'Portuguese (Brazil)'],
  ru: ['Русский', 'Russian'], uk: ['Українська', 'Ukrainian'], pl: ['Polski', 'Polish'], nl: ['Nederlands', 'Dutch'],
  sv: ['Svenska', 'Swedish'], tr: ['Türkçe', 'Turkish'], bg: ['Български', 'Bulgarian'], cs: ['Čeština', 'Czech'],
  hi: ['हिन्दी', 'Hindi'], vi: ['Tiếng Việt', 'Vietnamese'],
};

/** Collapse runs of white space and trim, the way the text inventory writes its keys. */
export const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Read a pack file's text. `id` is the file name without .json. Throws with a short reason on a bad file. */
export function readPack(id: string, text: string): ReadPack {
  let j: unknown;
  try { j = JSON.parse(text.replace(/^﻿/, '')); } catch (e) { throw new Error(`${id}.json is not valid JSON: ${(e as Error).message}`); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(`${id}.json is not a JSON object.`);
  const o = j as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string).trim() : '');
  const known = KNOWN[id.toLowerCase()] ?? KNOWN[id.toLowerCase().split('-')[0]];
  const meta: PackMeta = {
    native: str('_language_native') || known?.[0] || id,
    english: str('_language_english') || known?.[1] || id,
    author: str('_author'), version: str('_version'), code: str('_code') || id,
  };
  const texts = new Map<string, string>();
  for (const [k, v] of Object.entries(o)) {
    if (k.startsWith('_') || typeof v !== 'string') continue;
    const key = norm(k), val = v.trim();
    if (key && val) texts.set(key, val);
  }
  return { meta, texts };
}

interface Tpl { re: RegExp; out: string; dot: boolean; plural: boolean[] }
export interface Compiled { exact: Map<string, string>; byHead: Map<string, Tpl[]>; byTail: Map<string, Tpl[]>; mid: { lit: string; t: Tpl }[]; size: number }

const HEAD = 3;
const WORDS = /[A-Za-z]{2,}\s+[A-Za-z]{2,}/;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Build the lookup: exact texts in a map, texts with {x} as patterns indexed by their first or last letters. */
export function compile(texts: Map<string, string>): Compiled {
  const exact = new Map<string, string>(), byHead = new Map<string, Tpl[]>(), byTail = new Map<string, Tpl[]>(), mid: { lit: string; t: Tpl }[] = [];
  for (const [k, v] of texts) {
    if (!k.includes('{x}')) { exact.set(k, v); continue; }
    const lits = k.split('{x}');
    // a pattern made of fills and punctuation only would match any text
    if (!/[A-Za-z]{2}/.test(lits.join(''))) continue;
    // a fill right after a word is its plural ending ("{x} thread{x}"): it may be empty, and a language without
    // plurals never shows it
    const plural = lits.slice(0, -1).map((l, i) => /[a-z]$/.test(l) && /^($|[\s.,:;)·])/.test(lits[i + 1]));
    const re = new RegExp('^' + lits.map((l, i) => esc(l) + (i < plural.length ? (plural[i] ? '(.*?)' : '(.+?)') : '')).join('') + '$', 's');
    const t: Tpl = { re, out: v, dot: k.includes(' · '), plural };
    const head = lits[0], tail = lits[lits.length - 1];
    if (head.length >= HEAD) push(byHead, head.slice(0, HEAD), t);
    else if (tail.length >= HEAD) push(byTail, tail.slice(-HEAD), t);
    else if (head.length) push(byHead, head, t);
    else if (tail.length) push(byTail, tail, t);
    // fills at both ends ("{x} runs it from now on · {x}"): found by its longest inner words
    else mid.push({ lit: lits.reduce((a, b) => (b.length > a.length ? b : a)), t });
  }
  mid.sort((a, b) => b.lit.length - a.lit.length);
  return { exact, byHead, byTail, mid, size: texts.size };
}
function push(m: Map<string, Tpl[]>, k: string, t: Tpl) { const a = m.get(k); if (a) a.push(t); else m.set(k, [t]); }

function fill(t: Tpl, parts: string[], c: Compiled, depth: number): string {
  const out = t.out;
  const val = (i: number) => { const p = parts[i] ?? ''; if (t.plural[i] && /^(s|es|ies|y)?$/.test(p)) return ''; return (depth < 1 ? find(c, norm(p), depth + 1) : c.exact.get(norm(p))) ?? p; };
  let n = 0;
  return out.replace(/\{(x|[1-9])\}/g, (_, w: string) => (w === 'x' ? val(n++) : val(+w - 1)));
}

function tryTpl(list: Tpl[] | undefined, s: string, c: Compiled, depth: number): string | undefined {
  if (!list) return undefined;
  for (const t of list) {
    const m = t.re.exec(s);
    // a fill that holds a whole " · " item belongs to a line of items, not to this text
    if (m && (t.dot || !m.slice(1).some(f => f.includes(' · ')))) return fill(t, m.slice(1), c, depth);
  }
  return undefined;
}

/** The pack's text for `s` (already normalised), or undefined when the pack has none. */
export function lookup(c: Compiled, s: string): string | undefined {
  return find(c, s, 0);
}

function find(c: Compiled, s: string, depth: number): string | undefined {
  if (!s) return undefined;
  const e = c.exact.get(s);
  if (e !== undefined) return e;
  if (!/[A-Za-z]{2}/.test(s)) return undefined;
  const r = pattern(c, s, depth);
  if (r !== undefined) return r;
  // a line of "a · b · c" items: each run of items the pack has, longest first
  if (s.includes(' · ')) {
    const parts = s.split(' · '), out: string[] = [];
    let hit = false;
    for (let i = 0; i < parts.length;) {
      let j = parts.length, t: string | undefined;
      for (; j > i; j--) { const run = parts.slice(i, j).join(' · '); t = c.exact.get(run) ?? (j - i < parts.length ? pattern(c, run, depth) : undefined); if (t !== undefined) break; }
      if (t !== undefined) { out.push(t); hit = true; i = j; } else out.push(parts[i++]);
    }
    if (hit) return out.join(' · ');
  }
  return undefined;
}

function pattern(c: Compiled, s: string, depth: number): string | undefined {
  for (let n = Math.min(HEAD, s.length); n >= 1; n--) {
    const r = tryTpl(c.byHead.get(s.slice(0, n)), s, c, depth);
    if (r !== undefined) return r;
  }
  for (let n = Math.min(HEAD, s.length); n >= 1; n--) {
    const r = tryTpl(c.byTail.get(s.slice(-n)), s, c, depth);
    if (r !== undefined) return r;
  }
  // only when each fill is a value or a name ("3 errors", "R1 pin 2"), not English words around a short "and" or "at"
  for (const m of c.mid) {
    if (!s.includes(m.lit)) continue;
    const f = m.t.re.exec(s);
    if (f && f.slice(1).every(x => (m.t.dot && x.includes(' · ')) || c.exact.has(norm(x)) || !WORDS.test(x))) { const r = tryTpl([m.t], s, c, depth); if (r !== undefined) return r; }
  }
  return undefined;
}

/** Translate a text as it sits in the page: keeps its leading and trailing blanks. Undefined when unchanged. */
export function translate(c: Compiled, raw: string): string | undefined {
  const s = norm(raw);
  const r = lookup(c, s);
  if (r === undefined || r === s) return undefined;
  const lead = /^\s*/.exec(raw)![0], trail = /\s*$/.exec(raw)![0];
  return lead + r + trail;
}

/** How many of the baseline's texts the pack has. */
export function coverage(texts: Map<string, string>, baseline: Iterable<string>): { done: number; total: number } {
  let done = 0, total = 0;
  for (const k of baseline) { total++; if (texts.has(norm(k))) done++; }
  return { done, total };
}
