#!/bin/sh
# BetterSPICE Model library for Linux: unpacks BetterSPICE-Model-Library-<version>.zip where BetterSPICE looks for it.
#   ./install-model-library.sh [zip]            for you:      ~/.local/share/BetterSPICE/models
#   sudo ./install-model-library.sh --system [zip]   for everyone: /usr/share/betterspice/models
#   ./install-model-library.sh --uninstall [--system]
# Without a zip argument it takes the newest BetterSPICE-*Model-Library*.zip next to this script or in ../Model-Library.
set -eu
SYSTEM=0; UNINSTALL=0; ZIP=""
for a in "$@"; do
  case "$a" in
    --system) SYSTEM=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) sed -n '2,6p' "$0"; exit 0 ;;
    *) ZIP="$a" ;;
  esac
done
if [ "$SYSTEM" = 1 ]; then DEST=/usr/share/betterspice/models; else DEST="${XDG_DATA_HOME:-$HOME/.local/share}/BetterSPICE/models"; fi
if [ "$UNINSTALL" = 1 ]; then
  rm -rf "$DEST/catalog" "$DEST/library" "$DEST/sources" "$DEST/README.txt"
  rmdir "$DEST" 2>/dev/null || true
  echo "Removed the BetterSPICE Model library from $DEST"; exit 0
fi
HERE=$(cd "$(dirname "$0")" && pwd)
if [ -z "$ZIP" ]; then
  ZIP=$(ls -1 "$HERE"/BetterSPICE-*Model-Library*.zip "$HERE"/../Model-Library/BetterSPICE-*Model-Library*.zip 2>/dev/null | sort | tail -n 1 || true)
fi
[ -n "$ZIP" ] && [ -f "$ZIP" ] || { echo "BetterSPICE-*Model-Library*.zip not found: pass its path." >&2; exit 1; }
command -v unzip >/dev/null 2>&1 || { echo "unzip is needed: sudo apt install unzip" >&2; exit 1; }
echo "Installing $(basename "$ZIP") into $DEST (about 2.8 GB, a few minutes)..."
mkdir -p "$DEST"
rm -rf "$DEST/catalog" "$DEST/library" "$DEST/sources"
TMP=$(mktemp -d "$(dirname "$DEST")/.bspice-models.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
unzip -q -o "$ZIP" -d "$TMP"
mv "$TMP"/models/* "$DEST"/
[ "$SYSTEM" = 1 ] && chmod -R a+rX "$DEST"
[ -f "$DEST/catalog/categories.json" ] || { echo "Unpacking failed: $DEST/catalog/categories.json is missing." >&2; exit 1; }
echo "Done: $(find "$DEST" -type f | wc -l) files in $DEST. Restart BetterSPICE if it is open."
echo "Check: bspice models stats"
