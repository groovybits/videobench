"""Exercise generated H.264, AAC and CC1 through both HLS segment formats.

Run with Python 3.11+, FFmpeg and Node. The only output is JSON on stdout.
"""
import array
import contextlib
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
SAMPLES = runpy.run_path(str(HERE.parents[1] / "transport/caption_samples.py"))
SERVICE = ["-metadata", "service_name=Test", "-metadata", "service_provider=Perception"]
IDS = ["-mpegts_service_id", "101", "-mpegts_start_pid", "256", "-mpegts_pmt_start_pid", "4096"]
TRACKS = ["-map", "0:v:0", "-map", "0:a:0"]
ENCODE = [
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "31",
    "-fps_mode:v", "passthrough", "-enc_time_base:v", "demux",
    # Preserve the audio lead on the 90 kHz encoder clock. Signal two AVC
    # timing ticks per picture for this 30 fps source. Otherwise ffprobe can
    # omit video packet durations in the TS used for Mac review.
    "-bsf:v", "h264_metadata=tick_rate=60/1",
    "-a53cc", "1", "-bf", "2", "-g", "30", "-keyint_min", "30",
    "-sc_threshold", "0", "-threads", "1",
]


def generate():
    cc = SAMPLES['CAPTION']
    run = SAMPLES['run']
    run('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3',
        '-f', 'lavfi', '-i', 'aevalsrc=0.075*sin(2*PI*1000*t)*between(t\\,1\\,1.10):s=48000:d=3',
        '-vf', cc['SDR_FILTER'] + ",drawbox=x=0:y=0:w=iw:h=48:color=black:t=fill,"
        "drawbox=x=0:y=0:w=iw:h=48:color=white:t=fill:enable='between(n,30,35)'",
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-g', '30', '-bf', '2',
        '-x264-params', 'b-adapt=0:repeat-headers=1', '-threads', '1',
        '-c:a', 'aac', '-b:a', '96k', '-mpegts_service_id', '101', '-mpegts_start_pid', '256', 'master.ts')
    # Keep only the first field-1 608 triplet at each occupied picture during cue 1.
    data = {i: b[:3] for i, b in sorted(SAMPLES['pop_on'](0).items()) if i <= 67}
    assert all(len(b) == 3 and b[0] == 0xfc for b in data.values())
    cc['inject'](Path('master.ts'), Path('injected.ts'), False, data, steps=90)
    # At 48 kHz the 1,024-sample AAC lead is 1,920 transport ticks (21 1/3 ms).
    # Use the transport clock for both MP4 edit lists to avoid rounding to 21 ms.
    run('-i', 'injected.ts', '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy',
        '-movie_timescale', '90000', 'fixture.mp4')


def command(*args):
    return subprocess.check_output(args, timeout=60)


def ff(*args):
    return command('ffmpeg', '-nostdin', '-v', 'error', *args)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def ms(stamp):
    h, m, s, sub = map(int, re.split('[:,]', stamp))
    return ((h*60+m)*60+s)*1000+sub


def check_ts_pictures(name):
    probe = json.loads(command("ffprobe", "-v", "error", "-protocol_whitelist", "file",
        "-select_streams", "v:0", "-show_entries", "stream=time_base:packet=pts,duration", "-of", "json", name))
    stream, = probe["streams"]
    packets = probe["packets"]
    assert stream["time_base"] == "1/90000" and len(packets) == 90, name
    # Check the reported durations separately from presentation order across B frames.
    pts = sorted(p["pts"] for p in packets)
    assert all(b - a == 3000 for a, b in zip(pts, pts[1:])), name
    assert all(p.get("duration") == 3000 for p in packets), (name, "missing or wrong picture duration")


def aac_clock(name, expected=()):
    probe = json.loads(command("ffprobe", "-v", "error", "-protocol_whitelist", "file",
        "-select_streams", "a:0", "-show_entries",
        "stream=codec_name,time_base,sample_rate:packet=pts,duration", "-of", "json", name))
    stream, = probe["streams"]
    packets = probe["packets"]
    assert (stream["codec_name"], stream["sample_rate"], len(packets)) == ("aac", "48000", 142)
    scale = Fraction(stream["time_base"]) * int(stream["sample_rate"])
    # This fixture uses 1024-sample AAC frames. A muxer can stretch a duration
    # across a gap, so test start-to-start spacing independently of duration.
    steps = [(b["pts"] - a["pts"]) * scale for a, b in zip(packets, packets[1:])]
    errors = tuple((i, step - 1024) for i, step in enumerate(steps, 1) if step != 1024)
    assert errors == expected, (name, errors)
    assert all(p["duration"] * scale == 1024 for p in packets[:-1]), name
    return dict(timeBase=stream["time_base"], firstPts=packets[0]["pts"], intervals=len(steps),
                minStepSamples=int(min(steps)), maxStepSamples=int(max(steps)),
                finalDurationTicks=packets[-1]["duration"],
                offsetsSamples=[[i, int(delta)] for i, delta in errors])


