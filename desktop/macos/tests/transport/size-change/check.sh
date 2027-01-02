#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# From desktop/macos run sh tests/transport/size-change/check.sh
# A switch can be declined up front. An accepted copy must play through both cuts.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export TMPDIR="$tmp/"

# One muxer per recording. No HLS boundary, PID reassignment or TS splice.
for size in 320x180 480x270 640x360
do
    ffmpeg -nostdin -v error -xerror -f lavfi -i "testsrc2=size=$size:rate=30000/1001" \
        -frames:v 30 -pix_fmt yuv420p -c:v libx264 -threads 2 -g 30 -bf 2 -sc_threshold 0 \
        -video_track_timescale 90000 "$tmp/$size.mp4"
done
printf 'file %s.mp4\n' 320x180 320x180 320x180 >"$tmp/stable.txt"
printf 'file %s.mp4\n' 320x180 480x270 640x360 >"$tmp/switch.txt"
for name in stable switch
do
    ffmpeg -nostdin -v error -xerror -protocol_whitelist file -f concat -safe 1 -i "$tmp/$name.txt" \
        -f lavfi -i sine=frequency=440:sample_rate=48000:duration=3.003 \
        -map 0:v -map 1:a -c:v copy -c:a aac -ac 2 -metadata:s:a:0 language=eng \
        -program program_num=101:st=0:st=1 -f mpegts "$tmp/$name.ts"
done
python3 -IB - "$tmp" <<'PY'
import json, subprocess, sys
from pathlib import Path

for name, widths in [('stable', [320] * 3), ('switch', [320, 480, 640])]:
    video = Path(sys.argv[1]) / (name + '.ts')
    probe = subprocess.run(['ffprobe', '-v', 'error', '-threads', '1', '-select_streams', 'v:0',
                            '-show_frames', '-show_entries', 'frame=width,height,pts,key_frame',
                            '-of', 'json', str(video)], check=True, capture_output=True)
    if probe.stderr:
        sys.exit(probe.stderr.decode())
    frames = json.loads(probe.stdout)['frames']
    assert len(frames) == 90, name
    for i, frame in enumerate(frames):
        width = widths[i // 30]
        assert (frame['width'], frame['height']) == (width, width * 9 // 16), (name, i)
        assert frame['pts'] == frames[0]['pts'] + i * 3003, (name, i)
        assert frame['key_frame'] == int(i % 30 == 0), (name, i)
PY
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -j 2 -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/TransportMovie.swift \
    tests/transport/size-change/main.swift -o "$tmp/check"
"$tmp/check" "$tmp"
