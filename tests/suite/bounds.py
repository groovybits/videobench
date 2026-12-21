"""Offline filter contract checks. Run with python3 tests/suite/bounds.py /path/to/ffmpeg-phalign."""
import argparse
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory


def sound_fixture(path):
    # One sample past the audio limit, with deterministic nonperiodic content.
    subprocess.run([
        'ffmpeg', '-nostdin', '-v', 'error', '-cpucount', '2', '-filter_threads', '1',
        '-f', 'lavfi', '-i',
        'anoisesrc=r=48000:amplitude=0.25:seed=621,atrim=end_sample=576001',
        '-c:a', 'pcm_s16le', path,
    ], timeout=15, check=True)
    probe = subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_entries', 'stream=duration_ts,time_base',
        '-of', 'json', path,
    ], timeout=15)
    stream, = json.loads(probe)['streams']
    assert stream['time_base'] == '1/48000' and stream['duration_ts'] == 576001


def check(ff, audio, name, *, video=(8, 8), samples=(24000, 24000), options='', reject=None,
          size='96x64'):
    # Only the separate combined-pixel test uses large generated pictures.
    cmd = [ff, '-nostdin', '-hide_banner', '-nostats', '-cpucount', '2',
           '-filter_complex_threads', '1']
    sources = []
    inputs = ''
    labels = []
    has_video = name != 'audioalign'
    has_audio = name in ('audioalign', 'avalign')
    if has_video:
        for i, n in enumerate(video):
            sources.append(f'testsrc2=size={size}:rate=24,trim=end_frame={n}[v{i}]')
        inputs += '[v0][v1]'
        labels += ['[x]', '[y]']
    if has_audio:
        for i, n in enumerate(samples):
            cmd.extend(['-i', audio])
            sources.append(f'[{i}:a]atrim=end_sample={n}[a{i}]')
        inputs += '[a0][a1]'
        labels += ['[m]', '[n]']
    outputs = ''.join(labels)
    sources.append(inputs + name + options + outputs)
    cmd.extend(['-filter_complex', ';'.join(sources)])
    for label in labels:
        cmd.extend(['-map', label])
    # Frame CRC records let us check the output lengths and agreement of the
    # paired streams, including the last partial audio block.
    cmd.extend(['-threads', '1', '-f', 'framecrc', '-'])
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    log = proc.stderr
    info = (name, options, video, size, samples, proc.returncode, log[-1300:])
    packets = [[] for _ in labels]
    for row in proc.stdout.splitlines():
        if row.startswith('#') or not row:
            continue
        stream, _, pts, duration, size, crc, *_ = row.split(',')
        packets[int(stream)].append((int(pts), int(duration), int(size), crc.strip()))
    if reject:
        # Crashes, unrelated failures, stale output and silent acceptance fail.
        assert proc.returncode > 0 and reject in log and not any(packets), info
        return
    assert proc.returncode == 0, info
    for left, right in zip(packets[::2], packets[1::2]):
        assert left and left == right, info
        clock = 0
        for pts, duration, size, _ in left:
            assert pts == clock and duration > 0 and size > 0, info
            clock += duration
    if has_video:
        count = min(video)
        if name != 'phalign':
            assert f'reference_count={video[0]} candidate_count={video[1]} matched={count}' in log, info
        matches = re.findall(r'pair=(\d+) reference=(\d+) candidate=(\d+) distance=(\d+)', log)
        assert [tuple(map(int, row)) for row in matches] == [(i, i, i, 0) for i in range(count)], info
        assert len(packets[0]) == count, info
    if has_audio:
        count = min(samples)
        assert f'lag_samples=0 overlap_samples={count} ' in log, info
        assert sum(packet[1] for packet in packets[-1]) == count, info
    if name == 'avalign':
        assert 'av_delta_us=0 ' in log, info


def run(ff, audio):
    for name in ['framealign', 'avalign']:
        for side in [0, 1]:
            counts = [8, 8]
            counts[side] = 2048
            check(ff, audio, name, video=counts)
            counts[side] += 1
            check(ff, audio, name, video=counts, reject='Batch limit exceeded')
        check(ff, audio, name, options='=relock=2', reject="Error applying option 'relock'")
        check(ff, audio, name, options='=file_recovery=1')
        check(ff, audio, name, options='=file_recovery=2', reject="Error applying option 'file_recovery'")
        check(ff, audio, name, options='=file_recovery=1:relock=1',
              reject='Choose file_recovery or relock')
        print(name, 'accepted 2048 pictures and rejected 2049 on either side.',
              'File recovery preserved the control. Invalid booleans and conflicting modes rejected.')
    for name in ['audioalign', 'avalign']:
        for limit in [24000, 576000]:
            check(ff, audio, name, samples=(limit, limit))
        check(ff, audio, name, samples=(23999, 23999), reject='No reliable constant audio offset')
        for samples in [(576001, 576000), (576000, 576001)]:
            check(ff, audio, name, samples=samples, reject='Expected at most 12 seconds')
        print(name, 'accepted 0.5 and 12 seconds. Rejected one sample too short or too long.')
    for options in ['=window=1:distance=0', '=window=32:distance=64']:
        check(ff, audio, 'phalign', options=options)
    for option, value in [('window', 0), ('window', 33), ('distance', -1), ('distance', 65)]:
        check(ff, audio, 'phalign', options=f'={option}={value}', reject=f"Error applying option '{option}'")
    print('phalign accepted both window and distance endpoints. Rejected all four out-of-range values.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ffmpeg_phalign')
    args = parser.parse_args()
    if not __debug__:
        parser.error('Run with Python assertions enabled.')
    with TemporaryDirectory() as tmp:
        audio = Path(tmp) / 'noise.wav'
        sound_fixture(audio)
        run(args.ffmpeg_phalign, audio)
