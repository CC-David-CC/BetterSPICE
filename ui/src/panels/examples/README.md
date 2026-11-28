# Examples (`ui/src/panels/examples/`)

The Examples menu (key E). `Examples.tsx` is the mega-menu with categories, counts, search and thumbnails, and Enter opens an example in a new tab. `data.ts` reads the example index and files from the repository (with a bundled sample from `shell/samples/` as fallback), `menu.ts` adds one menu entry per category, `state.ts` holds the chosen category and the query, and `thumbs.tsx` picks a small thumbnail by name and category.

## Files

| File | What it does |
|---|---|
| `Examples.tsx` | The examples mega-menu. |
| `data.ts` | The examples index and files, `loadExamples` and `openExample`. |
| `menu.ts` | One Examples menu entry per category (`exampleMenuExtras`). |
| `state.ts` | Signals for the chosen category and the search text. |
| `thumbs.tsx` | Tiny example thumbnails chosen by keywords. |
