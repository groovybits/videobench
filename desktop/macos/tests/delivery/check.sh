#!/bin/sh
# Run from desktop/macos with Homebrew FFmpeg and the macOS command line tools.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 -IB scripts/stage-assets.py "$tmp/Resources"
ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=size=480x270:rate=24:duration=3 \
    -f lavfi -i sine=frequency=440:sample_rate=48000:duration=3 \
    -f lavfi -i sine=frequency=880:sample_rate=48000:duration=3 \
    -map 0:v -map 1:a -map 2:a -c:a aac -ac 2 -c:v libx264 -threads 2 -pix_fmt yuv420p \
    -metadata:s:a:0 language=eng -metadata:s:a:1 language=spa -metadata title=PrivateTestTitle \
    -metadata:s:a:1 handler_name=PrivateTestHandler "$tmp/Selected deck A's master.mp4"
ffmpeg -nostdin -n -v error -i "$tmp/Selected deck A's master.mp4" \
    -map 0:v -map 0:a:1 -map 0:a:0 -c copy "$tmp/reversed.mp4"
ffmpeg -nostdin -n -v error -i "$tmp/Selected deck A's master.mp4" \
    -map 0:v -map 0:a:1 -map_metadata -1 -c copy "$tmp/untagged.mp4"
ffmpeg -nostdin -n -v error -i "$tmp/Selected deck A's master.mp4" \
    -map 0:v -c copy "$tmp/video-only.mp4"
# Center alone for the first window, then distinct front signals to catch a
# left/right swap. Keep the same six PCM channels with and without a layout.
ffmpeg -nostdin -n -v error -f lavfi -i \
    'aevalsrc=0.125*gte(t\,1.75)*sin(2*PI*660*t)|0.125*gte(t\,1.75)*sin(2*PI*1100*t)|0.125*lt(t\,1.75)*sin(2*PI*440*t)|0|0|0:s=48000:d=3:c=5.1' \
    -f s16le "$tmp/six.pcm"
for name in known first second; do
    set -- -guess_layout_max 0
    if test "$name" = known; then set -- -channel_layout 5.1; fi
    first=1:a second=0:a:1
    if test "$name" = second; then first=0:a:1 second=1:a; fi
    ffmpeg -nostdin -n -v error -i "$tmp/Selected deck A's master.mp4" \
        -f s16le -ar 48000 -ac 6 "$@" -i "$tmp/six.pcm" \
        -map 0:v -map "$first" -map "$second" -c copy "$tmp/layout-$name.mov"
done
layouts=$(shasum -a 256 "$tmp"/layout-*.mov)
# Keep the two stereo pairs intact while moving Spanish from track 1 to track 0.
ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=size=1280x720:rate=30:duration=4 \
    -f lavfi -i 'aevalsrc=0.25*sin(2*PI*440*t)|0.25*sin(2*PI*660*t):s=48000:d=4' \
    -f lavfi -i 'aevalsrc=0.25*sin(2*PI*880*t)|0.25*sin(2*PI*1100*t):s=48000:d=4' \
    -map 0:v -map 1:a -map 2:a -c:v libx264 -threads:v 2 -preset ultrafast -pix_fmt yuv420p \
    -c:a pcm_s16le -metadata:s:a:0 language=eng -metadata:s:a:1 language=spa "$tmp/ac3-forward.mov"
ffmpeg -nostdin -n -v error -i "$tmp/ac3-forward.mov" -map 0:v -map 0:a:1 -map 0:a:0 \
    -c copy "$tmp/ac3-reverse.mov"
originals=$(shasum -a 256 "$tmp"/ac3-*.mov)
# English ends at 2.5 s, Spanish at 3 s and video at 4 s.
ffmpeg -nostdin -n -v error -i "$tmp/ac3-forward.mov" -map 0:v -map 0:a -c:v copy -c:a aac \
    -filter:a:0 atrim=end_sample=120000 -filter:a:1 atrim=end_sample=144000 "$tmp/selected-aac.mp4"
# Whole AAC packets. Spanish ends at 3.2 s while English continues through 3.84 s.
ffmpeg -nostdin -n -v error -i "$tmp/ac3-forward.mov" -map 0:v -map 0:a -c:v copy -c:a aac \
    -filter:a:0 atrim=end_sample=184320 -filter:a:1 atrim=end_sample=153600 "$tmp/exhausted-48000.mp4"
# A millisecond between samples can already be past the selected track.
ffmpeg -nostdin -n -v error -i "$tmp/ac3-forward.mov" -map 0:v -map 0:a -c:v copy -c:a aac \
    -filter:a:0 aresample=44100,atrim=end_sample=143325 -filter:a:1 aresample=44100,atrim=end_sample=132300 \
    "$tmp/exhausted-44100.mp4"
