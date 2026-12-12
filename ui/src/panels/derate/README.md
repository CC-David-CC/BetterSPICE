# Derating tab (`ui/src/panels/derate/`)

Analysis > Derating. `DerateResult.tsx` is the tab's result: every rated stress as a percent of its rating, heaviest first, with a bar and the line at the limit, then the parts likely to smoke first and the parts with no rating. `derate.ts` sorts and counts the backend's rows (`bspice derate`, `get_derating`), with no UI. `derate.css` styles the result.

## Files

| File | What it does |
|---|---|
| `DerateResult.tsx` | The result view: rows with bars, the counts, the smoke list and the unrated parts. |
| `derate.ts` | Sorts, groups and counts the backend's derating rows. |
| `derate.css` | Styles of the result view. |
