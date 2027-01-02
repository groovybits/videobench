#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
fixtures=../../.scratch/damage
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$tmp/cache" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/TransportMovie.swift \
    tests/transport/damage/main.swift -o "$tmp/check"
TMPDIR="$tmp" "$tmp/check" "$fixtures"
