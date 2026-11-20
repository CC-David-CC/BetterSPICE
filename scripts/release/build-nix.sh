#!/bin/bash
# NixOS: the flake tarball and the full closure, built in a clean Arch distro with Nix, then imported into a second clean distro
# as a test (nothing is built there). Run in Git Bash:   bash scripts/release/build-nix.sh <version> <commit>
# Needs release.env: BS_WORK, BS_NIX_LIBRARY_ZIP. Outputs in $BS_WORK/nix-<version>/out. Then: python scripts/release/nix_publish.py <version>
. "$(dirname "$0")/lib.sh"
args_version_commit "$@"
need BS_NIX_LIBRARY_ZIP
N="$BS_WORK/nix-$VERSION"; mkdir -p "$N/out" "$N/pub"
ROOTFS="$BS_WORK/dl/arch-rootfs.tar"
[ -f "$ROOTFS" ] || die "$ROOTFS is missing: run build-linux.sh once (it makes the Arch root filesystem), or put one there"
step "source tarball of $COMMIT"
git -C "$BS_REPO" archive --format=tar -o "$N/src.tar" "$COMMIT" -- . ':!library' ':!projects' ':!review' ':!tools' ':!ui-mockups' ':!research' ':!.tracker' ':!.claude' ':!vendor'
# the environment file both distros read
{
  echo "W='$(wslp "$N")'"; echo "VERSION='$VERSION'"; echo "COMMIT='$COMMIT'"; echo "LIBZIP='$(wslp "$BS_NIX_LIBRARY_ZIP")'"
  echo "REPO='$(wslp "$BS_REPO")'"; echo "CATALOG_FROM='$BS_CATALOG_FROM'"; echo "CATALOG_SNAPSHOT='$(wslp "${BS_CATALOG_SNAPSHOT:-}")'"; echo "HERE='$(wslp "$HERE")'"
  [ -z "${BS_MIRROR_RULES:-}" ] || echo "CHECK_PATTERNS='$(wslp "$BS_MIRROR_RULES")/public-check.txt'"
} > "$N/env.sh"
for f in nix-build-inside.sh nix-import-inside.sh; do python -c "import sys;p=sys.argv[1];b=open(p,'rb').read().replace(b'\r\n',b'\n');open(p,'wb').write(b)" "$HERE/$f"; done
export MSYS_NO_PATHCONV=1
D="$BS_WORK/wsl"; mkdir -p "$D"
step "build distro"
wsl --unregister "BSN-$VERSION" > /dev/null 2>&1
wsl --import "BSN-$VERSION" "$D/BSN-$VERSION" "$ROOTFS" --version 2
wsl -d "BSN-$VERSION" -u root -- bash "$(wslp "$HERE")/nix-build-inside.sh" "$(wslp "$N")/env.sh" > "$N/build.log" 2>&1; echo "nix build exit $?"
grep -E "NIX DONE|EXPORT DONE|ZSTD-OK|error" "$N/build.log" | tail -5
step "import on a second clean distro"
wsl --unregister "BSI-$VERSION" > /dev/null 2>&1
wsl --import "BSI-$VERSION" "$D/BSI-$VERSION" "$ROOTFS" --version 2
wsl -d "BSI-$VERSION" -u root -- bash "$(wslp "$HERE")/nix-import-inside.sh" "$(wslp "$N")/env.sh" > "$N/import.log" 2>&1; echo "nix import exit $?"
grep -E "VERIFY-OK|IMPORT DONE|files with personal data|FAIL" "$N/import.log" | tail -6
wsl --unregister "BSN-$VERSION" > /dev/null 2>&1; wsl --unregister "BSI-$VERSION" > /dev/null 2>&1
python -c "import shutil,sys;[shutil.rmtree(p,ignore_errors=True) for p in sys.argv[1:]]" "$D/BSN-$VERSION" "$D/BSI-$VERSION"
ls -la "$N/out" | cut -c25-
step "NIX DONE"
