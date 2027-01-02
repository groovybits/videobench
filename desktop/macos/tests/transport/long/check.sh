#!/bin/sh
# From desktop/macos. Pass --real to use production limits and MovieReader.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
case ${1:-small} in
  small) set -- -D TRANSPORT_SMALL_LIMIT; rate=3M; duration=3 ;;
  --real) set -- Sources/MovieReader.swift; rate=200M; duration=12
    test "$(df -k "$tmp" | awk 'END {print $4}')" -gt 1048576 ;;
  *) exit 2 ;;
esac
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$tmp/cache" \
    Sources/SelectedFile.swift Sources/VMAFJob.swift Sources/TransportMovie.swift "$@" \
    tests/transport/long/main.swift -o "$tmp/check"
# CBR transport stuffing exercises a real large input without costly HD encoding.
ffmpeg -nostdin -v error -f lavfi -i "testsrc2=size=320x180:rate=25:duration=$duration" \
    -f lavfi -i "sine=sample_rate=48000:duration=$duration" -c:v mpeg2video -threads 2 -bf 2 \
    -c:a mp2 -streamid 0:512 -streamid 1:513 -mpegts_service_id 202 -muxrate "$rate" -f mpegts "$tmp/take.ts"
if [ "$duration" = 3 ]; then
    cp "$tmp/take.ts" "$tmp/partial.ts"
    printf x >> "$tmp/partial.ts"
    for name in aac audio-gap; do
        filter=anull
        if [ "$name" = audio-gap ]; then filter="aselect='not(between(t,1,1.4))'"; fi
        ffmpeg -nostdin -v error -i "$tmp/take.ts" -c:v copy -af "$filter" -c:a aac -f mpegts "$tmp/$name.ts"
    done
    for name in gap fields; do
        filter="select='not(between(n,16,19))'"
        if [ "$name" = fields ]; then filter=setfield=tff; set -- -flags +ildct+ilme -top 1; else set --; fi
        ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=320x180:rate=25:duration=3 \
            -vf "$filter" -fps_mode passthrough -c:v mpeg2video -threads 2 -bf 2 "$@" -f mpegts "$tmp/$name.ts"
    done
fi
"$tmp/check" "$tmp" "$duration"
