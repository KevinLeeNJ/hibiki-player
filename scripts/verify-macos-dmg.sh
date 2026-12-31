#!/bin/bash
set -euo pipefail

verify_image() (
    local image=$1 mount_dir
    hdiutil verify "$image"
    mount_dir=$(mktemp -d)
    trap 'rmdir "$mount_dir"' EXIT
    hdiutil attach -readonly -nobrowse -mountpoint "$mount_dir" "$image"
    trap 'hdiutil detach "$mount_dir" && rmdir "$mount_dir"' EXIT
    codesign --verify --deep --strict --verbose=2 -R='identifier "org.hibiki.player"' "$mount_dir/Hibiki.app"
)

for image in "${@:?Expected at least one macOS DMG}"; do
    verify_image "$image"
done
