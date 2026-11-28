# Linux package files (`src-tauri/installer/linux/`)

Files that `tauri.linux.conf.json` puts into the `.deb` package so a Linux desktop knows BetterSPICE file types.

## Files

| File | What it does |
|---|---|
| `betterspice-mime.xml` | Shared MIME info: names the `.bsc` circuit type and the other BetterSPICE file types and their icons. |
| `betterspice.desktop` | Desktop entry template with `{{comment}}`, `{{exec}}`, `{{icon}}` and `{{name}}` placeholders that the bundler fills in. |
| `postinst.sh` | After install: updates the MIME database, the icon cache and the desktop database. |
| `postrm.sh` | After removal: runs the same three updates. |
