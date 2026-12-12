# Language packs (`ui/src/i18n/`)

The app in another language. A pack is a JSON file keyed by the English text, with the text in the pack's language as
the value. Keys that start with `_` name the pack (`_language_native`, `_language_english`, `_code`, `_author`,
`_version`). `{x}` stands for a part the app fills in. A translation keeps it, or numbers the parts `{1}`, `{2}` to
change their order. A text a pack lacks stays English. `ui/public/lang/en.json` (written by `tools/text/en-pack.mjs`) is
the baseline every pack is counted against.

| File | What it does |
|---|---|
| `translate.ts` | Reads a pack file (`readPack`), builds the lookup (`compile`: exact texts, and `{x}` texts as patterns indexed by their first or last letters), translates one text (`translate`, `lookup`) and counts a pack against the baseline (`coverage`). No DOM. |
| `dom.ts` | `applyPack`: swaps every text on the page (text nodes, and the `title`, `aria-label`, `placeholder` and `alt` attributes) for the pack's, keeps up with later changes through a `MutationObserver`, and puts the English back on a switch to English. Text nodes of one element are joined first, so a text built from pieces matches its `{x}` key. Code, text fields and `translate="no"` are left alone. |
| `edit.ts` | Edit texts and Check packs without the screen: the rows and their order (the app's frame first), each text's place ("Toolbar · Simulate group", key "Toolbar.tsx:132") and the areas of a pack's missing texts. |
| `packs.ts` | The loader: the installed packs (`installedPacks`, from `lang/index.json` beside the page and, in the desktop app, the packs folder through the `lang_packs` command), the pack in use (`activePack`, kept in `localStorage` as `bs.lang`), `usePack` to switch, `refreshPacks`, `startPacks` at start and `packsFolder` (the `open_lang_folder` command). For the dialog: `baselineTexts`, `packText`, `wherePlaces` and `whereLine` (from `lang/where.json`), `checkPacks`, and `savePack` / `saveNewPack` (the `save_lang_pack` / `save_new_lang_pack` commands, a download in the browser). |
