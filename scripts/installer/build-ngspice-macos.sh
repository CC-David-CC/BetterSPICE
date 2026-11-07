#!/bin/bash
# Builds ngspice 47 as a shared library for the Mac app, laid out like vendor/ngspice/bin on the other systems:
#   <dest>/libngspice.dylib, <dest>/lib/ngspice/*.cm, <dest>/share/ngspice/scripts/spinit
# Usage: scripts/installer/build-ngspice-macos.sh <dest> [jobs]
# No OpenMP and no OSDI (which turns OpenMP on): Apple's compiler has no OpenMP, and bundling libomp is one more library to sign. ngspice evaluates devices on one thread, and compiled Verilog-A models do not load.
set -euo pipefail
mkdir -p "$1"
DEST=$(cd "$1" && pwd)
JOBS=${2:-2}
VER=47
WORK=${NGSPICE_WORK:-$HOME/ngspice-build}
mkdir -p "$WORK"
cd "$WORK"
[ -f ngspice-$VER.tar.gz ] || curl -fsSL -o ngspice-$VER.tar.gz "https://downloads.sourceforge.net/project/ngspice/ng-spice-rework/$VER/ngspice-$VER.tar.gz"
rm -rf ngspice-$VER && tar -xzf ngspice-$VER.tar.gz
cd ngspice-$VER
mkdir -p release && cd release
../configure --prefix="$WORK/prefix" --with-ngshared --enable-xspice --enable-cider --enable-osdi \
  --disable-debug --without-x --with-readline=no --with-fftw3=no CFLAGS="-O2 -fno-math-errno" > configure.log 2>&1 || { tail -30 configure.log; exit 1; }
make -j"$JOBS" > make.log 2>&1 || { tail -30 make.log; exit 1; }
make install > /dev/null
P="$WORK/prefix"
cp -L "$P/lib/libngspice.dylib" "$DEST/libngspice.dylib"
install_name_tool -id @rpath/libngspice.dylib "$DEST/libngspice.dylib"
mkdir -p "$DEST/lib/ngspice" "$DEST/share/ngspice/scripts"
cp "$P"/lib/ngspice/*.cm "$DEST/lib/ngspice/"
# the codemodel lines name the build prefix: dropped, bs-ngspice loads <dest>/lib/ngspice/*.cm itself when spinit names none
sed '/^[[:space:]]*codemodel[[:space:]]/d' "$P/share/ngspice/scripts/spinit" > "$DEST/share/ngspice/scripts/spinit"
# install_name_tool breaks a signature; arm64 runs nothing unsigned
codesign -f -s - "$DEST/libngspice.dylib" "$DEST"/lib/ngspice/*.cm
echo "ngspice-$VER (built from source, $(date +%F), configure: --with-ngshared --enable-xspice --enable-cider --enable-osdi; no OpenMP)" > "$DEST/VERSION.txt"
echo "[ngspice] $DEST: $(du -sh "$DEST" | cut -f1)"; otool -L "$DEST/libngspice.dylib"
