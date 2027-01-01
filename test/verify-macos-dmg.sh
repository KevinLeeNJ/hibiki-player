#!/bin/bash
set -euo pipefail

# Run from the repository root with a signed Hibiki.app as the first argument.
app=${1:?Expected path to a signed Hibiki.app}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/stage"
ditto "$app" "$work/stage/Hibiki.app"
make_image() {
    hdiutil create -quiet -format UDZO -srcfolder "$work/stage" "$work/$1.dmg"
}

make_image valid
# Simulate the license prompt missing from plain hdiutil-created images.
(
    hdiutil() {
        if [[ $1 == attach ]]; then
            local answer
            read -r answer && [[ $answer == Y ]] || return 1
        fi
        command hdiutil "$@"
    }
    export -f hdiutil
    bash scripts/verify-macos-dmg.sh "$work/valid.dmg" </dev/null
)

# Repack after changing a sealed bundle, so only the app signature should fail.
echo 'unexpected' > "$work/stage/Hibiki.app/Contents/Resources/unsealed.txt"
make_image altered
if bash scripts/verify-macos-dmg.sh "$work/altered.dmg" > "$work/result" 2>&1; then
    echo 'Accepted a modified application' >&2
    exit 1
fi
cat "$work/result"
grep -q 'unsealed.txt' "$work/result"