# Repeat the generated three-second clip so stopping can precede EOF.
ffmpeg -nostdin -n -v error -stream_loop 19 -i "$tmp/Selected deck A's master.mp4" \
    -map 0:v:0 -map 0:a:0 -map 0:a:1 -c copy "$tmp/long.mp4"
ffmpeg -nostdin -n -v error -i "$tmp/Selected deck A's master.mp4" -t 1 -map 0:v:0 -map 0:a:0 -c copy -tables_version 1 "$tmp/version1.ts"
before=$(shasum -a 256 "$tmp/long.mp4")
# Both files have 150 pictures in five seconds. The second has a 50 ms
# final hold, but its last displayed picture is coded before its neighbour.
# Five one-second runs at 30, 20, 50, 20 and 30 fps on a 90 kHz clock.
pts="if(lt(N,30),3000*N,if(lt(N,50),90000+4500*(N-30),if(lt(N,100),180000+1800*(N-50),"
pts="${pts}if(lt(N,120),270000+4500*(N-100),360000+3000*(N-120)))))"
ffmpeg -nostdin -n -v error -f lavfi -i "testsrc2=size=320x180:rate=30:duration=5,settb=expr=1/90000,setpts='$pts'" \
    -fps_mode:v passthrough -enc_time_base:v 1/90000 -movie_timescale 90000 \
    -c:v libx264 -threads:v 2 -bf 0 "$tmp/variable.mp4"
ffmpeg -nostdin -n -v error -f lavfi -i "testsrc2=size=320x180:rate=20:duration=7.5,settb=expr=1/90000,setpts='if(eq(N,149),445500,3000*N)'" \
    -fps_mode:v passthrough -enc_time_base:v 1/90000 -movie_timescale 90000 \
    -c:v libx264 -threads:v 2 -g 150 -bf 2 -x264-params b-adapt=0:scenecut=0 "$tmp/last-hold.mp4"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/StaticServer.swift Sources/SelectedFile.swift Sources/VMAFJob.swift Sources/MovieReader.swift Sources/QuickEncodes.swift Sources/PlaybackCopy.swift Sources/AV1ReviewFile.swift Sources/DeliveryEncode.swift \
    tests/delivery/main.swift -o "$tmp/check"
"$tmp/check" "$tmp"
test "$layouts" = "$(shasum -a 256 "$tmp"/layout-*.mov)"
test "$originals" = "$(shasum -a 256 "$tmp"/ac3-*.mov)"
python3 -IB tests/delivery/ac3.py "$tmp"
test "$before" = "$(shasum -a 256 "$tmp/long.mp4")"
set -- "$tmp"/VideoBench\ Delivery*/partial.mp4
test "$#" -eq 1 && test -s "$1" || exit 1
ffmpeg -nostdin -v error -xerror -i "$1" -map 0:v:0 -map 0:a:0 -f null -
echo "PASS partial MP4 picture and sound decode, source unchanged"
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

if test -f "$tmp/review-av1.mp4"; then
    video=$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,pix_fmt,color_range,color_space,nb_frames -of csv=p=0 "$tmp/review-av1.mp4")
    test "$video" = "av1,yuv420p,tv,bt709,24" || exit 1
    ffmpeg -nostdin -v error -xerror -protocol_whitelist file -i "$tmp/review-av1.mp4" -map 0:v:0 -map 0:a:0 -f null -
    audio=$(ffprobe -v error -select_streams a -show_entries stream=codec_name:stream_tags=language \
        -of csv=p=0 "$tmp/review-av1.mp4")
    test "$audio" = aac,eng
    echo "PASS AV1 review picture and English AAC decode"
fi

python3 -IB - "$tmp" <<'PY'
import array, json, subprocess, sys
from pathlib import Path

root = Path(sys.argv[1])

