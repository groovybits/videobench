#!/bin/sh
# Run from desktop/macos with Homebrew FFmpeg and the macOS command line tools.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 -IB scripts/stage-assets.py "$tmp/Resources"
ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=size=480x270:rate=24:duration=3 \
    -f lavfi -i anullsrc=r=48000:cl=stereo:d=3 -c:a aac -c:v libx264 -threads 2 -pix_fmt yuv420p "$tmp/Selected deck A's master.mp4"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/StaticServer.swift Sources/SelectedFile.swift Sources/VMAFJob.swift Sources/MovieReader.swift Sources/QuickEncodes.swift Sources/PlaybackCopy.swift Sources/DeliveryEncode.swift \
    tests/delivery/main.swift -o "$tmp/check"
"$tmp/check" "$tmp"
for extension in mp4 ts m3u8 mov; do
    set -- "$tmp"/VideoBench\ Delivery*/output."$extension"
    test "$#" -eq 1 && test -s "$1" || exit 1
    output=$1
    info=$(ffprobe -v error -protocol_whitelist file -select_streams v:0 -show_entries stream=codec_name,width,height \
        -of csv=p=0 "$output")
    case "$extension" in mov) codec=prores ;; *) codec=h264 ;; esac
    test "$(printf '%s\n' "$info" | head -1)" = "$codec,320,180"
    echo "PASS FFprobe ${output##*/} $codec at 320x180"
done

for extension in mp4 mov; do
    output="$tmp/trimmed.$extension"
    audio=$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$output")
    case "$extension" in mov) test "$audio" = pcm_s16le ;; mp4) test "$audio" = aac ;; esac
    echo "PASS FFprobe $extension B copy with $audio"
done

if test -f "$tmp/saved-av1.mp4"; then
    video=$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height,nb_frames -of csv=p=0 "$tmp/saved-av1.mp4")
    audio=$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$tmp/saved-av1.mp4")
    test "$video" = "av1,320,180,24" && test "$audio" = aac || exit 1
    echo "PASS FFprobe AV1 delivery at 320x180 with 24 pictures and AAC"
fi

# Read only fixed segment paths for the generated review cases. FFmpeg never
# has to resolve a URI from the new playlists. Compare decoded video frames
# and AAC packets (normalized to ADTS to avoid differences in MP4 padding).
video_hash() {
    ffmpeg -nostdin -v error -xerror -protocol_whitelist file -i "$1" \
        -map 0:v:0 -fps_mode passthrough -f hash -
}
hevc_packets() {
    # Compare each compressed picture after normalizing NAL framing. Parameter
    # sets may move to the MP4 header, so hash only the HEVC VCL units.
    ffmpeg -nostdin -v error -xerror -n -protocol_whitelist file -i "$1" \
        -map 0:v:0 -c:v copy -bsf:v hevc_mp4toannexb,filter_units=pass_types=0-31 -f framehash "$2"
    # The packet hash is column six. TS side-data hashes can follow it.
    awk -F, '!/^#/ && $6 ~ /[a-f0-9]/ {print $6; n++} END {if (n != 72) exit 1}' "$2"
}
for review in "$tmp"/hls-*.mp4 "$tmp"/ts-*.mp4; do
    parent=${review%.mp4}
    set -- "$parent"/VideoBench\ Delivery*
    test "$#" -eq 1
    case "${parent##*/}" in
        ts-h264-*) codec=h264; media="$1/output.ts" ;;
        ts-hevc-*) codec=hevc; media="$1/output.ts" ;;
        hls-h264-*) codec=h264; media="$parent.ts"
            cat "$1"/output-*.ts > "$media" ;;
        hls-hevc-*) codec=hevc; media="$parent.fmp4"
            cat "$1"/output-init.mp4 "$1"/output-*.m4s > "$media" ;;
        *) exit 1 ;;
    esac
    streams=$(ffprobe -v error -protocol_whitelist file -show_entries stream=codec_name,width,height,pix_fmt,sample_rate,channels \
        -of csv=p=0 "$review")
    case "$parent" in *-yuv420p10le-*) pixel=yuv420p10le ;; *) pixel=yuv420p ;; esac
    expected="$codec,320,180,$pixel"
    if test "$codec" = hevc; then
        tag=$(ffprobe -v error -protocol_whitelist file -select_streams v:0 \
            -show_entries stream=codec_tag_string -of csv=p=0 "$review")
        test "$tag" = hvc1
        packets=$(hevc_packets "$media" "$parent.source.hash")
        copied=$(hevc_packets "$review" "$parent.review.hash")
        test "$packets" = "$copied"
    fi
    case "$parent" in
        *-aac)
            expected="$expected
aac,48000,2"
            ffmpeg -nostdin -v error -xerror -n -protocol_whitelist file -i "$media" \
                -map 0:a:0 -c:a copy -f adts "$parent.source.aac"
            ffmpeg -nostdin -v error -xerror -n -protocol_whitelist file -i "$review" \
                -map 0:a:0 -c:a copy -f adts "$parent.review.aac"
            cmp "$parent.source.aac" "$parent.review.aac" ;;
    esac
    test "$streams" = "$expected"
    original=$(video_hash "$media")
    copy=$(video_hash "$review")
    test -n "$original" && test "$original" = "$copy"
    echo "PASS ${review##*/} streams match the generated delivery"
done
