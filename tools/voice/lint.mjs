// BetterSPICE copy lint: the owner's writing rules (ARS voice, 03-voice/LINT.md version 1.0 of 2 November 2026), copied
// here so the repo does not depend on the ARS folder. The rule IDs are LINT.md's. Rules that only concern ARS products
// (road legality, emissions approvals, waterproof claims) and the thousands grouping (LT93 / LT94: the app prints
// counts with toLocaleString, a change of code, not of wording) are left out.
//
//   import { lintText, lintMarkdown, lintHtml, RULES } from '../../tools/voice/lint.mjs'
//   lintText('A robust solver!')  ->  [{ id: 'LT2', match: '!', instead: '...' }, { id: 'LT22', match: 'robust', ... }]
//   node tools/voice/lint.mjs FILE_OR_FOLDER ...   (Markdown, HTML or text; exit code 1 on any hit)
//
// Text that discusses these words on purpose is wrapped in <!-- lint: off --> and <!-- lint: on --> (Markdown and HTML),
// or carries the marker `voice-lint: allow LTnn` on its source line (code).

/** [id, pattern, what to write instead]. Words and phrases ignore case; units and characters do not (kPa is not KPa). */
const TABLE = [
  // characters
  ['LT1', '\u2014', 'a comma, colon, parentheses or a full stop, never an em dash'],
  ['LT2', '(?<=[A-Za-z0-9.)\\]"\u2019\'])!(?![=\\[])(?=\\s|$|["\u201d)])', 'a full stop, no exclamation marks'],
  ['LT3', '[\\u{1F300}-\\u{1FAFF}\\u2600-\\u27BF\\u2B50\\u2705]', 'nothing: no emoji or decorative symbols'],
  ['LT4', '[\u2192\u2190\u21D2\u2713\u2714\u2717\u2718]', 'words: no typed arrows or ticks in prose'],
  // verbs
  ['LT10', '\\bdelv(e|es|ed|ing)\\b', 'say the thing'],
  // the verb only: "letters, digits and underscores" names the character
  ['LT11', '\\bunderscor(ed|ing)\\b|\\bunderscores? (the|its|our|how|that|this|a|an)\\b', 'shows, or delete'],
  ['LT12', '\\bshowcas(e|es|ed|ing)\\b', 'shows'],
  ['LT13', '\\bleverag(e|es|ed|ing)\\b', 'uses'],
  ['LT14', '\\bharness(es|ed|ing)? (the|its|our|their|this|these|every)\\b', 'uses (a test harness is fine, this flags the verb)'],
  ['LT15', '\\bseamless(ly)?\\b', 'say what needs no step'],
  ['LT16', '\\bstreamlin(e|es|ed|ing)\\b', 'say what was removed'],
  ['LT17', '\\bempower(s|ed|ing)?\\b', 'lets, or say what the reader can now do'],
  ['LT18', '\\bunlock(s|ed|ing)? (the|its|your|new|more|full|potential|power)\\b', 'say what changes, with a number'],
  ['LT19', '\\belevat(e|es|ed|ing)\\b', 'say what improves, by how much'],
  ['LT20', '\\bfacilitat(e|es|ed|ing)\\b', 'helps, allows, or the actual verb'],
  // Foster is also a name: the Foster RC network of a thermal model
  ['LT21', '\\bfoster(s|ed|ing)?\\b(?! (fit|network|model|ladder|form|stages?|stack|RC))', 'delete'],
  // adjectives and nouns
  ['LT22', '\\brobust(ly|ness)?\\b', 'the test it passed, or delete'],
  ['LT23', '\\bpowerful\\b', 'the figure'],
  ['LT24', '\\bcomprehensive\\b', 'list what is included'],
  ['LT25', '\\bcutting[- ]edge\\b', 'the date, the version or the number'],
  ['LT26', '\\bstate[- ]of[- ]the[- ]art\\b', 'the date, the version or the number'],
  ['LT27', '\\binnovative\\b', 'say what it does that the previous thing did not'],
  ['LT28', '\\bgame[- ]chang(er|ing)\\b', 'delete'],
  ['LT29', '\\brevolutionar(y|ize|ise|izes|ises)\\b', 'delete'],
  ['LT30', '\\bgroundbreaking\\b', 'delete'],
  ['LT31', '\\bworld[- ]class\\b', 'delete'],
  ['LT32', '\\bbest[- ]in[- ]class\\b', 'delete'],
  ['LT33', '\\bindustry[- ]leading\\b', 'delete'],
  ['LT34', '\\bmarket[- ]leading\\b', 'delete'],
  ['LT35', '\\bnext[- ]level\\b', 'delete'],
  ['LT36', '\\bpremium\\b', 'say what the material or the test is'],
  ['LT37', '\\bmeticulous(ly)?\\b', 'delete'],
  ['LT38', '\\bintricate\\b', 'delete or describe'],
  ['LT39', '\\bcrucial\\b', 'delete'],
  ['LT40', '\\bpivotal\\b', 'delete'],
  ['LT41', '\\bvital\\b', 'delete'],
  ['LT42', '\\bversatil(e|ity)\\b', 'list what it does'],
  ['LT43', '\\btestament\\b', 'delete'],
  // "landscape" is also a page orientation (PDF export, print): only the figure of speech is flagged
  ['LT44', '\\blandscape\\b(?! (page|paper|orientation|A4|A3|letter|format|mode))(?<!(in|to|or|and|page|paper) landscape)', 'the market, the field, the actual noun'],
  ['LT45', '\\becosystem\\b', 'the products, the parts, the actual noun'],
  ['LT46', '\\bjourney\\b', 'project, process, the actual noun'],
  ['LT47', '\\brealm\\b', 'delete'],
  ['LT48', '\\btapestry\\b', 'delete'],
  // phrases that claim
  ['LT49', '\\bboast(s|ed|ing)?\\b', 'has'],
  ['LT50', '\\bserv(es|ed|ing) as\\b', 'is'],
  ['LT51', '\\bstands as\\b', 'is'],
  ['LT52', '\\bfuture[- ]proof\\b', 'delete'],
  ['LT53', '\\bunparalleled\\b', 'delete'],
  ['LT54', '\\bmilitary[- ]grade\\b', 'the test standard and result'],
  ['LT57', '\\bplug[- ]and[- ]play\\b', 'say exactly what needs no configuration'],
  ['LT61', '\\bguarantee(d|s)?\\b', 'state what was tested'],
  ['LT62', '\\b(truly|deeply|effortlessly|notably|particularly|simply|quietly|incredibly)\\b', 'delete the adverb'],
  // phrases and sentence shapes
  // vague tails that point back instead of saying the thing (owner 5 Dec: "and it says so", "it does so")
  ['LT63', '\\b(say|says|said|saying|do|does|did|doing|tell|tells|told|show|shows|showed|note|notes|noted|mark|marks|marked|warn|warns|warned) so\\b(?! (far|much|many|that|long|often|fast|well|little))', 'say what it says or does: name the message, the place or the result, or delete'],
  ['LT70', '\\bnot (just|only|merely)\\b', 'delete the first half, keep the claim'],
  ['LT71', "\\bit[\u2019']?s not about\\b", 'state what it is about'],
  ['LT72', "\\b(it[\u2019']?s|it is) (worth noting|important to note)\\b", 'delete the lead-in'],
  ['LT73', '\\bkeep in mind\\b', 'delete the lead-in'],
  // at a sentence start: the start of a line (also after the spaces a blanked HTML tag leaves) or after . ? ! :
  ['LT74', '(?<=^\\s*|[.?!:]\\s+)(Moreover|Furthermore|Additionally|Ultimately|Overall),', 'reorder so the link is obvious'],
  ['LT75', '\\b(in summary|in conclusion|to sum up)\\b', 'delete the summary'],
  ['LT76', "\\b(in today[\u2019']?s|in an ever)[- ]", 'start with the fact'],
  ['LT77', "\\b(let[\u2019']?s (dive|break)|here[\u2019']?s the thing|think of it as|imagine a)\\b", 'do the explanation'],
  ['LT78', '\\b(experts|studies|research|industry reports?) (say|says|show|shows|suggest)\\b', 'name the source and year'],
  ['LT79', "\\bwhether you[\u2019']?re an? .{1,40} or an?\\b", 'write for one reader'],
  ['LT80', ', (ensuring|enabling|allowing|giving|providing|making) ', 'a second sentence with a fact, or delete'],
  // a list dressed as a range ("from sensors to software to support"): a real range has figures or ends the clause
  ['LT81', '\\bfrom [^\\d.,:;·]{1,30} to [^\\d.,:;·]{1,30} to \\b', 'list the items'],
  ['LT82', '\\b(certainly|absolutely|great question|i hope this helps|let me know if|as an ai)\\b', 'delete: the text is the deliverable'],
  ['LT83', "\\b(we[\u2019']?re (thrilled|excited|proud|passionate))\\b", 'state the fact'],
  ['LT84', '\\bmay potentially\\b|\\bcould potentially\\b|\\bmight possibly\\b', 'one hedge, or none'],
  ['LT85', '\\[(INSERT|TBD|TODO)[^\\]]*\\]|\\butm_[a-z]+=', 'fill it or delete it'],
  ['LT86', '\\[SPEC NEEDED[^\\]]*\\]', 'fill it: a text with this marker does not ship'],
  // units and figures
  ['LT90', '(?<![#\\w.\\-+"\'“])\\d+(\\.\\d+)?(V|mV|kV|A|mA|uA|\u00b5A|W|mW|kW|Hz|kHz|MHz|GHz|ms|us|\u00b5s|ns|ps|mm|kPa|bar|psi|rpm|Nm|kg|g|\u03a9|k\u03a9|M\u03a9|dB|dBV)\\b(?![\\w(-])', 'a space between number and unit: 5 V, 250 ms'],
  ['LT91', '\\d%(?!["\'\\w])', 'a space before percent: 30 %'],
  ['LT92', '\\d\u00b0C', 'a space before the degree Celsius: 105 \u00b0C'],
  ['LT95', '\\b\\d+(\\.\\d+)? ?(-|\u2013) ?\\d+(\\.\\d+)? ?(V|A|Hz|mm|\u00b0C|kPa|rpm)\\b', 'in prose a range uses "to" and repeats the unit: 9 V to 16 V'],
  ['LT96', '(?<=\\d ?)(VDC|VAC|Vdc|Vmax|Vmin)\\b', 'put the qualifier on the quantity: supply voltage 12 V (DC)'],
];

