"""Exercise the macOS MPEG-2 folder writer with generated movies and inspect each saved TS."""
import array
import hashlib
import json
import platform
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[1]
PLAYER = MAC.parents[1] / 'lab/videobench/bench.js'
SOURCES = ('StaticServer', 'SelectedFile', 'VMAFJob', 'MovieReader', 'QuickEncodes',
           'PlaybackCopy', 'AV1ReviewFile', 'DeliveryEncode')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def make_movie(movie, size, fps, duration):
    # The first image of each field pair has a white patch, the second black.
    source = (f'testsrc2=s={size}:r={fps}:d={duration},'
              'drawbox=x=0:y=0:w=64:h=64:t=fill:c=black,'
              "drawbox=x=0:y=0:w=64:h=64:t=fill:c=white:enable='not(mod(n,2))'")
    stereo = f'aevalsrc=0.25*sin(2*PI*440*t)|0.25*sin(2*PI*880*t):s=48000:d={duration}'
    subprocess.run(['ffmpeg', '-nostdin', '-n', '-v', 'error', '-filter_threads', '1',
                    '-f', 'lavfi', '-i', source, '-f', 'lavfi', '-i', stereo,
                    '-c:v', 'libx264', '-threads:v', '2', '-preset', 'ultrafast', '-crf', '20',
                    '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', movie], check=True, timeout=90)


def transport(movie, duration):
    """Check continuity and program clock references in these short, single-service outputs."""
    counters = {}
    clocks = []
    with movie.open('rb') as source:
        for i, packet in enumerate(iter(lambda: source.read(188), b'')):
            require(len(packet) == 188 and packet[0] == 0x47 and not packet[1] & 0x80,
                    f'Invalid TS packet {i}')
            pid = (packet[1] & 31) * 256 + packet[2]
            if pid == 8191:  # Stuffing has no continuity requirement.
                continue
            flags = packet[3] & 0x30
            cc = packet[3] & 15
            require(flags, f'Invalid adaptation control at packet {i}')
            if pid in counters:
                require(cc == (counters[pid] + bool(flags & 16)) % 16,
                        f'Continuity error on PID {pid} at packet {i}')
            counters[pid] = cc
            if flags & 32 and packet[4]:
                require(packet[4] <= 183 and not packet[5] & 0x80, f'Discontinuity at packet {i}')
                if packet[5] & 16:
                    require(pid == 256 and packet[4] >= 7, f'Unexpected PCR at packet {i}')
                    value = int.from_bytes(packet[6:12], 'big')
                    extension = value & 511
                    require(extension < 300, f'Invalid PCR extension at packet {i}')
                    clocks.append((value >> 15) * 300 + extension)
    gaps = [b - a for a, b in zip(clocks, clocks[1:])]
    require(gaps and min(gaps) > 0 and max(gaps) <= 2_700_000, 'Missing or irregular PCR')
    # Allow one 100 ms clock interval at each end of this short generated file.
    require(abs(sum(gaps) - duration * 27_000_000) <= 5_400_000, 'Incomplete PCR coverage')
    return max(gaps) / 27000


def decode(movie, *args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-threads', '2',
                                    '-filter_threads', '1', '-i', movie, *args, '-'], timeout=60)


def check_fields(movie, scan, count):
    # Read alternating luma rows in the patch. The bitstream flags alone cannot prove field order.
    pixels = decode(movie, '-map', '0:v:0', '-vf', 'crop=16:16:16:16,extractplanes=y',
                    '-fps_mode', 'passthrough', '-f', 'rawvideo')
    require(len(pixels) == count * 256, 'Unexpected patch count')
    for i in range(count):
        patch = pixels[i * 256:(i + 1) * 256]
        even = sum(sum(patch[y:y + 16]) for y in range(0, 256, 32))
        odd = sum(patch) - even
        first, second = (even, odd) if scan == 'tff' else (odd, even)
        require(first - second > 128 * 100, f'Wrong field order at frame {i}')


def check_sound(movie, frames, packets, start, end):
    require(len(frames) == packets, f'Expected {packets} audio frames, got {len(frames)}')
    tick = frames[0]['pts']
    require(abs(tick - start) * 48000 <= frames[0]['nb_samples'] * 90000, 'Late or early audio start')
    for frame in frames:
        require(frame['pts'] == tick, 'Audio timestamp gap')
        tick += frame['nb_samples'] * 90000 // 48000
    require(abs(tick - end) * 48000 <= frames[-1]['nb_samples'] * 90000, 'Late or early audio end')
    pcm = array.array('h', decode(movie, '-map', '0:a:0', '-f', 's16le'))
    require(len(pcm) == 2 * sum(f['nb_samples'] for f in frames), 'Short audio decode')
    for channel, expected in enumerate((440, 880)):
        samples = pcm[48000 + channel:96000:2]  # Half a second, after priming.
        hz = 2 * sum(a <= 0 < b for a, b in zip(samples, samples[1:]))
        require(abs(hz - expected) <= 4, f'Channel {channel} measured {hz} Hz')


