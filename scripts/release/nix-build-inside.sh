#!/bin/bash
# Inside a clean Arch distro, as root (started by build-nix.sh): the flake tarball, the Nix build of the app, wasm and models, and
# the exported closure.
set -e
. "$1"
step() { echo "=== $(date +%H:%M:%S) $1"; }
step setup
sed -i 's/^#Server = https:\/\/geo.mirror.pkgbuild.com/Server = https:\/\/geo.mirror.pkgbuild.com/' /etc/pacman.d/mirrorlist
sed -i 's/^#ParallelDownloads.*/ParallelDownloads = 5/' /etc/pacman.conf
grep -q DisableSandbox /etc/pacman.conf || sed -i '/^\[options\]/a DisableSandbox' /etc/pacman.conf
pacman-key --init >/dev/null 2>&1
pacman-key --populate archlinux >/dev/null 2>&1
pacman -Syu --noconfirm --needed sudo nodejs zstd nix python 2>&1 | tail -3
pacman -Q | grep -E "webkit|ngspice|gtk3|betterspice" || echo "(none of webkit/ngspice/gtk3/betterspice installed: clean)"

step tarball
S=/root/nix-src; rm -rf $S; mkdir -p $S/betterspice-flake-$VERSION; cd $S/betterspice-flake-$VERSION || exit 1
tar xf "$W/src.tar" --wildcards flake.nix flake.lock default.nix Cargo.toml Cargo.lock 'crates' 'docs/SYMBOLS.md' 'docs/manual/BetterSPICE-User-Manual.pdf' 'examples' 'nix' 'parts' 'src-tauri' 'ui' 'verification' 'web/mcp-tools.json' 'web/share-tags.js'
case "$CATALOG_FROM" in
  tag) ;;
  snapshot) python3 "$HERE/catalog_snapshot.py" extract "$CATALOG_SNAPSHOT" ui/public/catalog ;;
  worktree) python3 "$HERE/catalog_snapshot.py" copy "$REPO/ui/public/catalog" ui/public/catalog ;;
esac
rm -rf ui/public/catalog/model-status
cd $S || exit 1; tar --owner=0 --group=0 --numeric-owner --sort=name -czf "$W/out/betterspice-flake-$VERSION.tar.gz" betterspice-flake-$VERSION
rm -rf $S
ls -la "$W/out/"

step build
export HOME=/root
mkdir -p /etc/nix; printf 'experimental-features = nix-command flakes\nbuild-users-group =\ncores = 6\nmax-jobs = 1\n' > /etc/nix/nix.conf
mkdir -p /root/flake; cd /root/flake || exit 1; rm -rf betterspice-flake-$VERSION && tar xzf "$W/out/betterspice-flake-$VERSION.tar.gz"
# the library zip the flake expects, added to the store by name and hash
cp "$LIBZIP" "/root/$(basename "$LIBZIP")"
nix-store --add-fixed sha256 "/root/$(basename "$LIBZIP")"
rm "/root/$(basename "$LIBZIP")"
cd /root/flake/betterspice-flake-$VERSION || exit 1
nice nix build .#betterspice-wasm --no-link -L 2>&1 | tail -8
nice nix build .#betterspice-models --no-link 2>&1 | tail -5
nice nix build .#betterspice --no-link -L 2>&1 | tail -60
nice nix build .#betterspice-full -o /root/result-full 2>&1 | tail -5
nix build .#betterspice -o /root/result-app 2>&1 | tail -3
nix build .#betterspice-models -o /root/result-models 2>&1 | tail -3
readlink -f /root/result-full /root/result-app /root/result-models
echo "NIX DONE $(date)"

step export
F=$(readlink -f /root/result-full)
echo $F
nix-store -qR $F | wc -l
nix path-info -S $F | cut -c1-200
nix-store --export $(nix-store -qR $F) | zstd -12 -T4 -q -o "$W/out/betterspice-full-closure-x86_64-linux.nar.zst"
zstd -t "$W/out/betterspice-full-closure-x86_64-linux.nar.zst" && echo ZSTD-OK
printf '%s\n%s\n%s\n' "$(readlink -f /root/result-full)" "$(readlink -f /root/result-app)" "$(readlink -f /root/result-models)" > "$W/out/STORE-PATHS.txt"
cat "$W/out/STORE-PATHS.txt"
echo "EXPORT DONE $(date)"
