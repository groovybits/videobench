#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Repeat a seven-bit field counter, deck bit and hard cut on both wipe halves.
for side in 0 1; do
    order=interleave_top top=1 delay=0.08 audio=0.32 hz=660
    if [ "$side" = 1 ]; then order=interleave_bottom top=0 delay=0.16 audio=0.08 hz=990; fi
    base="$tmp/$side"
    # Gray code avoids a bit alternating on every scan line during deinterlacing.
    weight="pow(2,floor(mod(X,90)/10))"
    pattern="if(lt(mod(X,90),70),mod(floor(N/$weight)+floor(N/(2*$weight)),2),if(lt(mod(X,90),80),$side,gte(N,50)))"
    ffmpeg -nostdin -v error -f lavfi -i color=black:s=180x96:r=25:d=2 \
        -itsoffset "$delay" -f lavfi -i "nullsrc=s=180x96:r=50:d=2,geq=lum='if(if(between(Y,24,71),$pattern,gte(N,50)),220,32)':cb=128:cr=128,tinterlace=$order" \
        -itsoffset "$audio" -f lavfi -i "sine=f=$hz:r=48000:d=1.6" \
        -f lavfi -i sine=f=330:r=48000:d=2 \
        -map 0 -map 1 -map 3 -map 2 -c:v mpeg2video -bf 2 -g 12 -q:v 2 \
        -flags:v:1 +ildct+ilme -top:v:1 "$top" -ac 2 -c:a mp2 \
        -streamid 1:512 -streamid 2:513 -streamid 3:514 \
        -program program_num=101:st=0 -program program_num=202:st=1:st=2:st=3 "$base.ts"
    ffprobe -v error -select_streams i:512 -show_entries frame=pict_type -of csv=p=0 "$base.ts" | grep -q '^B'
    ffmpeg -nostdin -v error -i "$base.ts" -map 0:i:512 -vf separatefields -pix_fmt gray -f rawvideo "$base.gray"
    for pid in 512 514; do
        ffprobe -v error -select_streams "i:$pid" -show_entries stream=start_time -of csv=p=0 "$base.ts" | tail -1 >"$base.$pid"
    done
done

xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/TransportMovie.swift \
    tests/transport/paired/main.swift -o "$tmp/check"
"$tmp/check" "$tmp"
# Compare decoded audio from the actual selected PID, excluding encoder edges.
python3 -IB - "$tmp" <<'PY'
import array, subprocess, sys
for side in range(2):
    def tone(ext, track):
        pcm = array.array('h', subprocess.check_output([
            'ffmpeg', '-nostdin', '-v', 'error', '-i', f'{sys.argv[1]}/{side}.{ext}',
            '-map', '0:' + track, '-ac', '1', '-ar', '48000', '-f', 's16le', '-']))
        assert len(pcm) >= 72000
        return sum(a <= 0 < b for a, b in zip(pcm[12000:60000], pcm[12001:60001]))
    assert abs(tone('ts', 'i:514') - tone('mp4', 'a')) <= 2
print('PASS paired MPEG-2 seek, step, wipe halves and audio')
PY
