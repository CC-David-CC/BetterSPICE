#!/bin/bash
# Inside a second clean Arch distro, as root (started by build-nix.sh): the closure is imported and nothing is built; the flake
# then builds nothing either; the installed files hold no personal data.
set -e
. "$1"
sed -i 's/^#Server = https:\/\/geo.mirror.pkgbuild.com/Server = https:\/\/geo.mirror.pkgbuild.com/' /etc/pacman.d/mirrorlist
sed -i 's/^#ParallelDownloads.*/ParallelDownloads = 5/' /etc/pacman.conf
grep -q DisableSandbox /etc/pacman.conf || sed -i '/^\[options\]/a DisableSandbox' /etc/pacman.conf
pacman-key --init >/dev/null 2>&1
pacman-key --populate archlinux >/dev/null 2>&1
pacman -Syu --noconfirm --needed sudo nodejs zstd nix 2>&1 | tail -3
pacman -Q | grep -E "webkit|ngspice|gtk3|betterspice" || echo "(none of webkit/ngspice/gtk3/betterspice installed: clean)"
mkdir -p /etc/nix; printf 'experimental-features = nix-command flakes\nbuild-users-group =\n' > /etc/nix/nix.conf
export HOME=/root
echo "== import $(date)"
zstd -dc "$W/out/betterspice-full-closure-x86_64-linux.nar.zst" | nix-store --import 2>&1 | tail -2
F=$(sed -n 1p "$W/out/STORE-PATHS.txt")
echo $F
nix-store --verify-path $F && echo VERIFY-OK
nix profile install $F 2>&1 | tail -2
export PATH=/root/.nix-profile/bin:$PATH
command -v bspice betterspice
bspice --version
echo "IMPORT DONE $(date)"
echo "--- the unchanged flake builds nothing"
mkdir -p /root/flake && tar xzf "$W/out/betterspice-flake-$VERSION.tar.gz" -C /root/flake
cd /root/flake/betterspice-flake-$VERSION || exit 1
time (nix build .#betterspice-full --no-link --print-out-paths 2>&1 | tail -3)
echo "--- personal data in the installed closure (the patterns come from the owner's check list when given)"
if [ -n "${CHECK_PATTERNS:-}" ] && [ -f "$CHECK_PATTERNS" ]; then
  N=$(grep -rlaiE -f "$CHECK_PATTERNS" $(sed -n 1,2p "$W/out/STORE-PATHS.txt") 2>/dev/null | wc -l); echo "files with personal data: $N"
else
  echo "files with personal data: not checked (set BS_MIRROR_RULES so public-check.txt is found)"
fi
echo NIX-IMPORT-DONE