def gap_control(source):
    # Delay the second half by 1/3000 s. Flush each PES so the jump is observable.
    ff("-n", "-i", "fixture.mp4", "-map", "0:a:0", "-c:a", "copy", "-bsf:a",
       r"setts=ts=TS+gte(N\,71)*round(1/(3000*TB))", "-muxdelay", "0", "gap.ts")
    pcm_hash = digest(ff("-i", "gap.ts", "-map", "0:a:0", "-f", "s16le", "-"))
    assert pcm_hash == source["decodedS16leSha256"]
    return dict(aac_clock("gap.ts", expected=((71, 16),)), decodedS16leSha256=pcm_hash)


def examine(name, *, audio=True):
    streams = json.loads(command('ffprobe', '-v', 'error', '-show_entries',
        'stream=codec_name,start_pts,time_base,sample_rate,channels,avg_frame_rate,width,height',
        '-of', 'json', name))['streams']
    assert [s['codec_name'] for s in streams] == (['h264', 'aac'] if audio else ['h264'])
    assert (streams[0]['width'], streams[0]['height'], streams[0]['avg_frame_rate']) == (640, 360, '30/1')
    if str(name).endswith(".ts"):
        check_ts_pictures(name)
    starts = [s['start_pts'] * Fraction(s['time_base']) for s in streams]
    # Use original cue timestamps to avoid confusing mux offsets with drift.
    srt = ff('-copyts', '-f', 'lavfi', '-i', f'movie={name}[out0+subcc]',
             '-map', '0:s:0', '-f', 'srt', '-').decode().strip()
    number, times, *lines = srt.splitlines()
    plain = re.sub(r'<[^>]+>|[{][^}]+[}]', '', ' '.join(lines)).strip()
    assert number == '1' and plain == 'FIRST FLASH'
    boundaries = [ms(t) for t in times.split(' --> ')]
    relative = [t-round(starts[0]*1000) for t in boundaries]
    assert relative == [1000, 2200], (name, boundaries, starts)
    yuv = ff('-i', name, '-map', '0:v:0', '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-')
    size = 640*360*3//2
    assert len(yuv) == 90*size
    flashes = [i for i in range(90) if sum(yuv[i*size:i*size+640*16]) > 200*640*16]
    assert flashes == list(range(30, 36))
    result = dict(sha256=digest(Path(name).read_bytes()), streams=streams, videoFrames=90,
                  decodedYuv420pSha256=digest(yuv), flashFrames=flashes, cc1=plain,
                  cueAbsoluteMs=boundaries, cueRelativeToVideoMs=relative)
    if audio:
        result["aacClock"] = aac_clock(name)
        assert (streams[1]['sample_rate'], streams[1]['channels']) == ('48000', 1)
        lead = (starts[0]-starts[1])*48000
        assert lead == 1024, (name, lead)
        pcm = ff('-i', name, '-map', '0:a:0', '-f', 's16le', '-')
        samples = array.array('h', pcm)
        if sys.byteorder == 'big':
            samples.byteswap()
        hot = [i for i, v in enumerate(samples) if abs(v)>1000]
        assert hot and abs(hot[0] - lead - 48000) < 48 and abs(hot[-1] - lead - 52800) < 48
        result.update(decodedS16leSha256=digest(pcm), audioLeadSamples=int(lead),
                      firstToneSample=hot[0], lastToneSample=hot[-1],
                      toneOnsetRelativeToVideoSeconds=round(float((hot[0]-lead)/48000), 9))
    return result


def video_hash(path):
    return digest(ff("-i", path, "-map", "0:v:0", "-an", "-c:v", "copy",
                     "-bsf:v", "h264_mp4toannexb", "-f", "h264", "-"))


