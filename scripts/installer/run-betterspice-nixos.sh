#!/usr/bin/env bash
# Runs the BetterSPICE Full AppImage on NixOS (fallback when the native Nix package is not used).
#
# NixOS keeps the graphics drivers in /run/opengl-driver and the Nix store, which the AppImage's bundled libraries do
# not see; WebKitGTK's DMA-BUF renderer then aborts with "Could not create GBM EGL display: EGL_NOT_INITIALIZED".
# This runs the AppImage through appimage-run with WEBKIT_DISABLE_DMABUF_RENDERER=1 (WebKitGTK still renders and runs
# WebGL on the GPU; only the DMA-BUF path is off). Releases after 2026-10-31 set that default themselves.
#
# Usage: ./run-betterspice-nixos.sh [file.bsc ...]
#   The AppImage is looked for next to this script and one folder up, or named by BETTERSPICE_APPIMAGE.
#   appimage-run comes from PATH (environment.systemPackages = [ pkgs.appimage-run ], or programs.appimage.enable),
#   else from `nix run nixpkgs#appimage-run` (needs flakes).
#   WEBKIT_DISABLE_DMABUF_RENDERER=0 ./run-betterspice-nixos.sh   tries the DMA-BUF renderer anyway.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

img=${BETTERSPICE_APPIMAGE:-}
if [ -z "$img" ]; then
  shopt -s nullglob
  for c in "$here"/BetterSPICE-*-Linux-Full-x86_64.AppImage "$here"/../BetterSPICE-*-Linux-Full-x86_64.AppImage \
           "$here"/BetterSPICE-*-x86_64.AppImage "$here"/../BetterSPICE-*-x86_64.AppImage; do
    img=$c
    break
  done
  shopt -u nullglob
fi
if [ -z "$img" ] || [ ! -f "$img" ]; then
  echo "BetterSPICE AppImage not found next to $0 or one folder up." >&2
  echo "Put BetterSPICE-0.2.0-beta-Linux-Full-x86_64.AppImage there, or set BETTERSPICE_APPIMAGE=/path/to/it." >&2
  exit 1
fi

export WEBKIT_DISABLE_DMABUF_RENDERER=${WEBKIT_DISABLE_DMABUF_RENDERER:-1}

if command -v appimage-run >/dev/null 2>&1; then
  exec appimage-run "$img" "$@"
fi
if command -v nix >/dev/null 2>&1; then
  echo "appimage-run is not on PATH; using nix run nixpkgs#appimage-run" >&2
  exec nix --extra-experimental-features 'nix-command flakes' run nixpkgs#appimage-run -- "$img" "$@"
fi
echo "appimage-run not found. On NixOS: environment.systemPackages = [ pkgs.appimage-run ]; (or nix-shell -p appimage-run)" >&2
exit 1
