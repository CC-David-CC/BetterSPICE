#!/bin/bash
# Builds ngspice 47 as a shared library for the Linux packages (the same version the Windows installer ships) and lays it
# out like vendor/ngspice/bin on Windows, which bs-ngspice expects next to the app's resources:
#   <dest>/libngspice.so                  the shared library (ngspice's shared API, dlopen'ed by bs-ngspice)
#   <dest>/lib/ngspice/*.cm               XSPICE code models (loaded by bs-ngspice when spinit's paths do not exist)
#   <dest>/share/ngspice/scripts/spinit   (SPICE_LIB_DIR = <dest>/share/ngspice)
# Usage: scripts/installer/build-ngspice-linux.sh <dest> [jobs]   e.g. vendor/ngspice/bin 2
# Needs: build-essential autoconf automake libtool bison flex curl. No X11, readline or FFTW: libngspice.so then
# depends on libc, libm and libgomp only (OpenMP as in the Windows DLL).
set -euo pipefail
DEST=$(realpath -m "$1")
JOBS=${2:-2}
VER=47
WORK=${NGSPICE_WORK:-$HOME/ngspice-build}
mkdir -p "$WORK" "$DEST"
cd "$WORK"
if [ ! -f ngspice-$VER.tar.gz ]; then
  curl -sSL -o ngspice-$VER.tar.gz "https://downloads.sourceforge.net/project/ngspice/ng-spice-rework/$VER/ngspice-$VER.tar.gz"
fi
rm -rf ngspice-$VER && tar -xzf ngspice-$VER.tar.gz
cd ngspice-$VER
mkdir -p release && cd release
../configure --prefix="$WORK/prefix" --with-ngshared --enable-xspice --enable-cider --enable-osdi --enable-openmp \
  --disable-debug --without-x --with-readline=no --with-fftw3=no CFLAGS="-O2 -fno-math-errno" >/dev/null
nice make -j"$JOBS" >/dev/null 2>&1 || nice make -j1
make install >/dev/null
P="$WORK/prefix"
cp -L "$P/lib/libngspice.so" "$DEST/libngspice.so"
mkdir -p "$DEST/lib/ngspice" "$DEST/share/ngspice/scripts"
cp "$P"/lib/ngspice/*.cm "$DEST/lib/ngspice/"
# the codemodel lines name the build prefix, which does not exist on the user's computer: dropped, bs-ngspice loads
# <dest>/lib/ngspice/*.cm itself when spinit names none (crates/bs-ngspice, codemodel_fallback)
sed '/^[[:space:]]*codemodel[[:space:]]/d' "$P/share/ngspice/scripts/spinit" > "$DEST/share/ngspice/scripts/spinit"
echo "ngspice-$VER (built from source, $(date +%F), configure: --with-ngshared --enable-xspice --enable-cider --enable-osdi --enable-openmp)" > "$DEST/VERSION.txt"
echo "[ngspice] $DEST: $(du -sh "$DEST" | cut -f1)"; ldd "$DEST/libngspice.so"