def inspect(movie, size, rate, scan, gop, count, audio, packets):
    duration = count / Fraction(rate)
    gap = transport(movie, duration)
    fields = ('program=program_id,pmt_pid,pcr_pid:stream=codec_name,id,nb_read_packets,'
              'width,height,channels,sample_rate,time_base,field_order:'
              'frame=media_type,pts,key_frame,interlaced_frame,top_field_first,nb_samples')
    data = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-threads', '2', '-show_frames', '-count_packets',
        '-show_entries', fields, '-of', 'json', movie], timeout=60))
    program, = data['programs']
    require((program['program_id'], program['pmt_pid'], program['pcr_pid']) == (101, 4096, 256),
            'Wrong program, PMT or PCR PID')
    expected = {256: 'mpeg2video'}
    if audio != 'none':
        expected[257] = audio
    for streams in (program['streams'], data['streams']):
        require(len(streams) == len(expected) and
                {int(s['id'], 0): s['codec_name'] for s in streams} == expected, 'Unexpected tracks')
        require(all(s['time_base'] == '1/90000' for s in streams), 'Unexpected clock')
    tracks = {int(s['id'], 0): s for s in data['streams']}
    video = tracks[256]
    order = {'progressive': 'progressive', 'tff': 'tt', 'bff': 'bb'}[scan]
    require(f"{video['width']}x{video['height']}" == size and video['field_order'] == order,
            'Wrong dimensions or field order')
    frames = [f for f in data['frames'] if f['media_type'] == 'video']
    require(len(frames) == count, f'Expected {count} pictures, got {len(frames)}')
    start = frames[0]['pts']
    step = Fraction(90000) / Fraction(rate)
    for i, frame in enumerate(frames):
        require(frame['pts'] == start + step * i, f'Wrong PTS at picture {i}')
        require(i % gop or frame['key_frame'], f'Missing forced keyframe at picture {i}')
        require(frame['interlaced_frame'] == (scan != 'progressive'), f'Wrong scan at picture {i}')
        if scan != 'progressive':
            require(frame['top_field_first'] == (scan == 'tff'), f'Wrong field flag at picture {i}')
    if scan != 'progressive':
        check_fields(movie, scan, count)
    if audio != 'none':
        track = tracks[257]
        require(track['channels'] == 2 and track['sample_rate'] == '48000', 'Wrong audio format')
        require(int(track['nb_read_packets']) == packets, 'Wrong audio packet count')
        sound = [f for f in data['frames'] if f['media_type'] == 'audio']
        check_sound(movie, sound, packets, start, start + count * step)
    mbps = movie.stat().st_size * 8 / float(duration) / 1e6
    print(f'PASS {scan} {rate} fps, {count} pictures, {audio} {packets} packets, '
          f'longest PCR gap {gap:.3f} ms, TS {mbps:.3f} Mb/s', flush=True)


def fingerprint(source):
    with source.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').digest()


def verify_refusals(tmp):
    source = tmp / 'short.mov'
    make_movie(source, '320x180', '24', '1')
    digest = fingerprint(source)
    folder = tmp / 'refused'
    folder.mkdir()
    for changes in (dict(scan='tff', fps='24'), dict(videoPid='256', audioPid='256'),
                    dict(audio='mp2', channels='6'), dict(audioIndex='1')):
        settings = dict(codec='mpeg2', container='ts', **changes)
        result = subprocess.run([tmp / 'driver', PLAYER, source, folder, json.dumps(settings)],
                                capture_output=True, text=True, timeout=30)
        expected = 'no audio track 1.' if 'audioIndex' in changes else 'Delivery error settings.'
        require(result.returncode == 1 and expected in result.stderr and not any(folder.iterdir()),
                f'Expected refusal without output for {changes}, got {result.stderr}')
        require(fingerprint(source) == digest, 'Original changed')
        print(f'PASS refused {changes} without output', flush=True)


def run(tmp):
    subprocess.run(['xcrun', 'swiftc', '-j', '3', '-target', platform.machine() + '-apple-macos14.0',
                    '-module-cache-path', tmp / 'cache', *(MAC / 'Sources' / (s + '.swift') for s in SOURCES),
                    HERE / 'main.swift', '-o', tmp / 'driver'], check=True, timeout=180)
    # Inputs have exactly twice the output frame rate for interlaced delivery.
    for scan, size, fps, duration, rate, gop, count, modes in (
            ('progressive', '1280x720', '30', '16', '30', 15, 480,
             {'aac': 751, 'mp2': 667, 'ac3': 500, 'none': 0}),
            ('tff', '1920x1080', '50', '4', '25', 12, 100, {'aac': 189}),
            ('bff', '1920x1080', '60000/1001', '4.004', '30000/1001', 15, 120, {'aac': 189})):
        source = tmp / (scan + '.mov')
        make_movie(source, size, fps, duration)
        digest = fingerprint(source)
        for audio, packets in modes.items():
            folder = tmp / (scan + '-' + audio)
            folder.mkdir()
            settings = dict(codec='mpeg2', container='ts', size=size, fps=rate, scan=scan, gop=str(gop),
                            keyPlacement='force', bitrate='8000', service='101', pmtPid='4096',
                            videoPid='256', audioPid='257', audio=audio, channels='2', audioHz='48000',
                            audioRate='192')
            subprocess.run([tmp / 'driver', PLAYER, source, folder, json.dumps(settings)],
                           check=True, timeout=120)
            require(fingerprint(source) == digest, 'Original changed')
            saved, = folder.glob('*/output.ts')
            inspect(saved, size, rate, scan, gop, count, audio, packets)
    verify_refusals(tmp)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='mpeg2-delivery-') as work:
        run(Path(work))