const caseless = id => { const n = +id.slice(2); return n >= 10 && n < 90; };
export const RULES = TABLE.map(([id, pat, instead]) => ({ id, re: new RegExp(pat, (caseless(id) ? 'gimu' : 'gmu')), instead }));

/** Every hit in one piece of plain text (already free of markup). `allow`: rule ids to skip. */
export function lintText(text, allow = []) {
  const out = [];
  for (const r of RULES) {
    if (allow.includes(r.id)) continue;
    r.re.lastIndex = 0;
    for (const m of String(text).matchAll(r.re)) out.push({ id: r.id, match: m[0].trim(), index: m.index, instead: r.instead });
  }
  return out;
}

/* ---------------------------------------------------------------- the app text rules (TX): docs/design-120/text-rules.md */

// The TX rules are the rules of the app text page (owner approved 9 Dec) that a program can check, over the text the
// inventory lists (tools/text/inventory.mjs): the UI strings of ui/src and the Rust diagnostic messages and fixes the app
// shows. The surfaces are the inventory's: button, menu, label, tooltip, toast, error, diag-message, diag-fix and so on.
// The page number of each rule is kept, so a report can say "rule 6" as the page does. The owner's choices: Analysis
// view; net, not node; reltol and Gear stay where Setup shows them; a tooltip is at most 2 sentences and 120 characters,
// a toast one sentence and 100 characters.
//   lintTx('button', 'Currents on the voltage chart (right axis)')
//     -> [{ id: 'TX5', rule: 6, match: '7 words', index: 0, instead: 'three words at most: the detail goes in the tooltip' }]

