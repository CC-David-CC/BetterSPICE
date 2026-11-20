#!/bin/bash
# Inside a clean Arch distro, as root: the PKGBUILD's own prepare() and build(), its package tree, the Arch update patch.
# Started by build-linux.sh.
set -e
. "$(dirname "$0")/lib-wsl.sh" "$1"
step setup
sed -i 's/^#Server = https:\/\/geo.mirror.pkgbuild.com/Server = https:\/\/geo.mirror.pkgbuild.com/' /etc/pacman.d/mirrorlist
sed -i 's/^#ParallelDownloads.*/ParallelDownloads = 5/' /etc/pacman.conf
grep -q DisableSandbox /etc/pacman.conf || sed -i '/^\[options\]/a DisableSandbox' /etc/pacman.conf
pacman-key --init >/dev/null 2>&1; pacman-key --populate archlinux >/dev/null 2>&1
pacman -Syu --noconfirm --needed base-devel git rust rust-wasm nodejs npm unzip pkgconf webkit2gtk-4.1 gtk3 libsoup3 openssl ngspice xdg-utils zstd ttf-dejavu python 2>&1 | tail -1
id tester >/dev/null 2>&1 || useradd -m tester
B=/home/tester/w; rm -rf $B; mkdir -p $B/BetterSPICE-$VERSION "$W/out"
tar xf "$W/src-$VERSION.tar" -C $B/BetterSPICE-$VERSION
cd $B/BetterSPICE-$VERSION || exit 1
place_catalog "$B/BetterSPICE-$VERSION"
mkdir -p target/update-stage; printf '{"repo":"%s","token":""}' "$GITHUB_REPO" > target/update-stage/update.json
cp "$W/PKGBUILD-$VERSION" $B/PKGBUILD
chown -R tester:tester $B
cat > /tmp/b.sh <<'EOS'
set -e
cd /home/tester/w || exit 1
srcdir=$PWD; export CARGO_BUILD_JOBS=6 MAKEFLAGS=-j6 HOME=/home/tester
pkgdir=/nonexistent
. ./PKGBUILD
cd "$srcdir" || exit 1; prepare
cd "$srcdir" || exit 1; build
cd "$srcdir"/BetterSPICE-* || exit 1
rm -rf /home/tester/usr; cp -a target/release/bundle/deb/BetterSPICE_*/data/usr /home/tester/usr
install -Dm755 target/release/bspice /home/tester/usr/bin/bspice
rm -rf /home/tester/usr/lib/BetterSPICE/vendor
/home/tester/usr/bin/bspice --version
CARGO_TARGET_DIR=/home/tester/t-patch cargo build -p bs-update --release --bin bs-patch 2>&1 | tail -1
EOS
step "prepare and build, as the PKGBUILD does"
su tester -c 'bash /tmp/b.sh' 2>&1 | tail -14 | cut -c1-170
BSP=/home/tester/t-patch/release/bs-patch
cp $BSP "$W/out/bs-patch-arch"
step "trees and patch"
T=/root/trees; rm -rf $T; mkdir -p $T/old
tar --zstd -xf "$BASE_ARCH" -C $T/old usr
rm -f $T/old/usr/lib/BetterSPICE/update.json /home/tester/usr/lib/BetterSPICE/update.json
$BSP make --base $T/old/usr --new /home/tester/usr --version "$VERSION" --from "$BASE_VERSION" --platform linux-arch-x86_64 --commit ${COMMIT:0:8} --date $(date +%F) --key "$KEY" --notes-file "$NOTES" --runner $BSP --out "$W/out/BetterSPICE-$VERSION-Arch-Patch"
$BSP info "$W/out/BetterSPICE-$VERSION-Arch-Patch" | grep -E "^  [0-9a-f]{64}|removed|files," | cut -c1-110
rm -rf $T
echo ARCH-BUILT
