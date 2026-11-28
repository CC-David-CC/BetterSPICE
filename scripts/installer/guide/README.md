# Install guide template (`scripts/installer/guide/`)

The page that `scripts/installer/assemble-guide.py` turns into the install guide of a release. It has markers that the script replaces: the version, the folder tree, the installer screenshots, the test table and the Wine result.

## Files

| File | What it does |
|---|---|
| `README.html` | The self-contained HTML template, with its own styles and the marker comments that `assemble-guide.py` fills in. |
