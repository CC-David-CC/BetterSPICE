#!/usr/bin/env bash
# Publish new or changed language packs to the live web app (https://app.bspicesim.com) without a new build.
#   bash scripts/web/deploy-packs.sh check   -> put the packs in the live build, check them, wrangler dry run. Publishes nothing.
#   bash scripts/web/deploy-packs.sh live    -> the same, then wrangler deploy (the owner's call, like deploy-app.sh live)
# It redeploys the build that is live now (ui/dist-web, whose .build-commit must equal the live version.json commit) with
# the packs of ui/public/lang added: every pack but en.json (the baseline of that build stays as it is) and where.json.
# Each pack must pass tools/text/pack-check.mjs against the live build's en.json. version.json keeps the live commit, so
# no visitor sees a "new version" notice; the page reads lang/index.json and the packs without a cache on every load.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)" || exit 1
repo="$(cd "$here/../.." && pwd)" || exit 1
mode="${1:-check}"
case "$mode" in check|live) ;; *) echo "usage: deploy-packs.sh check|live"; exit 2 ;; esac
dist="$repo/ui/dist-web"
src="$repo/ui/public/lang"

# 1. the build here is the build that is live
live="$(curl -fsS --max-time 20 https://app.bspicesim.com/version.json | python -c "import json,sys; print(json.load(sys.stdin)['commit'])")" || { echo "cannot read the live version.json"; exit 1; }
built="$(cat "$dist/.build-commit" 2>/dev/null || true)"
[ -n "$built" ] && [ "$built" = "$live" ] || { echo "ui/dist-web is the build of '${built:-nothing}', the live app is $live: rebuild $live (deploy-app.sh) before a pack-only deploy"; exit 1; }
[ -f "$dist/lang/en.json" ] || { echo "ui/dist-web/lang/en.json is missing"; exit 1; }
echo "live build $live"

# 2. check every pack against the live baseline, then copy it in and write the index
ids=()
for f in "$src"/*.json; do
  id="$(basename "$f" .json)"
  case "$id" in en|where|index) continue ;; esac
  [[ "$id" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "$id.json: the name may hold letters, digits, - and _ only"; exit 1; }
  node "$repo/tools/text/pack-check.mjs" "$f" --en "$dist/lang/en.json" || { echo "$id.json failed the pack check"; exit 1; }
  ids+=("$id")
done
[ "${#ids[@]}" -gt 0 ] || { echo "no packs in ui/public/lang"; exit 1; }
for id in "${ids[@]}"; do cp "$src/$id.json" "$dist/lang/$id.json" || exit 1; done
python - "$dist/lang/index.json" "${ids[@]}" <<'PY' || exit 1
import json, sys
json.dump(sorted(sys.argv[2:]), open(sys.argv[1], 'w', encoding='utf8'))
PY
echo "packs: $(cat "$dist/lang/index.json")"

# 3. deploy that build as it is (no new build, the kept /assets copies stay as they are)
SKIP_BUILD=1 KEEP_ASSETS=1 bash "$here/deploy-app.sh" "$mode"
