# Bug report receiver (`tools/report-receiver/`)

`receiver.py` collects the reports that users send with Help > Report a problem > Send. Every minute it asks the report Worker (`web/report/worker.js`) for new reports with `GET /api/owner/reports` and the owner token. For each report it writes a folder with `report.md`, `diagnostics.txt`, the attached circuit and screenshot when given, and `report.json`. Only after every file is written does it delete the report on the Worker, then it shows a Windows notification. `test_receiver.py` tests it, with an end-to-end part against the Worker served locally by `wrangler dev` (skipped when no local Worker answers). Run `python -I tools/report-receiver/test_receiver.py`.

## Files

| File | What it does |
|---|---|
| `receiver.py` | The polling receiver: fetch, save to a dated folder, delete on the Worker, notify. |
| `test_receiver.py` | Unit tests and the end-to-end test against a local Worker. |
