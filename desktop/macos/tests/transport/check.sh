#!/bin/sh
# Run from desktop/macos with the same Homebrew FFmpeg used by the app.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=320x180:rate=24:duration=1 \
    -f lavfi -i sine=frequency=1000:duration=1:sample_rate=48000 -c:v libx264 -threads 2 \
    -pix_fmt yuv420p -c:a aac -f mpegts "$tmp/deck.ts"
# Keep the tones paired with the language while reversing the PID order.
ffmpeg -nostdin -v error -i "$tmp/deck.ts" \
    -f lavfi -i sine=frequency=440:duration=1:sample_rate=48000 \
    -f lavfi -i sine=frequency=880:duration=1:sample_rate=48000 \
    -map 0:v -map 1:a -map 2:a -c:v copy -c:a aac -metadata:s:a:0 language=ENG -metadata:s:a:1 language=spa \
    -program title=PrivateFixture:program_num=101:st=0:st=1:st=2 -f mpegts "$tmp/forward.ts"
ffmpeg -nostdin -v error -i "$tmp/forward.ts" -map 0:v -map 0:a:1 -map 0:a:0 -c copy \
    -program title=PrivateFixture:program_num=101:st=0:st=1:st=2 -f mpegts "$tmp/reverse.ts"
ffmpeg -nostdin -v error -i "$tmp/forward.ts" -map 0:v -map 0:a -c copy \
    -metadata:s:a:0 language=eng,spa -metadata:s:a:1 language=mis \
    -program title=PrivateFixture:program_num=101:st=0:st=1:st=2 -f mpegts "$tmp/ambiguous.ts"
ffmpeg -nostdin -v error -i "$tmp/deck.ts" -map 0:v -c:v mpeg1video -threads 2 -f mpegts "$tmp/unsupported.ts"
ffmpeg -nostdin -v error -i "$tmp/deck.ts" -f lavfi -i testsrc2=size=352x288:rate=25:duration=1 \
    -itsoffset 0.15 -f lavfi -i sine=frequency=660:sample_rate=48000:duration=1 \
    -map 0:v -map 1:v -map 0:a -map 2:a -c copy -c:v:1 mpeg2video -bf:v:1 2 -flags:v:1 +ildct+ilme \
    -filter:v:1 setsar=16/11 -threads:v:1 2 -c:a:1 mp2 -program program_num=77:st=0 \
    -program program_num=92:st=1:st=2:st=3 -f mpegts "$tmp/mpeg2.ts"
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
python3 -IB tests/transport/programs.py generate "$tmp"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/TransportMovie.swift \
    tests/transport/main.swift -o "$tmp/check"
"$tmp/check" "$tmp"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift tests/transport/download.swift -o "$tmp/download"
"$tmp/download" "$tmp"
python3 -IB tests/transport/programs.py check "$tmp"
python3 -IB - "$tmp" <<'PY'
from pathlib import Path
import array, json, subprocess, sys

review = json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',
    str(Path(sys.argv[1]) / 'review.mp4')]))['streams']
assert [t['codec_name'] for t in review] == ['h264','aac']
assert review[0]['sample_aspect_ratio'] == '16:11' and review[0]['field_order'] == 'progressive'
assert 0.10 < float(review[1]['start_time']) - float(review[0]['start_time']) < 0.16
for name, codes, tones in [('forward', ('eng', 'spa'), (440, 880)),
                           ('reverse', ('spa', 'eng'), (880, 440)),
                           ('ambiguous', ('und', 'und'), (440, 880))]:
    source = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_entries', 'program_tags=service_name:stream_tags=language',
        '-of', 'json', str(Path(sys.argv[1]) / f'{name}.ts')]))
    assert source['programs'][0]['tags']['service_name'] == 'PrivateFixture'
    tags = tuple(track['tags']['language'].lower() for track in source['streams'][1:])
    assert tags == (('eng,spa', 'mis') if name == 'ambiguous' else codes), tags
    for pid, (code, tone) in enumerate(zip(codes, tones), 257):
        path = Path(sys.argv[1]) / f'{name}-{pid}.mp4'
        report = json.loads(subprocess.check_output([
            'ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name:stream_tags:format_tags',
            '-of', 'json', str(path)]))
        assert [track['codec_name'] for track in report['streams']] == ['h264', 'aac']
        assert report['streams'][1]['tags']['language'] == code, report
        assert 'PrivateFixture' not in json.dumps(report)
        pcm = array.array('h', subprocess.check_output([
            'ffmpeg', '-nostdin', '-v', 'error', '-i', str(path), '-map', '0:a:0',
            '-ac', '1', '-ar', '48000', '-f', 's16le', '-']))
        # Ignore encoder priming and padding. Count rising crossings in the middle half-second.
        assert len(pcm) >= 36000
        hz = 2 * sum(a <= 0 < b for a, b in zip(pcm[12000:36000], pcm[12001:36001]))
        assert abs(hz - tone) <= 4, (name, pid, code, hz)
        print('PASS', name, 'PID', pid, code, hz, 'Hz')
PY
