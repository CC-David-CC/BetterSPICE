# Console panel (`ui/src/panels/console/`)

The Console tab of the bottom dock. It shows `log()` output of `ctrl` blocks, MCU print lines, text from USB-UART bridges and script errors, with level filters, channels, search and grouping of repeated lines. `console-model.ts` holds the pure logic (levels, filter, grouping, text export) and `Console.tsx` draws what it returns. Test: `ui/tests/console-model.test.mjs`, run with `node --test`.

## Files

| File | What it does |
|---|---|
| `Console.tsx` | The panel: filters, search, grouped lines with count, wall and simulated time, click to select a part. |
| `console-model.ts` | Pure model: levels, channels, search filter, grouping of repeated lines, text export. |
