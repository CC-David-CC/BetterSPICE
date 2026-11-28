# Browser end-to-end suite (`tools/e2e/`)

`run.mjs` builds the UI, serves it with `vite preview` and drives it with `puppeteer-core` and Chrome. It prints one result per check and exits 1 when any check fails, with the exact reason. Run it with `node tools/e2e/run.mjs [--no-build] [--url http://localhost:4173/] [--filter text] [--headful]`. The larger QA scripts live in [tools/qa](../qa/README.md).

## Files

| File | What it does |
|---|---|
| `run.mjs` | The end-to-end suite: build, serve, drive the UI in headless Chrome, report each check. |
