#!/bin/bash
# The build chain of one release, one platform after the other (Windows and WSL builds at the same time crashed the WSL VM before):
# Windows patch and its test, Linux deb / Arch patches and AppImage, the NixOS flake and closure with an import test.
#   bash scripts/release/chain.sh <version> <commit>       (commit = the commit that carries the version, tagged or about to be)
# It builds and tests; it publishes nothing. Publishing is release.py (docs/RELEASING.md, step 9). Each step writes its own log in
# $BS_WORK/logs. Stops at the first failed step.
. "$(dirname "$0")/lib.sh"
args_version_commit "$@"
L="$BS_WORK/logs"; mkdir -p "$L"
run() {  # run <name> <command...>
  local n="$1"; shift
  step "$n"
  "$@" > "$L/$n-$VERSION.log" 2>&1; local rc=$?
  echo "$n exit $rc ($L/$n-$VERSION.log)"
  [ $rc = 0 ] || exit $rc
}
run windows bash "$HERE/build-windows.sh" "$VERSION" "$COMMIT"
run linux bash "$HERE/build-linux.sh" "$VERSION" "$COMMIT"
run nix bash "$HERE/build-nix.sh" "$VERSION" "$COMMIT"
ls -la "$BS_WORK/out" | cut -c25-
cp "$BS_WORK/out/build-manifest-$VERSION.json" "$BS_WORK/out/build-manifest-$VERSION.json.keep" 2>/dev/null
step "CHAIN DONE: now the tests (test_windows_patch.py, test_linux_patch.sh) and then docs/RELEASING.md step 8"
