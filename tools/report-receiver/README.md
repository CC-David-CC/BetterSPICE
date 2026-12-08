# Bug report receiver (`tools/report-receiver/`)

`receiver.py` collects the reports that users send with Help > Report a problem > Send. Every minute it asks the report Worker (`web/report/worker.js`) for new reports with `GET /api/owner/reports` and the owner token. For each report it writes a folder with `report.md`, `diagnostics.txt`, the attached circuit and screenshot when given, and `report.json`. Only after every file is written does it delete the report on the Worker, then it shows a Windows notification. When the user typed an email address, it also mails the whole report (text, fields, diagnostics, circuit, screenshot, pictures) to the owner's own inbox through the project's Purelymail account, with Reply-To set to the user so Reply answers them. The folder is written either way, and a report without an address sends no mail. The mail settings and the password stay outside git in `%USERPROFILE%\.bspicesim\`, and [REPORTS.md](../../docs/REPORTS.md#report-emails) says how to set them up. `test_receiver.py` tests it, with an end-to-end part against the Worker served locally by `wrangler dev` (skipped when no local Worker answers). Run `python -I tools/report-receiver/test_receiver.py`.

## Files

| File | What it does |
|---|---|
| `receiver.py` | The polling receiver: fetch, save to a dated folder, delete on the Worker, notify, and mail a report with an address to the owner (Reply-To the user). |
| `test_receiver.py` | Unit tests, the report emails against a loopback SMTP server, and the end-to-end test against a local Worker. |
