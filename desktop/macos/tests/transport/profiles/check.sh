#!/bin/sh
# From desktop/macos, pass the directory of generated mpeg2-profiles.py inputs.
set -eu
src=$(cd "$1" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/TransportMovie.swift \
    tests/transport/profiles/main.swift -o "$tmp/check"
for name in progressive progressive-b 480i-bff 576i-tff 1080i50; do
    cp "$src/$name.ts" "$tmp/"
done
for codec in mp2 ac3 s302m; do
    name=$codec
    if [ "$codec" = s302m ]; then name=limited; fi
    ffmpeg -nostdin -v error -i "$src/576i-tff.ts" -itsoffset 0.15 -f lavfi \
        -i sine=frequency=660:sample_rate=48000:duration=1.2 -map 0:v -map 1:a -c:v copy \
        -c:a "$codec" -strict -2 -ac 2 -f mpegts "$tmp/$name.ts"
done
ffmpeg -nostdin -v error -i "$src/576i-tff.ts" -vf setfield=prog -c:v mpeg2video -c:a copy -f mpegts "$tmp/prog.ts"
cat "$tmp/prog.ts" "$tmp/576i-tff.ts" > "$tmp/mixed.ts"
set -- progressive progressive-b 480i-bff 576i-tff 1080i50 service101 service202 mp2 ac3 limited
"$tmp/check" "$src" "$tmp" "$@" mixed
python3 -IB tests/transport/profiles/verify.py "$src" "$tmp" "$@"
