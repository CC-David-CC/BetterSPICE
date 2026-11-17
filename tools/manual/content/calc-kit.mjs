// Shared table shapes for the calculator chapters (Part VII). Every chapter: what it is for, the Simple view (choices,
// fields, results, messages, buttons), the Advanced view (head choices, tabs, inputs, tiles, cards, checks, warnings,
// Verify in simulation), the method and its sources, and worked examples with the numbers the code gives.
import { tbl, ref } from '../lib.mjs';

/** fields: [label, unit, default, what it does] */
export const fieldT = rows => tbl(['Field', 'Unit', 'Default', 'What it does'], rows.map(([f, u, d, w]) => [`<b>${f}</b>`, u ?? '', d ?? '', w ?? '']), 'fields');
/** choices: [label, options (first or marked default), what it does] */
export const choiceT = rows => tbl(['Choice', 'Options', 'What it does'], rows.map(([c, o, w]) => [`<b>${c}</b>`, o, w ?? '']));
/** results: [label, what it is] */
export const resT = rows => tbl(['Result', 'What it is'], rows.map(([r, w]) => [`<b>${r}</b>`, w]));
/** messages: [text, when] */
export const msgT = rows => tbl(['Message', 'When it shows'], rows.map(([t, w]) => [`<i>"${t}"</i>`, w]));
/** buttons: [label, what it does] */
export const btnT = rows => tbl(['Button', 'What it does'], rows.map(([b, w]) => [`<b>${b}</b>`, w]));
/** tabs: [tab, dot rule, what it shows] */
export const tabT = rows => tbl(['Tab', 'Its dot', 'Cards'], rows.map(([t, d, c]) => [`<b>${t}</b>`, d, c]));
/** checks: [check, value and limit, passes, marginal, fails] */
export const checkT = rows => tbl(['Check', 'Value and limit', 'Passes', 'Marginal', 'Fails'], rows.map(([c, v, p, w, f]) => [`<b>${c}</b>`, v, p, w, f]), 'checks');
/** verify rows: [check, analysis and measurement, limit] */
export const verT = rows => tbl(['Check', 'Analysis and measurement', 'Limit'], rows.map(([c, a, l]) => [`<b>${c}</b>`, a, l]));
/** Simple and Advanced shared values */
export const linkT = rows => tbl(['Simple', 'Advanced'], rows);
export const back = () => `<p class="small">The window, the Simple and Advanced views, full screen and the place buttons are in ${ref('calculators')}.</p>`;
