#!/usr/bin/env bash
# Publish the BetterSPICE web app (the browser build, ui/dist-web) to https://app.bspicesim.com on Cloudflare.
#   bash scripts/web/deploy-app.sh check     -> build, assemble the upload folder, check it, wrangler deploy --dry-run. Publishes nothing.
#   bash scripts/web/deploy-app.sh preview   -> wrangler versions upload: a preview URL, the live site stays as it is
#   bash scripts/web/deploy-app.sh live      -> wrangler deploy: the live site
# preview and live are the owner's call (scripts/release/release.py web --live). Never run them from an agent.
# The upload folder is D:/BetterSPICE-temp/web-deploy/out (web/wrangler.jsonc reads it). Next to it:
#   prev-1, prev-2   the /assets of the last two deploys. They are merged into the upload (hashed names never collide), so a
#                    tab opened before a deploy still finds the chunks it loads later. Rotated after a successful preview/live.
# Switches (environment): BUILD_CMD (default "npm run build:web", run in ui/), SKIP_BUILD=1 (use the ui/dist-web that is
# there), NOTES_URL (a bspicesim.com page, default none), KEEP_ASSETS=1 (leave prev-1/prev-2 as they are: deploy-packs.sh,
# which deploys the live build again with new language packs).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)" || exit 1
repo="$(cd "$here/../.." && pwd)" || exit 1
root="D:/BetterSPICE-temp/web-deploy"
out="$root/out"
mode="${1:-check}"
case "$mode" in check|preview|live) ;; *) echo "usage: deploy-app.sh check|preview|live"; exit 2 ;; esac
export WRANGLER_SEND_METRICS=false

# the one version of the desktop app (src-tauri/tauri.conf.json, the same number as ui/package.json and Cargo.toml)
version="$(python -c "import json,sys; print(json.load(open(sys.argv[1],encoding='utf8'))['version'])" "$repo/src-tauri/tauri.conf.json")" || exit 1
commit="$(git -C "$repo" rev-parse --short=9 HEAD)" || exit 1
date="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
notes="${NOTES_URL:-}"   # a bspicesim.com page only (the app ignores any other host); empty = no link, the app shows its own What's new
echo "BetterSPICE web app $version ($commit)"

# a deploy needs the real database id (web/wrangler.jsonc)
if [ "$mode" != check ] && grep -q '00000000-0000-0000-0000-000000000000' "$here/../../web/wrangler.jsonc"; then
  echo "web/wrangler.jsonc still has the placeholder D1 database id"; exit 1
fi

# a new web build ships the language packs too: they must pass the release gate (deploy-packs.sh, SKIP_BUILD, does not build)
if [ "$mode" != check ] && [ "${SKIP_BUILD:-0}" != 1 ]; then
  python -I "$repo/tools/release/lang_gate.py" check "$version" || { echo "language packs of $version are not ready"; exit 1; }
fi

# 1. build (the page learns its own version from VITE_BS_VERSION / VITE_BS_COMMIT, to compare with version.json)
if [ "${SKIP_BUILD:-0}" != 1 ]; then
  ( cd "$repo/ui" || exit 1
    VITE_BS_VERSION="$version" VITE_BS_COMMIT="$commit" bash -c "${BUILD_CMD:-npm run build:web}" ) || exit 1
fi
[ -f "$repo/ui/dist-web/index.html" ] || { echo "ui/dist-web/index.html is missing: the web build did not run"; exit 1; }
# version.json must name the commit the page was BUILT from (the page compares the two: a mismatch shows every visitor
# a "new version" notice). A fresh build records it; SKIP_BUILD=1 takes the recorded one.
stamp="$repo/ui/dist-web/.build-commit"
if [ "${SKIP_BUILD:-0}" != 1 ]; then printf '%s' "$commit" > "$stamp" || exit 1
elif [ -f "$stamp" ]; then commit="$(cat "$stamp")"; echo "reusing the build of $commit"
else echo "SKIP_BUILD=1 but ui/dist-web/.build-commit is missing: build again (no SKIP_BUILD)"; exit 1; fi

# 2. assemble the upload folder (the only folder this script ever deletes)
case "$out" in D:/BetterSPICE-temp/web-deploy/*) ;; *) echo "refusing to clear $out"; exit 1 ;; esac
rm -rf "$out" && mkdir -p "$out" || exit 1
( cd "$repo/ui/dist-web" || exit 1; tar --exclude=./.build-commit -cf - . ) | ( cd "$out" || exit 1; tar -xf - )
for p in prev-2 prev-1; do
  if [ -d "$root/$p" ]; then mkdir -p "$out/assets"; ( cd "$root/$p" || exit 1; tar -cf - . ) | ( cd "$out/assets" || exit 1; tar -xkf - 2>/dev/null || true ); fi
done
cp "$here/../../web/_headers" "$out/_headers" || exit 1
python - "$out/version.json" "$version" "$commit" "$date" "$notes" <<'PY' || exit 1
import json, sys
p, version, commit, date, notes = sys.argv[1:6]
json.dump({'version': version, 'commit': commit, 'date': date, 'notes': notes}, open(p, 'w', encoding='utf8'), indent=1)
PY

# 3. check the folder against the host's limits
python - "$out" <<'PY' || exit 1
import os, sys, json
out = sys.argv[1]
n = 0; big = []; pdf = []; total = 0; largest = ('', 0)
for d, _, fs in os.walk(out):
    for f in fs:
        p = os.path.join(d, f); s = os.path.getsize(p); rel = os.path.relpath(p, out).replace(os.sep, '/')
        n += 1; total += s
        if s > largest[1]: largest = (rel, s)
        if s > 25 * 1024 * 1024: big.append(rel)
        if rel.lower().endswith('.pdf'): pdf.append(rel)
bad = []
if n >= 20000: bad.append(f'{n} files: the limit is 20,000')
if big: bad.append('files over 25 MiB: ' + ', '.join(big))
if pdf: bad.append('PDF files (the manual lives on the website): ' + ', '.join(pdf[:5]))
if os.path.exists(os.path.join(out, 'catalog', 'model-status')): bad.append('catalog/model-status is in the folder (pipeline data)')
for need in ('index.html', 'version.json', '_headers'):
    if not os.path.isfile(os.path.join(out, need)): bad.append(need + ' is missing')
print(f'{n} files, {total/1e6:.1f} MB, largest {largest[0]} ({largest[1]/1e6:.2f} MB), version.json {json.load(open(os.path.join(out,"version.json")))["version"]}')
if bad:
    print('CHECK FAILED:\n  ' + '\n  '.join(bad)); sys.exit(1)
print('folder checks passed')
PY

# 4. wrangler
cfg="$here/../../web/wrangler.jsonc"
case "$mode" in
  check)   npx --yes wrangler@4 deploy --config "$cfg" --dry-run ;;
  preview) npx --yes wrangler@4 versions upload --config "$cfg" ;;
  live)    npx --yes wrangler@4 deploy --config "$cfg" ;;
esac

# 5. after a real upload, this build's /assets become the newest kept copy
if [ "$mode" != check ] && [ "${KEEP_ASSETS:-0}" != 1 ]; then
  case "$root" in D:/BetterSPICE-temp/web-deploy) ;; *) exit 1 ;; esac
  rm -rf "$root/prev-2" && { [ ! -d "$root/prev-1" ] || mv "$root/prev-1" "$root/prev-2"; } || exit 1
  mkdir -p "$root/prev-1" && ( cd "$repo/ui/dist-web/assets" || exit 1; tar -cf - . ) | ( cd "$root/prev-1" || exit 1; tar -xf - ) || exit 1
fi
