#!/bin/sh
# Run from desktop/macos. Add --score with the matching Homebrew suite installed.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/Experiment"
cp scripts/quick-encode.py ../../tools/framealign-lab ../../tools/encode-variants.py "$tmp/Experiment/"
ffmpeg -v error -nostdin -f lavfi -i testsrc2=size=1920x1080:rate=24 -frames:v 16 \
    -vf setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709 \
    -an -pix_fmt yuv420p -c:v libx264 -threads 2 -crf 13 -movflags +faststart "$tmp/master.mp4"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/VMAFJob.swift Sources/QuickEncodes.swift Sources/Tape.swift Sources/TapePair.swift \
    tests/quick-encode/TapeChecks.swift tests/quick-encode/main.swift -o "$tmp/check"
"$tmp/check" "$tmp/Experiment" "$tmp/master.mp4" "$@"
