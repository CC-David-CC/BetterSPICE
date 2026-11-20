#!/bin/bash
# Inside a clean Ubuntu 24.04 distro, as root: the .deb update patch and the app-only AppImage. Started by build-linux.sh.
set -e
. "$(dirname "$0")/lib-wsl.sh" "$1"
export DEBIAN_FRONTEND=noninteractive
step setup
apt-get -o Acquire::ForceIPv4=true update -qq 2>&1 | tail -1
apt-get -o Acquire::ForceIPv4=true install -y -qq --no-install-recommends build-essential pkg-config curl file unzip xz-utils zstd python3 ca-certificates git libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev patchelf libfuse2t64 xdg-utils desktop-file-utils libgomp1 > /root/apt.log 2>&1 || { tail -20 /root/apt.log; exit 1; }
mkdir -p /opt/node22 && curl -sSL https://nodejs.org/dist/v22.23.4/node-v22.23.4-linux-x64.tar.xz | tar xJ -C /opt/node22 --strip-components=1
curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal -t wasm32-unknown-unknown 2>&1 | tail -1
export PATH=/opt/node22/bin:$HOME/.cargo/bin:$PATH
export CARGO_TARGET_DIR=$HOME/t CARGO_BUILD_JOBS=6 TMPDIR=$HOME/tmp APPIMAGE_EXTRACT_AND_RUN=1 BSPICE_PORT=1
mkdir -p $TMPDIR $HOME/src "$W/out"
cd $HOME/src || exit 1
tar xf "$W/src-$VERSION.tar"
place_catalog "$HOME/src"
step "ngspice from the base package (the same file, so it stays out of the update for old copies)"
mkdir -p /tmp/dbase vendor/ngspice; dpkg-deb -x "$BASE_DEB" /tmp/dbase
rm -rf vendor/ngspice/bin; cp -r /tmp/dbase/usr/lib/BetterSPICE/vendor/ngspice/bin vendor/ngspice/bin
mkdir -p target/update-stage; printf '{"repo":"%s","token":""}' "$GITHUB_REPO" > target/update-stage/update.json
step "npm ci"
(cd ui && npm ci --no-audit --no-fund 2>&1 | tail -1)
step "app-only"
(cd src-tauri && ../ui/node_modules/.bin/tauri build --config tauri.bundle.json --config tauri.update.json 2>&1 | tail -3 | cut -c1-160)
cp $CARGO_TARGET_DIR/release/bundle/deb/*.deb /tmp/app.deb
cp $CARGO_TARGET_DIR/release/bundle/appimage/*.AppImage "$W/out/BetterSPICE-$VERSION-Linux-x86_64.AppImage"
step "bs-patch"
CARGO_TARGET_DIR=$HOME/t-patch cargo build -p bs-update --release --bin bs-patch 2>&1 | tail -1
BSP=$HOME/t-patch/release/bs-patch
cp $BSP "$W/out/bs-patch-ubuntu"
step "trees and patch"
T=$HOME/trees; rm -rf $T; mkdir -p $T/old $T/new
dpkg-deb -x "$BASE_DEB" $T/old
dpkg-deb -x /tmp/app.deb $T/new
rm -f $T/old/usr/lib/BetterSPICE/update.json $T/new/usr/lib/BetterSPICE/update.json
$BSP make --base $T/old/usr --new $T/new/usr --version "$VERSION" --from "$BASE_VERSION" --platform linux-deb-x86_64 --commit ${COMMIT:0:8} --date $(date +%F) --key "$KEY" --notes-file "$NOTES" --runner $BSP --out "$W/out/BetterSPICE-$VERSION-Linux-deb-Patch"
$BSP info "$W/out/BetterSPICE-$VERSION-Linux-deb-Patch" | grep -E "^  [0-9a-f]{64}|removed|files," | cut -c1-110
rm -rf $T
echo UBUNTU-BUILT
