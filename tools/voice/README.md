# Voice lint (`tools/voice/`)

The voice lint applies the project's writing rules to text. `lint.mjs` holds the rules (`RULES` for the LT rules and `TX_RULES` for the app text rules of docs/design-120/text-rules.md) and the functions `lintText`, `lintMarkdown`, `lintHtml` and `lintTx`. `texts.mjs` finds the user-facing text: the UI strings, the generated HTML pages, the Rust string literals, the documentation files, the MCP tool list and agent skill, the setup texts of every platform, and the other user and reference documents of docs/ (the reference documents only for the vague tails of rule LT63). `check.mjs` runs the lint over each of those areas with what is allowed and why, and returns the hits left, one line each. The bar is zero hits, except for the app text area, which runs in report mode against a baseline (below). `ui/tests/voice-lint.test.mjs` and `tools/manual/build.mjs` call `check.mjs`. Run `node tools/voice/lint.mjs FILE_OR_FOLDER` for a file or folder (exit code 1 on any hit), or `node tools/voice/check.mjs [ui|pages|rust|docs|manual|examples|website|whatsnew|codedocs|agent|installer|userdocs|refdocs|text]` for a whole area.

## Files

| File | What it does |
|---|---|
| `check.mjs` | The per-area runs: which text each area covers, the allowances, and the printed hits. The examples, website, whatsnew and codedocs areas also forbid semicolons. The website area adds the rules W0 to W7 below. The `text` area runs the app text rules (TX) over ui/src and the shown Rust messages through the text inventory, and compares them with `text-baseline.json`. |
| `lint.mjs` | The rules (`RULES`, `TX_RULES`) and the functions `lintText`, `lintMarkdown`, `lintHtml`, `lintTx`, plus a command line for Markdown, HTML and text. |
| `selftest.mjs` | The self test of the app text rules: one planted bad string per rule, good strings that must pass, and a planted UI and Rust tree run through the inventory and `check.mjs`. `node tools/voice/selftest.mjs`, exit code 1 on a miss. |
| `text-baseline.json` | The app text rules (TX) hits that were in ui/src and the shown Rust messages when the gate started. A run fails only on a hit that is not in it, and the file shrinks as the rewrites land. |
| `texts.mjs` | Finds the user-facing text: `uiTexts`, `pageTexts`, `rustTexts` and `docFiles`, each piece with file and line. |

## The app text rules (TX)

`docs/design-120/text-rules.md` is the approved page (owner decisions 9 Dec: Analysis view, net not node, reltol and Gear stay where Setup shows them, a tooltip is at most 2 sentences and 120 characters, a toast one sentence and 100 characters). `lint.mjs` holds the rules a program can check. The surfaces are the ones `tools/text/inventory.mjs` gives the app text (button, menu, label, tooltip, toast, error, diag-message, diag-fix, banner and so on), so a rule applies only where the page says it does.

| Rule | Page rule | What it checks |
|---|---|---|
| `TX2` | 3 | A chatty opener or apology in any app text: <!-- lint: off -->oops, whoops, sorry, unfortunately, please, successfully, let's, note that, it's worth noting, keep in mind<!-- lint: on -->. |
| `TX3` | 4 | A hedge (may, might, perhaps, probably, possibly) in an error, toast, banner or diagnostic fix. |
| `TX5` | 6 | A button or menu label of more than 3 words. |
| `TX6` | 7 | A tooltip of more than 2 sentences or over 120 characters (the page's own check text gives 140 and the owner's decision is 120, so a new text cannot come back between the two). |
| `TX6` | 8 | A toast of more than 1 sentence or over 100 characters. |
| `TX10` | 13 | "Analysis pane", "Analysis panel", "Analysis window" or "Analysis plot" instead of "Analysis view", and "node" or "nodes" in the UI text where the owner chose "net" (the technical names "switch node", "switching node", "stiff node", "stiff switching node", "thermal node" and "node voltage" stay, and Rust engine messages are left to rule 12). |
| `TX11` | 14 | "got", "was not" or "were not" in an error, toast or diagnostic message or fix. |
| `TX12` | 15 | A `{x}` placeholder without the unit the message states elsewhere ("{x} V", "1e-12 S", "37 µs"). A quoted placeholder ("{x}") is a name and stays. The page calls this rule low value: it flags figure placeholders the inventory cannot tell from names, so the string review judges its hits. |

`node tools/voice/check.mjs text` runs them and prints one line per new hit. Rules 5, 9, 10, 11 and 12 of the page are judgement (the string review) or the extractor's job. Rules 1 and 2 are the LT rules.

## The baseline

The rewrites come after this gate, so the gate must not fail today's main. `check.mjs text` runs in report mode: the hits recorded in `text-baseline.json` do not fail and a new hit does (exit code 1, one `NEW` line each). The baseline key is the rule, the file, the surface and the whole text, so a rewritten text is a new key and a new bad string at the same place still fails.

After the rewrites land, run `node tools/voice/check.mjs text --update-baseline`. The entries that no longer occur drop out, so the file shrinks to the rewrites that are still open and finally to zero. Then `--strict` can fail on every hit. `--all` lists every hit of a run (for the string review or the rewrites), `--inventory DIR` reuses the inventory of an earlier run and `--src` / `--crates` read another tree (the self test does).

The quick tier entry `text-gate` (`tools/test/tiers.d/t6.json`) runs `node tools/voice/check.mjs text`. `text-gate-selftest` runs the self test. The inventory run takes a few seconds warm and about 25 s cold.

## The website area

`check.mjs website` reads every text a visitor, a search engine or an AI crawler reads on the site (`the design mockup`, or the folder in `BS_SITE_SRC`): the prose, the title, alt, aria and data-label, data-cap, data-alt and data-tip attributes, the description, title and image-alt meta tags in any attribute order, every JSON-LD string, and llms.txt and robots.txt. Besides the lint and the semicolon rule it runs these rules:

| Rule | What it finds |
|---|---|
| W0 | A JSON-LD block that does not parse |
| W1 | Generator faults in the text: `.html.html`, `undefined`, `NaN`, `[object Object]`, `${...}` |
| W2 | A title or heading in Title Case (VOICE.md AI23). Names such as KiCad or Monte Carlo and words in brackets are left alone |
| W3 | Straight and curly apostrophes on one page (P5) |
| W4 | A hyphen used as a minus sign before a number (N8) |
| W5 | One term spelled two ways on the site: catalog and catalogue, I2C and I²C, open source and source-available (AI7) |
| W6 | The author written as both "I" and "we" |
| W7 | A figure that disagrees with what it counts: the features counter and "N features" against the rows of features.html, the manual page count against the PDF (through Poppler's `pdfinfo`), the number of calculators against the pages in calculators/, and one .dmg and Mac Full installer size on every page |

`the design mockup` runs this area before `check` and `live` and stops on any hit. `--allow-voice "<reason>"` goes on and logs the reason in `.claude/voice-override.log`.
