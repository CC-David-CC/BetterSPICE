#!/bin/sh
# BetterSPICE language packs: installs packs into the desktop app's packs folder (macOS and Linux). No root.
#   All packs:  curl -fsSL https://github.com/arwidcool/BetterSPICE/releases/download/language-packs/install-pack.sh | sh
#   One pack:   curl -fsSL <same address> | sh -s -- pl
# BSPICE_PACKS_URL: another address or a local folder to read the packs from.
set -eu
base=${BSPICE_PACKS_URL:-https://github.com/arwidcool/BetterSPICE/releases/download/language-packs}
base=${base%/}
dir=${XDG_CONFIG_HOME:-$HOME/.config}/BetterSPICE/lang
tmp=$(mktemp -d "${TMPDIR:-/tmp}/bspice-packs.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
get() {
  case $base in
    http://*|https://*) curl -fsSL "$base/$1" -o "$2" ;;
    *) cp "$base/$1" "$2" ;;
  esac
}
sha() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}
get packs.tsv "$tmp/packs.tsv"
if [ "$#" -eq 0 ] || [ "$1" = all ]; then set -- $(cut -f1 "$tmp/packs.tsv"); fi
mkdir -p "$dir"
for id in "$@"; do
  want=$(awk -F'\t' -v id="$id" '$1 == id { print $3 }' "$tmp/packs.tsv")
  if [ -z "$want" ]; then echo "No pack named $id. Packs: $(cut -f1 "$tmp/packs.tsv" | tr '\n' ' ')" >&2; exit 1; fi
  get "$id.json" "$tmp/$id.json"
  if [ "$(sha "$tmp/$id.json")" != "$want" ]; then echo "$id.json failed the checksum. Nothing installed for it." >&2; exit 1; fi
  mv -f "$tmp/$id.json" "$dir/$id.json"
  echo "Installed $id -> $dir/$id.json"
done
echo "Open Languages in BetterSPICE. The packs are in the list."
