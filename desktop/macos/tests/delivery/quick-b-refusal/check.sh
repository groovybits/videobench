#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
tmp=$(mktemp -d "$PWD/tests/delivery/quick-b-refusal/run.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
export TMPDIR="$tmp"
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=640x360:rate=24:duration=2 \
    -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:v libx264 -threads 1 -pix_fmt yuv420p "$tmp/source.mp4"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$tmp/cache" \
    Sources/StaticServer.swift Sources/SelectedFile.swift Sources/VMAFJob.swift Sources/MovieReader.swift \
    Sources/QuickEncodes.swift Sources/PlaybackCopy.swift Sources/AV1ReviewFile.swift Sources/DeliveryEncode.swift \
    Sources/CameraTake.swift tests/delivery/quick-b-refusal/main.swift -o "$tmp/check"
"$tmp/check" "$tmp"
