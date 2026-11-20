#!/bin/bash
# The Linux update patch on the real older package, in a clean distro, as root. Prints no token.
#   bash test_linux_patch.sh deb|arch <version> <base package> <patch file> <other platform's patch> [personal-data patterns file]
# Pass paths as the distro sees them (WSL: /mnt/d/...). Checks: the patch applies and the version changes, a copy's own update.json
# stays byte for byte, a second run changes nothing, the other platform's patch is refused, no personal data in the installed files.
K=$1; VERSION=$2; BASE=$3; PATCH_FILE=$4; OTHER_FILE=$5; PATTERNS=${6:-}
[ -n "$K" ] && [ -n "$VERSION" ] && [ -f "$BASE" ] && [ -f "$PATCH_FILE" ] && [ -f "$OTHER_FILE" ] || { echo "usage: test_linux_patch.sh deb|arch <version> <base package> <patch> <other patch> [patterns]"; exit 2; }
J=/usr/lib/BetterSPICE/update.json
F=0
ok() { if [ "$2" = 0 ]; then echo "PASS $1${3:+: $3}"; else echo "FAIL $1${3:+: $3}"; F=$((F+1)); fi; }
mkdir -p /root/t; chmod 755 /root /root/t
if [ "$K" = deb ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get -o Acquire::ForceIPv4=true update -qq >/dev/null 2>&1
  cp "$BASE" /root/t/base.deb
  apt-get -o Acquire::ForceIPv4=true install -y -qq --no-install-recommends /root/t/base.deb ca-certificates >/root/apt.log 2>&1 || tail -5 /root/apt.log
else
  sed -i 's/^#Server = https:\/\/geo.mirror.pkgbuild.com/Server = https:\/\/geo.mirror.pkgbuild.com/' /etc/pacman.d/mirrorlist
  grep -q DisableSandbox /etc/pacman.conf || sed -i '/^\[options\]/a DisableSandbox' /etc/pacman.conf
  pacman-key --init >/dev/null 2>&1; pacman-key --populate archlinux >/dev/null 2>&1
  pacman -Syu --noconfirm --needed diffutils >/dev/null 2>&1
  cp "$BASE" /root/t/base.pkg.tar.zst
  pacman -U --noconfirm /root/t/base.pkg.tar.zst >/dev/null 2>&1
fi
cp "$PATCH_FILE" /root/t/patch; cp "$OTHER_FILE" /root/t/other; chmod 755 /root/t/*
TOK="ghp_TEST_TOKEN_not_real_0123456789"
printf '{"repo":"o/r","token":"%s"}' "$TOK" > /tmp/own.json
mkdir -p "$(dirname $J)"; cp /tmp/own.json $J
last() { grep -v '^$' /tmp/o | tail -${1:-1} | cut -c1-120 | paste -sd'|'; }
grep -qF "$TOK" /root/t/patch; [ $? = 1 ]; ok 'the published patch does not hold a token' $?
/root/t/patch --yes >/tmp/o 2>&1; rc=$?; bspice --version | grep -q "^bspice $VERSION"; [ $rc = 0 ] && [ $? = 0 ]; ok "the base package patches to $VERSION" $? "$(last 2)"
cmp -s $J /tmp/own.json; ok 'its own update.json is byte for byte the same' $?
/root/t/patch --yes >/tmp/o 2>&1; grep -q 'Done: 0 files' /tmp/o; ok 'a second run changes nothing' $?
/root/t/other --yes >/tmp/o 2>&1; grep -q 'this patch is for' /tmp/o; ok "the other platform's patch is refused" $? "$(last)"
if [ -n "$PATTERNS" ] && [ -f "$PATTERNS" ]; then
  N=$(grep -rlaiE -f "$PATTERNS" /usr/lib/BetterSPICE /usr/bin/bspice /usr/bin/betterspice 2>/dev/null | wc -l); [ "$N" = 0 ]; ok 'no personal data in the installed files' $? "$N files"
fi
echo "FAILED: $F"
[ "$F" = 0 ]
