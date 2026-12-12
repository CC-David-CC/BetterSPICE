# Online manual tools (`tools/release/site/manual/`)

Builds the manual on the website from `docs/manual/manual.html` and its pictures. Needs `SITE_ROOT` (a staging copy of
the site), `MANUAL_WORK` (a work folder on D: with `print/manual.html`, `print/img/print/` and a copy of the old
`manual/` pages in `before/manual/`) and `SITE_VERSION`. Run the steps in this order.

| File | What it does |
|---|---|
| `print160.py` | Step 1: shrinks the print pictures to 160 ppi and prints the manual to a PDF with Chrome. |
| `finish.py` | Step 2: adds the tab marks, page labels and metadata. The result must stay under 25 MiB. |
| `build_pages.py` | Step 3: writes the manual pages, the contents, the A to Z page and the search index into `SITE_ROOT/manual`. |
| `h1post.py` | Step 4: makes each chapter heading an `h1`. |
| `remap.py` | Step 5: moves links from the site pages onto the new manual pages and PDF page numbers (`--write` applies it). |
| `repage.py` | Step 6: sets every `#page=N` on the site from the web PDF's bookmarks (`--write` applies it). |
| `rowcheck.py` | Step 7: checks that each features row's manual link and PDF page name the same section. |
| `manual.css`, `manual.js` | The manual's style and script, copied to `SITE_ROOT/manual`. |