def check_saved(kind, codec, size=(320, 180), frames=72, language="spa", rate=44100, tones=(880,),
                seconds=None, tone_window=None):
    movie, = (root / kind).glob("VideoBench Delivery */output.mp4")
    data = subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-count_frames",
        "-show_entries", "stream=codec_name,width,height,nb_read_frames,sample_rate,channels,duration:stream_tags:format_tags", "-of", "json", movie])
    assert b"PrivateTest" not in data
    video, *audio = json.loads(data)["streams"]
    assert video["codec_name"] == codec and int(video["nb_read_frames"]) == frames, video
    assert (video["width"], video["height"]) == size, video
    if seconds is not None:
        assert float(video["duration"]) == seconds, video
    if not tones:
        assert not audio, audio
        return
    track, = audio
    assert track["tags"]["language"] == language, (kind, track)
    assert (track["codec_name"], track["sample_rate"], track["channels"]) == ("aac", str(rate), len(tones)), track
    pcm = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file",
        "-i", movie, "-map", "0:a:0", "-f", "s16le", "-"])
    samples = array.array("h", pcm)
    start, count = tone_window or (rate, rate)
    for channel, hz in enumerate(tones):
        window = samples[channel::len(tones)][start:start + count]
        crossings = sum(x <= 0 < y for x, y in zip(window, window[1:]))
        assert len(window) == count and abs(crossings - hz * count / rate) <= 1, (kind, channel, hz, crossings)
    # A full AAC decode can contain padding beyond the last presented sample.
    # Compare both the packet timeline and the MP4 track duration to the saved B original.
    timing = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0",
        "-show_entries", "stream=start_pts,time_base,duration_ts:packet=pts,duration", "-of", "json", movie]))
    stream, = timing["streams"]
    last = timing["packets"][-1]
    end = last["pts"] + last["duration"]
    assert stream["start_pts"] == 0 and stream["time_base"] == f"1/{rate}", stream
    assert end == stream["duration_ts"], (kind, end, stream)
    return end

end = check_saved("selected-aac", "h264", frames=120, rate=48000, tones=(880, 1100), seconds=4)
assert end == 3 * 48000, end
print("PASS selected Spanish AAC ends at 3 s and all 4 s of video remain")

# Starting at picture 12 removes 19200 audio frames. Leave Length open.
end = check_saved("selected-aac-start", "h264", frames=108, rate=48000, tones=(880, 1100), seconds=3.6)
assert end == 3 * 48000 - 19200, end
print("PASS start-only trim keeps 2.6 s of Spanish AAC and 3.6 s of video")

# Exactly three 1024-sample blocks remain. Check the middle 50 ms of both channels.
end = check_saved("selected-aac-short", "h264", frames=31, rate=48000, tones=(880, 1100),
                  tone_window=(336, 2400))
assert end == 3 * 1024, end
print("PASS start-only trim keeps the last 64 ms of Spanish AAC and 31 pictures")

if (root / "selected-aac-av1").is_dir():
    # The span can stop before the selected audio ends or continue beyond it.
    for suffix, frames, samples in [("", 120, 144000), ("-start", 108, 124800),
                                   ("-past", 90, 124800), ("-inside", 66, 105600)]:
        end = check_saved("selected-aac-av1" + suffix, "av1", frames=frames, rate=48000,
                          tones=(880, 1100), seconds=frames / 30)
        assert end == samples, (suffix, end, samples)
        print("PASS AV1 folder kept", samples, "selected Spanish AAC frames and", frames, "pictures")

if not (root / "av1-aac").is_dir():
    sys.exit(0)
saved_end = check_saved("av1-aac", "av1")
check_saved("av1-silent", "av1", size=(480, 270), tones=())
recalled_end = check_saved("av1-recalled", "h264")
assert saved_end == recalled_end, (saved_end, recalled_end)
print("PASS recalled AV1 and H.264 export agree on the Spanish AAC end at", saved_end, "ticks")
print("PASS saved AV1 files decoded 72 frames each, Spanish track 1 at 880 Hz and audio off")
print("PASS H.264 from recalled AV1 decoded 72 frames with Spanish track 0 at 880 Hz")

# The four-second PCM fixtures reverse the languages and use different markers
# on each side. A full final AAC frame would extend the end by 512 samples.
for order in ("forward", "reverse"):
    prefix = "av1-stereo-" + order
    check_saved(prefix + "-eng", "av1", frames=96, language="eng", rate=48000, tones=(440, 660))
    original = check_saved(prefix + "-spa", "av1", frames=96, rate=48000, tones=(880, 1100))
    exported = check_saved(prefix + "-recalled", "h264", frames=96, rate=48000, tones=(880, 1100))
    assert original == exported == 4 * 48000, (order, original, exported)
    print("PASS", order, "recalled Spanish stereo 880/1100 Hz, 96 pictures, AAC end", exported, "ticks")
PY

