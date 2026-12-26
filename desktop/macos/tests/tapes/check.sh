#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/Tape.swift Sources/TapePair.swift Sources/RecentTapes.swift tests/tapes/main.swift -o "$tmp/check"
"$tmp/check" save "$tmp"
"$tmp/check" reopen "$tmp"
if test "${1:-}" = "--queue"; then
    ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=s=320x180:r=24:d=1 -c:v libx264 -threads 2 "$tmp/master.mp4"
    echo '{"schema":"videobench.sweep.v1","seconds":"end","variants":[{"preset":"fast","crf":22},{"codec":"libsvtav1","preset":"fast","crf":24}]}' > "$tmp/sweep.json"
    python3 -IB ../../tools/variant-queue.py init "$tmp/work" "$tmp/master.mp4" "$tmp/sweep.json" >/dev/null
    python3 -IB ../../tools/variant-queue.py worker "$tmp/work" --name local >/dev/null
    python3 -IB ../../tools/queue-tape.py export "$tmp/work" "$tmp/export" >/dev/null
    "$tmp/check" queue "$tmp"
fi
