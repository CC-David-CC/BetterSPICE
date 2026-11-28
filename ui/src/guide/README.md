# In-app user guide (`ui/src/guide/`)

The user guide inside the app. The text is not in the startup path: `data.ts` fetches `guide.json` (written from the manual sources by `tools/manual/guide.mjs` into `ui/public/guide/`) the first time the guide opens. `Guide.tsx` is the view (contents, search, links, back and forward, find, pictures) and `Host.tsx` mounts it in the three places it can be shown (floating panel, dock tab, pop-out window), with its state in `state.ts`. F1 help works through `context.ts` (what the pointer is over) and `helpMap.ts` (the map from element to guide section). Tests: `ui/tests/help-map.test.mjs` and `guide-data.test.mjs`, run with `node --test`.

## Files

| File | What it does |
|---|---|
| `Guide.tsx` | `GuideView`: contents, search, links, history, find and pictures of the manual text. |
| `Host.tsx` | Mounts the guide lazily for the floating panel, the dock tab and the pop-out window. |
| `context.ts` | F1: finds what the pointer or keyboard focus is on and opens the guide at the matching section. |
| `data.ts` | Fetches and parses `guide.json` on first use and builds the search index on demand. |
| `guide.css` | Styles of the guide view. |
| `helpMap.ts` | Plain data map from a pointer target to a guide section, checked by a test against the generated guide. |
| `host.css` | Styles of the F1 hint in the status bar and the frame of the floating guide panel. |
| `state.ts` | Where the guide is shown and where it is open. |
