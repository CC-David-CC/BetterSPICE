#!/bin/bash
# Sourced inside a build distro by wsl-ubuntu.sh and wsl-arch.sh: reads the environment file build_linux.py wrote ($1),
# and puts the catalog the release build asks for into the unpacked source tree.
. "$1"
step() { echo "=== $(date +%H:%M:%S) $1"; }
place_catalog() {  # place_catalog <source tree>
  case "$CATALOG_FROM" in
    tag) ;;
    snapshot) python3 "$HERE/catalog_snapshot.py" extract "$CATALOG_SNAPSHOT" "$1/ui/public/catalog" || exit 1 ;;
    worktree) python3 "$HERE/catalog_snapshot.py" copy "$REPO/ui/public/catalog" "$1/ui/public/catalog" || exit 1 ;;
    *) echo "BS_CATALOG_FROM must be tag, snapshot or worktree"; exit 1 ;;
  esac
}
