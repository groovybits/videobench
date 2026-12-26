#!/bin/sh
# Local files and mocked HTTPS responses only. No browser, upload or web service.
set -eu
cd "$(dirname "$0")"
dir=$(mktemp -d .feed-test.XXXXXXXX)
trap 'rm -rf "$dir"' EXIT
ffmpeg -hide_banner -loglevel error -nostdin -f lavfi -i testsrc2=size=160x90:rate=24:duration=4 -an \
    -c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 48 -keyint_min 48 -sc_threshold 0 \
    -f hls -hls_segment_type fmp4 -hls_time 2 -hls_list_size 0 "$dir/list.m3u8"
mkdir "$dir/lower"
ffmpeg -hide_banner -loglevel error -nostdin -f lavfi -i testsrc2=size=128x72:rate=25:duration=4 -an \
    -c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 50 -keyint_min 50 -sc_threshold 0 \
    -f hls -hls_segment_type fmp4 -hls_time 2 -hls_list_size 0 "$dir/lower/list.m3u8"
ffmpeg -hide_banner -loglevel error -nostdin -f lavfi -i testsrc2=size=160x90:rate=24:duration=1 -an \
    -c:v libvpx-vp9 -threads 2 -deadline realtime -cpu-used 8 "$dir/sample.webm"
ffmpeg -hide_banner -loglevel error -nostdin -f lavfi -i testsrc2=size=160x90:rate=24:duration=1 -an \
    -c:v libx264 -preset ultrafast -pix_fmt yuv420p "$dir/sample.mp4"
node reference.mjs "$dir"
node test-feed.mjs "$dir"
test "$(ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=nb_read_frames -of csv=p=0 "$dir/joined.mp4")" = 48
echo 'Assembled HLS clip decoded as 48 frames at 24 fps.'
test "$(ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=nb_read_frames -of csv=p=0 "$dir/paired.mp4")" = 50
echo 'Selected second rendition decoded as 50 frames at 25 fps.'
