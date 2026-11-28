#!/bin/bash
# V5 (1.0.0): the macOS smoke test, run on the Codemagic Mac build right after the .app is built (codemagic.yaml, step
# "Smoke test"), with the checks of scripts/release/smoke_core.sh: bspice --version, validate and op on a divider
# (V(OUT) = 2.5 V), an RC transient (1 - 1/e at t = RC), bspice verify of three verification circuits against the bundled
# ngspice, and the app itself started in the build machine's session, answering on its control API (bspice app status),
# logging its start-up and stopping again.
#   bash tools/qa/mac-smoke.sh <BetterSPICE.app> <version> [<repo checkout>]
APPDIR=$1; VERSION=$2; REPO=${3:-}
[ -d "$APPDIR" ] && [ -n "$VERSION" ] || { echo "usage: mac-smoke.sh <BetterSPICE.app> <version> [repo]"; exit 2; }
HERE=$(cd "$(dirname "$0")/../../scripts/release" && pwd)
BS="$APPDIR/Contents/MacOS/bspice"
APP="$APPDIR/Contents/MacOS/betterspice"
T=$(mktemp -d)
start_app() { BSPICE_PORT=$1 "$APP" > $T/app.out 2>&1 < /dev/null & AP=$!; }
. "$HERE/smoke_core.sh"