def service(path):
    data = json.loads(command(
        "ffprobe", "-v", "error", "-show_entries",
        "program=program_id,pmt_pid,pcr_pid:program_tags=service_name,service_provider",
        "-of", "json", path))
    program, = data["programs"]
    assert (program["program_id"], program["pmt_pid"], program["pcr_pid"]) == (101, 4096, 256)
    assert program["tags"]["service_name"] == "Test"
    assert program["tags"]["service_provider"] == "Perception"
    return program


def read_program():
    info = json.loads(command("node", HERE / "inspect-program.mjs"))
    assert info["cc"] == info["errorTotal"] == 0
    assert info["packets"] * 188 == Path("reopened.ts").stat().st_size
    assert info["aac"] == dict(pid=257, channels=1, hz=48000, packets=142)
    assert info["programs"] == [dict(program=101, pmt=4096, pcr=256, streams=[
        dict(pid=256, kind="video", codec="H.264"), dict(pid=257, kind="audio", codec="AAC")])]
    return info


def round_trip(mode, segment, source):
    # The control copies both tracks. The comparison replaces just the video.
    video_options = ENCODE if mode == "encode" else ["-c:v", "copy"]
    ff("-n", "-i", "../fixture.mp4", *TRACKS, *video_options, "-c:a", "copy",
       *IDS, *SERVICE, "pre.ts")
    before = examine("pre.ts")
    elementary = video_hash("pre.ts")
    identical = before["decodedYuv420pSha256"] == source["decodedYuv420pSha256"]
    assert identical == (mode == "copy")
    if mode == "encode":
        assert elementary != source["annexB"]
    assert before["decodedS16leSha256"] == source["decodedS16leSha256"]
    if segment == "mpegts":
        options = ["-hls_segment_options",
                   "mpegts_service_id=101:mpegts_start_pid=256:mpegts_pmt_start_pid=4096", *SERVICE]
    else:
        # Repackage AAC from ADTS in the TS input for the MP4 fragments.
        options = ["-bsf:a", "aac_adtstoasc", "-hls_segment_options", "movie_timescale=90000"]
    ff("-n", "-i", "pre.ts", *TRACKS, "-c", "copy", "-f", "hls", "-hls_time", "1",
       "-hls_playlist_type", "vod", "-hls_segment_type", segment, *options, "play.m3u8")
    playlist = Path("play.m3u8").read_text()
    lengths = [float(value) for value in re.findall(r"#EXTINF:([0-9.]+),", playlist)]
    assert lengths == [1.0, 1.0, 1.0] and "#EXT-X-ENDLIST" in playlist
    assert ("#EXT-X-MAP:" in playlist) == (segment == "fmp4")
    playlist_clock = aac_clock("play.m3u8")
    ff("-n", "-protocol_whitelist", "file", "-i", "play.m3u8", *TRACKS, "-c", "copy",
       *IDS, *SERVICE, "reopened.ts")
    transport = read_program()
    after = examine("reopened.ts")
    selected = examine("selected.ts", audio=False)
    assert after["decodedS16leSha256"] == before["decodedS16leSha256"]
    assert after["decodedYuv420pSha256"] == before["decodedYuv420pSha256"] == selected["decodedYuv420pSha256"]
    segments = sorted(Path(".").glob("play*.ts"))
    assert len(segments) == (3 if segment == "mpegts" else 0)
    programs = {str(f): service(f) for f in ["pre.ts", "reopened.ts", *segments]}
    return dict(videoOptions=video_options, playlist=playlist, playlistAacClock=playlist_clock, transport=transport,
                before=before, annexB=elementary, after=after, selected=selected, programs=programs)


def main():
    if not __debug__:
        raise SystemExit("Run without Python optimization to enable assertions")
    with tempfile.TemporaryDirectory() as temp, contextlib.chdir(temp):
        generate()
        source = examine("fixture.mp4")
        source["annexB"] = video_hash("fixture.mp4")
        report = dict(source=source, gapControl=gap_control(source),
                      ffmpeg=command("ffmpeg", "-version").decode().splitlines()[0],
                      node=command("node", "--version").decode().strip(), routes={})
        for mode in ("copy", "encode"):
            for segment in ("mpegts", "fmp4"):
                name = f"{mode}-{segment}"
                Path(name).mkdir()
                with contextlib.chdir(name):
                    report["routes"][name] = round_trip(mode, segment, source)
        print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
