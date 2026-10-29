#!/bin/bash
# Builds the Windows "BetterSPICE Model Library" setup around the model zip (scripts/installer/pack-model-library.py)
# with the NSIS that Tauri downloads (%LOCALAPPDATA%\tauri\NSIS).
#   bash scripts/installer/build-model-setup.sh <BetterSPICE-Model-Library-x.zip> <out-setup.exe> [version]
set -euo pipefail
ZIP=$(cygpath -w "$(realpath "$1")")
OUT=$(cygpath -w "$(realpath -m "$2")")
VER=${3:-$(node -p "require('$(dirname "$0")/../../src-tauri/tauri.conf.json').version")}
ROOT=$(cygpath -w "$(realpath "$(dirname "$0")/../..")")
MAKENSIS="$LOCALAPPDATA/tauri/NSIS/makensis.exe"
[ -x "$MAKENSIS" ] || MAKENSIS="$LOCALAPPDATA/tauri/NSIS/Bin/makensis.exe"
"$MAKENSIS" -V2 "-DZIP=$ZIP" "-DOUTFILE=$OUT" "-DVERSION=$VER" "-DROOT=$ROOT" "$(cygpath -w "$(dirname "$0")/model-library.nsi")"
ls -la "$2"
