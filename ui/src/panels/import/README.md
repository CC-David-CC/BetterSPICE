# Import dialog and report (`ui/src/panels/import/`)

File > Import. `importer.ts` calls `importFile` from `../../import/index.ts` and opens the result as a new circuit. `ImportReport.tsx` shows the report: summary, matched and unmatched parts with pin maps, and warnings. Technical detail of each row is shown only on request.

## Files

| File | What it does |
|---|---|
| `ImportModel.tsx` | The Model found card: a maker's SPICE model and its symbol, ready to add. |
| `ImportReport.tsx` | The import report dialog. |
| `modelCard.ts` | The Model found card's figures from the backend's answer. Pure. |
| `modelImport.ts` | Runs the backend's model import and opens the card. |
| `importer.ts` | Runs an import and opens the document. In the browser the file picker takes several files (the schematic with its `.asy` / `.lib` files). A toast shows while the picker is open. |
