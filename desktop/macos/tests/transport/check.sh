#!/bin/sh
# Run from desktop/macos with the same Homebrew FFmpeg used by the app.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=320x180:rate=24:duration=1 \
    -f lavfi -i sine=frequency=1000:duration=1:sample_rate=48000 -c:v libx264 -threads 2 \
    -pix_fmt yuv420p -c:a aac -f mpegts "$tmp/deck.ts"
ffmpeg -nostdin -v error -i "$tmp/deck.ts" -map 0:v -c:v mpeg2video -threads 2 -f mpegts "$tmp/unsupported.ts"
ffmpeg -nostdin -v error -i "$tmp/deck.ts" -map 0:v -c copy "$tmp/other.mp4"
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=320x180:rate=24:duration=3 \
    -f lavfi -i sine=frequency=1000:duration=3:sample_rate=48000 \
    -map 0:v -map 1:a -map 0:v -map 1:a -map 0:v -map 1:a -c:v libx264 -g 24 -threads 2 \
    -pix_fmt yuv420p -x264-params:v:1 open-gop=1:b-adapt=0 -c:a:0 aac -c:a:1 ac3 -c:a:2 mp2 \
    -program program_num=101:st=0:st=1 -program program_num=102:st=2:st=3 \
    -program program_num=103:st=4:st=5 -f mpegts "$tmp/multi.ts"
python3 -IB - "$tmp" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
(p / 'cut.ts').write_bytes((p / 'multi.ts').read_bytes()[23347:-99])
PY
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=320x180:rate=24:duration=1 \
    -f lavfi -i sine=frequency=1200:duration=1:sample_rate=48000 \
    -vf "select='not(between(n,7,9))',format=yuv444p12le" -fps_mode passthrough \
    -c:v libx265 -x265-params pools=1:frame-threads=1:log-level=error -c:a aac -f mpegts "$tmp/vfr.ts"
printf 'not TS\n' >"$tmp/invalid.ts"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/TransportMovie.swift \
    tests/transport/main.swift -o "$tmp/check"
"$tmp/check" "$tmp"