check_audio() {
    python3 -IB - "$@" <<'PY'
import array, json, subprocess, sys

language, hz, *files = sys.argv[1:]
fronts = files[0] == "--front-markers"
if fronts:
    files = files[1:]
    assert len(files) == 1

def check_tone(samples, expected, channel):
    observed = sum(x <= 0 < y for x, y in zip(samples, samples[1:]))
    assert abs(observed - expected * len(samples) / 48000) <= 1, (name, channel, observed)
    return round(observed * 48000 / len(samples))

for name in files:
    result = subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-select_streams", "a",
        "-show_entries", "stream=codec_name,channels:stream_tags:format_tags", "-of", "json", name])
    assert b"PrivateTest" not in result
    audio, = json.loads(result)["streams"]
    assert audio["channels"] == 2, audio
    assert audio.get("tags", {}).get("language", "und") == language, audio
    pcm = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-i", name,
        "-map", "0:a:0", "-ar", "48000", "-f", "s16le", "-"])
    stereo = array.array("h", pcm)
    frames = len(stereo) // 2
    if name.endswith("/partial.mp4"):
        # A stopped file can be shorter than the one-second measurement window.
        assert audio["codec_name"] == "aac" and frames >= 9600
        start = 2400
        stop = min(frames - 2400, start + 48000)
    else:
        start, stop = 24000, 72000
        assert frames >= stop
    # A mono check alone can miss a muted side. Check both channels and
    # their sum so that opposite polarity cannot silently cancel the marker.
    left = stereo[2 * start:2 * stop:2]
    right = stereo[2 * start + 1:2 * stop:2]
    mono = [a + b for a, b in zip(left, right)]
    measured = [check_tone(samples, int(hz), channel)
                for channel, samples in (("left", left), ("right", right), ("mono", mono))]
    print("PASS", name.rsplit("/", 1)[-1], language, "Hz left/right/mono", *measured, "no source title or handler")
    if fronts:
        # Read 1.875 to 2.875 seconds, clear of the transition and AAC tail.
        front = stereo[2 * 90000:2 * 138000]
        assert len(front) == 2 * 48000
        left_hz = check_tone(front[0::2], 660, "front left")
        right_hz = check_tone(front[1::2], 1100, "front right")
        print("PASS 5.1 center reached both sides, front left/right Hz", left_hz, right_hz)
PY
}

check_audio spa 880 "$tmp"/VideoBench\ Delivery*/partial.mp4
check_audio spa 880 "$tmp"/stereo-first/*/output.mp4 "$tmp"/stereo-second/*/output.mp4
check_audio und 440 --front-markers "$tmp"/stereo-known/*/output.mp4
for codec in h264 hevc; do
    prefix="$tmp/direct-$codec"
    if test "$codec" = hevc && ! test -d "$prefix-forward"; then continue; fi
    check_audio spa 880 "$prefix-forward"/*/output.mp4 "$prefix-reversed"/*/output.mp4 "$prefix-b.mp4"
    check_audio eng 440 "$prefix-ac3"/*/output.mp4
    if test -d "$prefix-main10"; then
        check_audio spa 880 "$prefix-main10"/*/output.mp4
        pixel=$(ffprobe -v error -protocol_whitelist file -select_streams v:0 \
            -show_entries stream=pix_fmt -of csv=p=0 "$prefix-main10"/*/output.mp4)
        test "$pixel" = yuv420p10le
    fi
    check_audio und 880 "$prefix-unknown"/*/output.mp4
    for mode in optional off; do
        streams=$(ffprobe -v error -protocol_whitelist file -show_entries stream=codec_name \
            -of csv=p=0 "$prefix-$mode"/*/output.mp4)
        test "$streams" = "$codec"
        echo "PASS direct $codec MP4 contains only video for audio mode $mode"
    done
done

# A temporary B movie may play via H.264. Inspect the original AV1 payload.
if test -f "$tmp/saved-av1.mp4"; then
    prefix="$tmp/direct-av1"
    video=$(ffprobe -v error -select_streams v -show_entries stream=codec_name,nb_frames -of csv=p=0 "$prefix-b.mp4")
    test "$video" = "av1,72"
    check_audio spa 880 "$prefix-forward"/*/output.mp4 "$prefix-reversed"/*/output.mp4 "$prefix-b.mp4"
    check_audio eng 440 "$prefix-ac3"/*/output.mp4
    check_audio und 880 "$prefix-unknown"/*/output.mp4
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
            cmp "$parent.source.aac" "$parent.review.aac"
            case "${parent##*/}" in
                *-unknown-aac) language=und; hz=880 ;;
                *-reversed-aac|*-second-aac|*-hevc-*) language=spa; hz=880 ;;
                *) language=eng; hz=440 ;;
            esac
            check_audio "$language" "$hz" "$media" "$review"
            ;;
    esac
    test "$streams" = "$expected"
    original=$(video_hash "$media")
    copy=$(video_hash "$review")
    test -n "$original" && test "$original" = "$copy"
    echo "PASS ${review##*/} streams match the generated delivery"
done
