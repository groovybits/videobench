#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/Tape.swift Sources/TapePair.swift Sources/Ratings.swift \
    tests/ratings/main.swift -o "$tmp/check"
"$tmp/check" save "$tmp"
"$tmp/check" reopen "$tmp"
"$tmp/check" verify "$tmp"
