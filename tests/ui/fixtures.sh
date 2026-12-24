#!/bin/sh
# Print the path to a new private folder on success. The caller owns cleanup.
set -eu
dir=$(mktemp -d "${TMPDIR:-/tmp}/videobench.XXXXXXXX")
trap 'rm -rf "$dir"' EXIT
(
    cd "$dir"
    encode() { ffmpeg -nostdin -loglevel error -n "$@"; }
    if [ "${1:-}" = empty ]; then exit 0; fi
    if [ "${1:-}" = quality ] || [ "${1:-}" = quality-short ]; then
        model=vmaf_v1.0.16_3d0h.json
        folder=share/libvmaf/model/vmaf_v1.0.16
        for prefix in /opt/vmaf /opt/homebrew/opt/libvmaf /usr/local/opt/libvmaf /usr/local /usr; do
            if [ -f "$prefix/$folder/$model" ]; then cp "$prefix/$folder/$model" "$model"; break; fi
        done
        if [ -n "${VMAF_MODEL_FILE:-}" ]; then cp "$VMAF_MODEL_FILE" "$model"; fi
        test -f "$model" || { echo "Set VMAF_MODEL_FILE to the absolute path of $model" >&2; exit 1; }
        duration=2; gap=15
        if [ "$1" = quality-short ]; then duration=0.5; gap=5; fi
        encode -f lavfi -i "testsrc2=size=1920x1080:rate=24:duration=$duration" -an \
            -vf setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709 \
            -c:v libx264 -crf 13 -threads 1 a.mp4
        encode -i a.mp4 -vf "select='not(eq(n,$gap))',setpts=N/(24*TB)" \
            -an -c:v libx264 -crf 21 -threads 1 b.mp4
        exit 0
    fi

    encode -f lavfi -i 'testsrc2=size=640x360:rate=24:duration=2' -an -c:v libx264 -crf 13 -threads 2 a.mp4
    encode -i a.mp4 -vf "select='not(eq(n,15))',setpts=N/(24*TB)" -an -c:v libx264 -crf 21 -threads 2 b.mp4
    if [ "${1:-}" = video ]; then exit 0; fi
    encode -f lavfi -i 'testsrc2=size=256x192:rate=12:duration=5' -an -c:v libx264 -threads 2 long.mp4
    encode -f lavfi -i 'testsrc2=size=240x320:rate=10:duration=1' -an -c:v libvpx-vp9 -threads 2 portrait.webm
    encode -f lavfi -i 'testsrc2=size=1922x160:rate=12:duration=1' -an -c:v libx264 -threads 2 wide.mp4
    encode -f lavfi -i 'color=c=black:size=160x90:rate=12:duration=1' -an -c:v libx264 -threads 2 black.mp4

    # Keep all 47 pictures after adding the shorter tone to B.
    encode -i a.mp4 -f lavfi -i sine=frequency=530:duration=2 -c:v copy -c:a aac -map 0:v -map 1:a sound-a.mp4
    encode -i b.mp4 -f lavfi -i sine=frequency=680:duration=1.958 -c:v copy -c:a aac -map 0:v -map 1:a sound-b.mp4
    encode -i sound-a.mp4 -c copy -f hls -hls_segment_type fmp4 -hls_time 2 -hls_list_size 0 sample.m3u8
)
printf '%s\n' "$dir"
trap - EXIT
