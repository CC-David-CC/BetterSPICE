# App text inventory (`tools/text/`)

These scripts list every piece of text a user can see in the app. The list is the starting point for the full review and rewrite of app text in 1.2.0 (plan items T1 to T7).

| File | What it does |
|---|---|
| `inventory.mjs` | Reads `ui/src` as a syntax tree (Babel, TypeScript and JSX) and the Rust diagnostics (`Diag::error`, `warning`, `info`, `new`) and writes one row per string: id, file, line, surface (button, tooltip, toast, diag message...), the text and where it shows. Output goes to `inventory.csv` and `inventory.json` in the folder given with `--out`. Tests, dev-only blocks, `console` calls and vendor model text are left out. |
| `en-pack.mjs` | Writes the English language pack `ui/public/lang/en.json` from the inventory: every text keyed by itself. The app counts each pack against it, and a translator copies it. |
| `test-plant.mjs` | Plants one string of each surface type in a temporary copy and checks that the inventory finds every one and that the left-out places stay out. |
| `inventory-summary.md` | The counts per area and surface and the 30 longest strings from the last run. |
