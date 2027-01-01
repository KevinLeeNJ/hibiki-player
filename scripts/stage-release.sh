#!/usr/bin/env bash
set -euo pipefail

# Linux bundles retain deb/ and appimage/ inside their Actions artifact.
shopt -s globstar failglob
mkdir -- "$2"
cp -- "$1"/**/*.{exe,dmg,deb,AppImage} "$2/"
cd -- "$2"
sha256sum -- * > SHA256SUMS.txt
sha256sum --check SHA256SUMS.txt