/** Words of a label (rule 6): white space separates words. */
const wordCount = s => String(s).trim().split(/\s+/).filter(Boolean).length;

/** Sentence ends in a piece of text: . ! or ? followed by white space and a capital (or the end). Decimals (1.2), versions
 *  (1.2.0), file names (.bsc), abbreviations (e.g., i.e., vs., etc., max.) and a mid-sentence ellipsis ("m, u, k... if")
 *  are not sentence ends. */
export function sentenceCount(s) {
  const t = String(s)
    .replace(/\b\d+\.\d+/g, '0')
    .replace(/\b([A-Za-z])\.([A-Za-z])\.?/g, '$1$2')
    .replace(/\b(approx|max|min|typ|nom|etc|vs|fig|ref|cf|resp|incl|al|temp)\./gi, '$1');
  return Math.max(1, [...t.matchAll(/[.!?]+(?=\s+(?=[A-Z0-9"'“‘(\[{])|\s*$)/g)].length);
}

/** The units of rule 15, longest first (the same family as LT90). */
const UNIT = 'mV|kV|V|mA|uA|µA|A|mW|kW|W|kHz|MHz|GHz|Hz|ms|us|µs|ns|ps|mm|kPa|bar|psi|rpm|Nm|kg|g|kΩ|MΩ|Ω|dBV|dB|°C|degC|S|s|%';
/** A unit right after a placeholder ("{x} V", "{x}V", "{x} %"). */
const UNIT_AFTER = new RegExp(`^\\s*(?:${UNIT})(?![A-Za-z])`);
/** A unit elsewhere in the message, after a figure or a placeholder ("1e-12 S", "37 µs", "stop at {x} V"): the message
 *  is about physical quantities, so its placeholders carry the unit too. */
const FIGURE_UNIT = new RegExp(`(?:\\{x\\}|\\d(?:\\.\\d+)?(?:e[-+]?\\d+)?)\\s*(?:${UNIT})(?![A-Za-z])`);
/** A quoted placeholder is a name the user typed ("{x}"), not a figure. */
const QUOTED = /["'“‘«]$/;

/* Short, concise, direct (owner, 11 Dec 2026): rules 16 to 20 of the page. They read the running text a user reads, not
 * the labels, names, code, formulas or units. The example circuits may stay long and explanatory (owner, 11 Dec): their
 * descriptions (examples/) and the Examples dialog (ui/src/panels/examples/) are exempt. */
export const EXAMPLES = /(^|\/)examples\/|(^|\/)(ui\/)?src\/panels\/examples\/|(^|\/)(ui\/)?src\/shell\/samples\//;
export const TERSE_SURFACES = ['tooltip', 'hint', 'body', 'prose', 'toast', 'error', 'diag-message', 'diag-fix', 'banner', 'empty-state'];
/** The surfaces with the 2 sentence and 140 character budget (tooltip and toast keep their own, rules 7 and 8). */
const BUDGET_SURFACES = ['hint', 'body', 'prose', 'error', 'diag-message', 'diag-fix', 'banner', 'empty-state'];
/** A key, a modifier chord or a mouse gesture in brackets: (F5), (Ctrl+S), (Shift+click), (Esc), (Ctrl + wheel). */
const KEY_IN_BRACKETS = /^(?:(?:Ctrl|Cmd|Shift|Alt|Option|Meta|Mod|⌘|⇧|⌥)\s*\+\s*)*(?:F\d{1,2}|Esc|Escape|Enter|Return|Tab|Space|Delete|Del|Backspace|Home|End|PgUp|PgDn|Page ?Up|Page ?Down|Insert|Ins|[A-Z0-9]|[-+=/\\.,[\]<>?`]|click|right[- ]click|double[- ]click|drag|wheel|scroll|Up|Down|Left|Right|[←→↑↓])$/i;
/** A figure with its unit in brackets: (1e-12 S), (10 kΩ), ({x} V), (25 %), (−40 °C to 125 °C). */
const FIGURE_IN_BRACKETS = new RegExp(`^(?:[-+−~≈]?\\s*(?:\\{x\\}|\\d[\\d.,]*(?:e[-+]?\\d+)?)\\s*(?:[kMGmuµnpf]?(?:${UNIT})|°C|°|dB\\w*|x|×)?(?:\\s*(?:to|-|–|…|/|,)\\s*)?)+$`);
/** A formula term in brackets: (1 − D), (Ea / k), (ppm / ppm0). */
const FORMULA_IN_BRACKETS = /^[\p{L}\p{N}_.{}²³]+(?:\s*[-+−*/^·×]\s*[\p{L}\p{N}_.{}²³]+)+$/u;
/** A reading in brackets: (I = {x}), (T = 25 °C, I = 2 A). */
const READING_IN_BRACKETS = /^[\p{L}\p{N}_.{}²³]+\s*=\s*[^,()=]+(?:,\s*[\p{L}\p{N}_.{}²³]+\s*=\s*[^,()=]+)*$/u;
/** Brackets that hold an aside: anything with a space in it. A single token stays (a unit (V), a symbol (Rds_on), a term
 *  once (reltol), a plural (s), a placeholder ({x})), and so do a key (F5), a figure with its unit (1e-12 S), a menu path
 *  (View > Grid) and notation glued to a name: V(OUT), I(RL), f(x), V(+, −). */
function bracketHits(text) {
  const out = [];
  // notation glued to a name first, innermost out, so (for example V(OUT)) is still an aside
  let t = String(text), prev;
  do { prev = t; t = t.replace(/([\p{L}\p{N}_}\]])\(([^()]*)\)/gu, (m, a) => a + '_'.repeat(m.length - a.length)); } while (t !== prev);
  for (const m of t.matchAll(/\(([^()]*)\)|\[([^[\]]*)\]/gu)) {
    const inner = (m[1] ?? m[2] ?? '').trim();
    if (!/\s/.test(inner)) continue;
    if (/[\p{L}\p{N}_}\])]$/u.test(t.slice(0, m.index))) continue;
    if (KEY_IN_BRACKETS.test(inner) || FIGURE_IN_BRACKETS.test(inner) || READING_IN_BRACKETS.test(inner) || FORMULA_IN_BRACKETS.test(inner) || /\S > \S/.test(inner)) continue;
    const shown = String(text).slice(m.index, m.index + m[0].length);
    out.push({ match: shown.length > 40 ? `${shown.slice(0, 37)}...` : shown, index: m.index });
  }
  return out;
}
/** A short default or empty note is not counted by the length budget: "Empty: 90°.", "Default: 1 V.", "0: none.". */
const NOTE = /^(?:Empty|Blank|Default|Off|None|Auto|Zero|0)\b[^.!?]{0,28}[.!?]?$/u;
/** The text a length budget counts: markup ({key:...}, <b>) out, the leading punctuation of a fragment out, and the
 *  short default or empty notes out. */
export function budgetText(t) {
  const s = String(t).replace(/<[^>]*>/g, '').replace(/\{key:[^}]*\}/g, 'K').replace(/^[\s.,;:)\]]+/, '').trim();
  return s.split(/(?<=[.!?])\s+/).filter(p => !NOTE.test(p.trim())).join(' ').trim();
}
/** Over the length budget (rule 19): more than 2 sentences or 140 characters. A third sentence is fine while the whole
 *  stays within a tooltip's 120 characters, and a tour step (ui/src/tutorial) has 3 sentences and 220 characters. */
export function overBudget(t, where = '') {
  const b = budgetText(t), n = sentenceCount(b), c = b.length;
  if (!b) return null;
  const tour = /(^|\/)(ui\/)?src\/tutorial\//.test(String(where).replace(/\\/g, '/'));
  const over = tour ? n > 3 || c > 220 : n > 3 || c > 140 || (n === 3 && c > 120);
  return over ? `${n} sentence${n === 1 ? '' : 's'}, ${c} chars` : null;
}
/** Phrases that explain how or why, or offer a fallback, instead of saying what (rule 20). Tuned on the 597 rewrites
 *  the owner approved: a phrase here is in the old texts and not in the approved ones. */
const EXPLAIN = /\bso that\b|\bwhich means\b|\b(?:this|that) means\b|\bin other words\b|\bthat is,|\bas before\b(?!\s+(?:you|it|the|they|we|a|an)\b)|\bon top of\b|\bby (?:itself|themselves)\b|\botherwise\b|\bor else\b|\bif you (?:want|wish|would like|'d like) to\b|\bbear in mind\b|\bin order to\b|\bthe reason\b|\b(?:this|that) is because\b|\bbecause of this\b|\bin that case\b|\bwhen this happens\b|\byou can\b|\bwhich is\b/giu;

/** Code the inventory lists as text (a shader, a script line): the rules of short text do not read it. */
export const looksCode = t => /#version\b|\b(?:uniform|varying|precision)\s+\w|\bvoid\s+\w+\s*\(|=>|\bfunction\s*\w*\s*\(|^\s*(?:const|let|var|import|export)\s/.test(String(t));
/** Words of running text: a name or label of fewer than 4 words keeps its brackets ("Efficiency (class D)"). */
const words = t => (String(t).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

/** A TX rule: { id, rule, surfaces (null = every surface), side ('ui' or 'rust', null = both), instead, check(text) }. */
export const TX_RULES = [
  {
    // rule 3: no chatty openers or apologies
    id: 'TX2', rule: 3, surfaces: null, side: null,
    instead: 'say what happened: no oops, sorry, please, successfully, let us or note that',
    check: t => [...t.matchAll(/\b(oops|whoops|sorry|unfortunately|please|successfully)\b|\blet['’]s\b|\bnote that\b|\bkeep in mind\b|\bit['’]s worth noting\b/giu)]
      .map(m => ({ match: m[0], index: m.index })),
  },
  {
    // rule 4: hedge once or not at all
    id: 'TX3', rule: 4, surfaces: ['toast', 'error', 'banner', 'diag-fix'], side: null,
    instead: 'one hedge or none: a fix says the step, a diagnosis the cause',
    check: t => [...t.matchAll(/\b(may|might|perhaps|probably|possibly)\b/giu)].map(m => ({ match: m[0], index: m.index })),
  },
  {
    // rule 6: one to three words on a button or a menu item
    id: 'TX5', rule: 6, surfaces: ['button', 'menu'], side: null,
    instead: 'three words at most: the detail goes in the tooltip',
    check: t => wordCount(t) > 3 ? [{ match: `${wordCount(t)} words`, index: 0 }] : [],
  },
  {
    // rule 7: a tooltip, at most 2 short sentences and under 120 characters
    id: 'TX6', rule: 7, surfaces: ['tooltip'], side: null,
    instead: 'two short sentences at most, under 120 characters: lead with what it does',
    check: t => {
      const n = sentenceCount(t), c = t.length;
      return n > 2 || c > 120 ? [{ match: `${n} sentence${n === 1 ? '' : 's'}, ${c} chars`, index: 0 }] : [];
    },
  },
  {
    // rule 8: a toast, one line, one sentence, 100 characters at most
    id: 'TX6', rule: 8, surfaces: ['toast'], side: null,
    instead: 'one sentence and one line, 100 characters at most: what happened',
    check: t => {
      const n = sentenceCount(t), c = t.length;
      return n > 1 || c > 100 ? [{ match: `${n} sentence${n === 1 ? '' : 's'}, ${c} chars`, index: 0 }] : [];
    },
  },
  {
    // rule 13: the Analysis view, not pane, panel, window or plot
    id: 'TX10', rule: 13, surfaces: null, side: null,
    instead: 'one name everywhere: the Analysis view',
    check: t => [...t.matchAll(/\bAnalysis (pane|panel|window|plot)\b/giu)].map(m => ({ match: m[0], index: m.index })),
  },
  {
    // rule 13: net, not node (the UI text only). Switch node, stiff node and thermal node are the names of a circuit
    // point and of a heat path, and node voltage is the SPICE term for a result; those stay (rule 12 covers jargon).
    id: 'TX10', rule: 13, surfaces: null, side: 'ui',
    instead: 'the owner chose net, not node; switch node, stiff node, thermal node and node voltage stay',
    check: t => {
      const keep = [...t.matchAll(/\bswitch(?:ing)? nodes?\b|\bstiff (?:switching )?nodes?\b|\bthermal nodes?\b|\bnodes? voltages?\b/giu)].map(m => [m.index, m.index + m[0].length]);
      return [...t.matchAll(/\bnodes?\b/giu)]
        .filter(m => !keep.some(([a, b]) => m.index >= a && m.index < b))
        .map(m => ({ match: m[0], index: m.index }));
    },
  },
  {
    // rule 14: name the subject, no got and no was not / were not
    id: 'TX11', rule: 14, surfaces: ['error', 'diag-message', 'diag-fix', 'toast'], side: null,
    instead: 'name the subject ("Runs must be 1 to {x}. You set {x}."); no got',
    check: t => [...t.matchAll(/\bgot\b|\b(?:was|were) not\b/giu)].map(m => ({ match: m[0], index: m.index })),
  },
  {
    // rule 15: a placeholder carries the unit the message states elsewhere
    id: 'TX12', rule: 15, surfaces: ['error', 'diag-message', 'diag-fix', 'toast'], side: null,
    instead: 'interpolate with the unit: {x} V to {x} V, not {x} to {x}',
    check: t => {
      if (!FIGURE_UNIT.test(t)) return [];
      return [...t.matchAll(/\{x\}/g)]
        .filter(m => !QUOTED.test(t.slice(0, m.index)) && !/^["'”’»]/.test(t.slice(m.index + 3)) && !UNIT_AFTER.test(t.slice(m.index + 3)))
        .map(m => ({ match: '{x}', index: m.index }));
    },
  },
  {
    // rule 16: no text in brackets (a key, a unit, a figure with its unit or one token stays)
    id: 'TX13', rule: 16, surfaces: TERSE_SURFACES, side: null, skipWhere: EXAMPLES,
    instead: 'no text in brackets: cut the aside or make it its own short sentence',
    check: t => looksCode(t) || words(t) < 4 ? [] : bracketHits(t),
  },
  {
    // rule 17: no e.g., i.e., for example or for instance
    id: 'TX14', rule: 17, surfaces: TERSE_SURFACES, side: null, skipWhere: EXAMPLES,
    instead: 'no e.g. or for example: name the one thing, or cut it',
    check: t => [...t.matchAll(/\be\.\s?g\.|\bi\.\s?e\.|\bfor example\b|\bfor instance\b/giu)].map(m => ({ match: m[0], index: m.index })),
  },
  {
    // rule 18: no semicolons (an HTML entity is not one)
    id: 'TX15', rule: 18, surfaces: TERSE_SURFACES, side: null, skipWhere: EXAMPLES,
    instead: 'no semicolons: a full stop, or cut the second part',
    check: t => looksCode(t) ? [] : [...String(t).replace(/&#?\w+;/g, m => ' '.repeat(m.length)).matchAll(/;/g)].map(m => ({ match: ';', index: m.index })),
  },
  {
    // rule 19: help, body, error and diagnostic text at most 2 sentences and 140 characters
    id: 'TX16', rule: 19, surfaces: BUDGET_SURFACES, side: null, skipWhere: EXAMPLES,
    instead: 'two sentences at most, 140 characters: what it is or what to do',
    check: (t, { where } = {}) => { const o = looksCode(t) ? null : overBudget(t, where); return o ? [{ match: o, index: 0 }] : []; },
  },
  {
    // rule 20: no over-explaining: say what, not how or why
    id: 'TX17', rule: 20, surfaces: TERSE_SURFACES, side: null, skipWhere: EXAMPLES,
    instead: 'say what it is or what to do: cut the how, the why and the fallback',
    check: t => [...t.matchAll(EXPLAIN)].map(m => ({ match: m[0], index: m.index })),
  },
];

/** Every TX hit in one piece of app text. `surface` is the text inventory surface, `side` is 'ui' or 'rust', `where` the
 *  file (rule 19 gives a tour step a larger budget), `ids` limits the run to those rule ids. */
export function lintTx(surface, text, { side = 'ui', where = '', ids = null } = {}) {
  const out = [];
  for (const r of TX_RULES) {
    if (ids && !ids.includes(r.id)) continue;
    if (r.surfaces && !r.surfaces.includes(surface)) continue;
    if (r.side && r.side !== side) continue;
    if (r.skipWhere && r.skipWhere.test(String(where).replace(/\\/g, '/'))) continue;
    for (const h of r.check(String(text), { where })) out.push({ id: r.id, rule: r.rule, match: h.match, index: h.index, instead: r.instead });
  }
  return out;
}

const blank = s => s.replace(/[^\n]/g, ' ');
/** Markdown or HTML with everything that is not prose blanked out, line numbers kept (lint_copy.py's clean()). */
export function proseOf(text) {
  let t = String(text);
  t = t.replace(/<!--\s*lint:\s*off\s*-->[\s\S]*?(<!--\s*lint:\s*on\s*-->|$)/g, blank);
  t = t.replace(/```[\s\S]*?```/g, blank);
  t = t.replace(/<!--[\s\S]*?-->/g, blank);
  t = t.replace(/<(script|style|code|pre|kbd|samp)\b[\s\S]*?<\/\1>/gi, blank);
  t = t.replace(/`[^`\n]*`/g, blank);
  t = t.replace(/<[^>\n]*>/g, blank);
  t = t.replace(/\]\([^)\n]*\)/g, blank); // link targets
  t = t.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&mdash;/g, '\u2014').replace(/&rarr;/g, '\u2192').replace(/&[a-z]+;|&#\d+;/g, ' ');
  return t;
}

/** Hits in a Markdown or HTML document, with 1-based line numbers. */
export function lintMarkdown(text, allow = []) {
  const out = [];
  proseOf(text).split('\n').forEach((line, i) => { for (const h of lintText(line, allow)) out.push({ ...h, line: i + 1 }); });
  return out;
}
export const lintHtml = lintMarkdown;

// the command line: node tools/voice/lint.mjs FILE_OR_FOLDER ...
import { fileURLToPath } from 'node:url';
if (process.argv[1] && fileURLToPath(import.meta.url) === (await import('node:path')).resolve(process.argv[1])) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const files = [];
  const add = p => { const s = fs.statSync(p); if (s.isDirectory()) { for (const e of fs.readdirSync(p)) if (!/^(node_modules|\.git)$/.test(e)) add(path.join(p, e)); } else if (/\.(md|html?|txt)$/i.test(p)) files.push(p); };
  for (const a of process.argv.slice(2)) add(a);
  let n = 0;
  for (const f of files) for (const h of lintMarkdown(fs.readFileSync(f, 'utf8'))) { n++; console.log(`${f}:${h.line}: ${h.id} '${h.match}' -> ${h.instead}`); }
  console.log(`${n} hit(s), ${RULES.length} rules, ${files.length} file(s)`);
  process.exit(n ? 1 : 0);
}
