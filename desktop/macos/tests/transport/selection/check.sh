#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/TransportMovie.swift \
    tests/transport/selection/main.swift -o "$tmp/check"

# Same raster, distinct pictures. Reverse the PID order of the two 202 tracks.
ffmpeg -nostdin -v error \
    -f lavfi -i color=black:size=320x180:rate=25:duration=1 \
    -f lavfi -i sine=frequency=330:sample_rate=48000:duration=1 \
    -f lavfi -i testsrc2=size=320x180:rate=25:duration=1 \
    -itsoffset 0.12 -f lavfi -i sine=frequency=660:sample_rate=48000:duration=0.8 \
    -itsoffset 0.06 -f lavfi -i sine=frequency=990:sample_rate=48000:duration=0.9 \
    -map 0:v -map 1:a -map 2:v -map 3:a -map 4:a \
    -c:v mpeg2video -bf 2 -g 12 -ac 2 -c:a mp2 -c:a:2 ac3 \
    -metadata:s:a:1 language=eng -metadata:s:a:2 language=spa \
    -streamid 0:256 -streamid 1:257 -streamid 2:512 -streamid 3:514 -streamid 4:513 \
    -program program_num=101:st=0:st=1 -program program_num=202:st=2:st=3:st=4 "$tmp/both.ts"
ffmpeg -nostdin -v error -i "$tmp/both.ts" -map 0:p:101 -map 0:p:202:v -c copy \
    -streamid 0:256 -streamid 1:257 -streamid 2:512 \
    -program program_num=101:st=0:st=1 -program program_num=202:st=2 "$tmp/silent.ts"
"$tmp/check" "$tmp"
python3 -IB tests/transport/selection/verify.py "$tmp"
