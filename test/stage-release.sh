#!/usr/bin/env bash
set -euo pipefail

work=$(mktemp -d "$(pwd -P)/.release-test.XXXXXXXX")
trap '[[ $work == "$(pwd -P)"/.release-test.* ]] && rm -rf -- "$work"' EXIT
src="$work/downloads"
out="$work/release"
mkdir -p "$src"/{windows-{arm64,x64},macos-{arm64,x64},linux/{deb,appimage}}
for arch in x64 arm64; do
    printf 'win %s' "$arch" > "$src/windows-$arch/hibiki-$arch.exe"
    printf 'mac %s' "$arch" > "$src/macos-$arch/Hibiki-$arch.dmg"
done
printf 'deb' > "$src/linux/deb/hibiki.deb"
printf 'app' > "$src/linux/appimage/Hibiki.AppImage"

"$BASH" scripts/stage-release.sh "$src" "$out"
test "$(wc -l < "$out/SHA256SUMS.txt")" -eq 6
(cd "$out" && sha256sum --check SHA256SUMS.txt)
mv "$src/linux/deb/hibiki.deb" "$work/"
if "$BASH" scripts/stage-release.sh "$src" "$work/incomplete" 2>/dev/null; then
    echo "Incomplete release was accepted" >&2
    exit 1
fi
