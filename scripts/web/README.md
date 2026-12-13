# Web app scripts (`scripts/web/`)

Scripts for the hosted web app at `app.bspicesim.com`, which is the UI built as `ui/dist-web` and served from Cloudflare with the Workers in `web/`. `deploy-app.sh` builds, checks and publishes it. `gen-mcp-tools.mjs` writes the tool list of the hosted MCP server. The release step that publishes the app is `scripts/release/release.py web`, see [RELEASING.md](../../docs/RELEASING.md).

## Files

| File | What it does |
|---|---|
| `deploy-app.sh` | `check` builds, assembles and checks the upload folder and runs a dry run. `preview` uploads a preview version. `live` deploys the live site. |
| `deploy-packs.sh` | Puts the language packs of `ui/public/lang` into the live build and deploys it again, with no new build. `check` is a dry run, `live` deploys. |
| `gen-mcp-tools.mjs` | Builds `web/mcp-tools.json` from the desktop MCP server's tool list (`crates/bs-cli/src/mcp.rs`), leaving out tools that need the disk or the desktop. |
