#!/bin/bash
# Linux packages: the Ubuntu deb patch and AppImage, and the Arch patch, each in a clean WSL2 distro that lives under BS_WORK
# (nothing grows the system disk). Run in Git Bash on Windows:   bash scripts/release/build-linux.sh <version> <commit>
# On a Linux build machine run wsl-ubuntu.sh and wsl-arch.sh directly, as root in a clean container or VM.
# Needs release.env: BS_WORK, BS_BASE_DEB, BS_BASE_ARCH, the key. Uses ubuntu-base and the Arch bootstrap (checksums checked).
. "$(dirname "$0")/lib.sh"
args_version_commit "$@"
need BS_BASE_DEB BS_BASE_ARCH
[ -f "$BS_KEY_FILE" ] || die "the signing key file is missing: $BS_KEY_FILE"
[ -f "$(notes_file)" ] || die "write the release notes first: $(notes_file)"
export BS_REPO BS_WORK BS_KEY_FILE BS_BASE_VERSION BS_BASE_DEB BS_BASE_ARCH BS_CATALOG_FROM BS_CATALOG_SNAPSHOT
export BS_HERE="$HERE" BS_NOTES="$(notes_file)"
exec python "$HERE/build_linux.py" "$VERSION" "$COMMIT"
