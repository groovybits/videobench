#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/TransportMovie.swift \
    tests/selected-program/main.swift -o "$tmp/check"
status=0
for codec in h264 mpeg2video; do
    ffmpeg -nostdin -v error \
        -f lavfi -i color=black:size=320x180:rate=25:duration=1 \
        -f lavfi -i sine=frequency=330:sample_rate=48000:duration=1 \
        -f lavfi -i testsrc2=size=320x180:rate=25:duration=1 \
        -f lavfi -i sine=frequency=880:sample_rate=48000:duration=1 \
        -map 0:v -map 1:a -map 2:v -map 3:a \
        -c:v "$codec" -threads:v 2 -g 12 -bf 0 -pix_fmt yuv420p -c:a mp2 -ac 2 \
        -streamid 0:256 -streamid 1:257 -streamid 2:512 -streamid 3:514 \
        -program program_num=101:st=0:st=1 -program program_num=202:st=2:st=3 "$tmp/$codec.ts"
    if "$tmp/check" "$tmp/$codec.ts" "$tmp/$codec.mp4"; then
        python3 -IB tests/selected-program/verify.py "$tmp/$codec.ts" "$tmp/$codec.mp4" || status=1
    else
        echo "FAIL native selection: $codec" >&2
        status=1
    fi
done
exit "$status"
