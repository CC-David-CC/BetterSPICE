#!/bin/bash
# Shared by every script in scripts/release: reads release.env (next to this file, git-ignored) and sets the paths.
# No personal path lives in the scripts. A script that needs a value that is not set stops with the name of the variable.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ -f "$HERE/release.env" ] && . "$HERE/release.env"
BS_REPO="${BS_REPO:-$(git -C "$HERE" rev-parse --show-toplevel)}"
BS_KEY_FILE="${BS_KEY_FILE:-$HOME/.betterspice/release_signing.key}"
BS_BASE_VERSION="${BS_BASE_VERSION:-0.2.0}"
BS_CATALOG_FROM="${BS_CATALOG_FROM:-tag}"
BS_GITHUB_REPO="${BS_GITHUB_REPO:-arwidcool/BetterSPICE}"
step() { echo "=== $(date +%H:%M:%S) $1"; }
die() { echo "release: $*" >&2; exit 1; }
need() { local v; for v in "$@"; do [ -n "${!v:-}" ] || die "$v is not set (scripts/release/release.env, see release.env.example)"; done; }
# a D:/x path as WSL sees it
wslp() { local p; p="$(cygpath -m "$1" 2>/dev/null || echo "$1")"; p="${p//\\//}"; case "$p" in [A-Za-z]:/*) echo "/mnt/$(echo "${p:0:1}" | tr A-Z a-z)${p:2}" ;; *) echo "$p" ;; esac; }
# VERSION and COMMIT arguments: a version like 1.0.0 (or 1.0.0-rc1) and a commit that exists (stored as the full hash)
args_version_commit() {
  VERSION="${1:-}"; COMMIT="${2:-}"
  [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]] || die "usage: $(basename "$0") <version> <commit>"
  COMMIT="$(git -C "$BS_REPO" rev-parse --verify --quiet "$COMMIT^{commit}")" || die "commit not found in $BS_REPO"
  need BS_WORK
  mkdir -p "$BS_WORK/out" "$BS_WORK/tmp"
  # no installer is built while a tracker item of this release is open (tools/release/tracker_check.py)
  python -I "$BS_REPO/tools/release/tracker_check.py" "$VERSION" || die "tracker items of $VERSION are open"
  # nor while a shipped language pack is incomplete or made for another version (tools/release/lang_gate.py)
  python -I "$BS_REPO/tools/release/lang_gate.py" check "$VERSION" --commit "$COMMIT" || die "language packs of $VERSION are not ready"
}
# the notes of this release: $BS_WORK/notes-<version>.txt (own changes only)
notes_file() { echo "$BS_WORK/notes-$VERSION.txt"; }
# A clean worktree of COMMIT in <dir> (which must be an empty or absent folder under BS_WORK) with the catalog chosen by
# BS_CATALOG_FROM. The folder is not deleted here: the caller removes an old worktree with `git worktree remove --force`.
make_tree() {  # make_tree <dir>
  local dir="$1"
  [ ! -e "$dir" ] || die "$dir exists: remove the old worktree first (git worktree remove --force)"
  git -C "$BS_REPO" worktree prune
  git -C "$BS_REPO" worktree add --detach "$dir" "$COMMIT" > /dev/null 2>&1 || die "worktree failed"
  case "$BS_CATALOG_FROM" in
    tag) ;;
    snapshot) need BS_CATALOG_SNAPSHOT; python "$HERE/catalog_snapshot.py" extract "$BS_CATALOG_SNAPSHOT" "$dir/ui/public/catalog" || die "catalog snapshot" ;;
    worktree) git -C "$BS_REPO" diff --quiet -- ui/public/catalog || echo "NOTE: the working tree's catalog differs from the commit; this build is not reproducible from the tag" >&2
              python "$HERE/catalog_snapshot.py" copy "$BS_REPO/ui/public/catalog" "$dir/ui/public/catalog" || die "catalog copy" ;;
    *) die "BS_CATALOG_FROM must be tag, snapshot or worktree" ;;
  esac
  [ -z "${BS_VENDOR_DIR:-}" ] || python "$HERE/catalog_snapshot.py" copy "$BS_VENDOR_DIR" "$dir/vendor" || die "vendor copy"
  python "$HERE/build_manifest.py" write "$dir" --version "$VERSION" --commit "$COMMIT" --catalog-from "$BS_CATALOG_FROM" --out "$BS_WORK/out/build-manifest-$VERSION.json" || die "build manifest"
}
