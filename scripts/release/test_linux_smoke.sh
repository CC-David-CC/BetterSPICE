#!/bin/bash
# Linux smoke run of a built AppImage: the CLI and a headless start of the app, as root in a throwaway distro (WSL: started
# by tools/test/linux-smoke.py, which makes and removes the distro). The checks are scripts/release/smoke_core.sh.
#   bash test_linux_smoke.sh <BetterSPICE-<version>-Linux-x86_64.AppImage> <version> [<repo checkout as the distro sees it>]
# Checks: the AppImage unpacks; bspice --version is <version>; bspice validate and op on a divider (V(OUT) = 2.5 V); a
# transient of an RC reaches 1 - 1/e at t = RC; bspice verify of three verification circuits against the AppImage's own
# ngspice; the app starts on an X server of its own (Xvfb, never WSLg: DISPLAY and WAYLAND_DISPLAY are cleared, so no
# window can reach the Windows desktop), answers on its control API (bspice app status), logs its start-up, and stops.
# Run it through tools/test/linux-smoke.py: that one checks free RAM first and shuts the WSL VM down afterwards (wsl
# --shutdown, only when no distribution runs), since the VM keeps gigabytes of page cache after a distro stops.
APPIMAGE=$1; VERSION=$2; REPO=${3:-}
[ -f "$APPIMAGE" ] && [ -n "$VERSION" ] || { echo "usage: test_linux_smoke.sh <AppImage> <version> [repo]"; exit 2; }
HERE=$(cd "$(dirname "$0")" && pwd)
export HOME=/root
unset DISPLAY WAYLAND_DISPLAY XDG_RUNTIME_DIR PULSE_SERVER
T=/root/smoke; rm -rf $T; mkdir -p $T; cd $T || exit 1
cp "$APPIMAGE" $T/app.AppImage; chmod 755 $T/app.AppImage
timeout 300 ./app.AppImage --appimage-extract > /dev/null 2>&1; R=$?
[ $R = 0 ] && echo "PASS the AppImage unpacks" || echo "FAIL the AppImage unpacks: exit $R"
SQ=$T/squashfs-root
BS=$(ls $SQ/usr/bin/bspice 2>/dev/null || find $SQ -name bspice -type f | head -1)
APP=$(ls $SQ/usr/bin/betterspice 2>/dev/null || find $SQ -name betterspice -type f | head -1)
# the app starts through the AppImage's own AppRun, as the AppImage does (it sets the paths WebKitGTK's helper processes are
# found by: the bare binary crashed spawning WebKitNetworkProcess)
RUN=$SQ/AppRun; [ -x "$RUN" ] || RUN=$APP
if command -v Xvfb > /dev/null; then
  start_app() { Xvfb :93 -screen 0 1600x1000x24 -nolisten tcp > $T/xvfb.log 2>&1 & XP=$!; sleep 1
    DISPLAY=:93 BSPICE_PORT=$1 WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1 timeout 120 "$RUN" > $T/app.out 2>&1 < /dev/null & AP=$!; }
else
  # no X server here: the start is reported as a failure of this distro's setup, not of the app
  echo "SKIP the headless app start (no Xvfb in this distro: apt-get install xvfb): skipped"
  start_app() { AP=0; }
  NO_APP=1
fi
. "$HERE/smoke_core.sh"
R2=$?
[ -n "$XP" ] && { kill $XP 2>/dev/null; wait $XP 2>/dev/null; }
exit $R2
