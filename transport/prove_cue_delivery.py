#!/usr/bin/env python3
"""Check synthetic SCTE-35 delivery through local MPEG-TS HLS and back."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
FIXTURE = runpy.run_path(str(ROOT / 'prove_cues.py'))
compare = runpy.run_path(str(ROOT / 'examples/compare.py'))['compare']
compare_cues = runpy.run_path(str(ROOT / 'examples/cue_diff.py'))['compare_cues']
LABELS = ['77', '77', '88', '99', 'signal']
HASHES = {'SHA256:' + hashlib.sha256(data).hexdigest(): label
          for data, label in zip(FIXTURE['reference_sections'](), LABELS)}


def packets(path):
    # FFprobe exposes demuxed data packets. A payload match alone says
    # nothing about PMT registration, section framing or cue timing.
    raw = subprocess.check_output([
        'ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-f', 'mpegts',
        '-select_streams', 'd', '-show_data_hash', 'sha256', '-show_entries',
        'stream=codec_name:packet=data_hash', '-of', 'json', path], timeout=15)
    probe = json.loads(raw)
    codecs = [s.get('codec_name', 'unknown') for s in probe['streams']]
    labels = [HASHES.get(p['data_hash'], 'other') for p in probe['packets']]
    print(path.stem, 'data streams', codecs, 'matching section payloads', labels)
    return codecs, labels


def copy(source, streams, *options):
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-protocol_whitelist', 'file',
                    '-i', source.name, '-map', streams, '-c', 'copy', *options],
                   cwd=source.parent, check=True, timeout=20)


def delivery(source, name, streams):
    folder = source.parent
    playlist = folder / (name + '.m3u8')
    copy(source, streams, '-f', 'hls', '-hls_playlist_type', 'vod', '-hls_segment_type', 'mpegts',
         '-hls_time', '0.96', '-hls_segment_filename', name + '-%02d.ts', playlist.name)
    lines = playlist.read_text().splitlines()
    assert lines[0] == '#EXTM3U' and lines[-1] == '#EXT-X-ENDLIST'
    assert not any(line.startswith('#EXT-X-DISCONTINUITY') for line in lines)
    files = [line for line in lines if line and not line.startswith('#')]
    assert 2 <= len(files) <= 50 and files == [f'{name}-{i:02d}.ts' for i in range(len(files))]
    assert sum(line.startswith('#EXTINF:') for line in lines) == len(files)
    joined = folder / (name + '-segments.ts')
    with joined.open('xb') as output:
        for file in files:
            data = (folder / file).read_bytes()
            assert data and len(data) % 188 == 0
            output.write(data)
    yield joined
    returned = folder / (name + '-return.ts')
    copy(playlist, '0', '-f', 'mpegts', returned.name)
    yield returned


def inspect(source, target):
    report = json.loads(compare(source, target, console=True))
    assert report['pairs'] == [[i, i] for i in range(50)]
    assert all(len(deck['frames']) == 50 for deck in report['decks'])
    assert all(frame[-1] == 'Packet' for deck in report['decks'] for frame in deck['frames']), (
        'All generated picture timestamps must resolve before comparing cue timing')
    summary = compare_cues(report)
    delta = summary['picture_delta_90k']
    a, b = [deck['transport'] for deck in report['decks']]
    assert not a['cue_errors'] and [r[4] for r in a['cues']] == [77, 77, 88, 99, None]
    assert a['cues'][-1][3] == 'TimeSignal'
    events = summary['events']
    # The generated signal is unique and has no ID. Check its clock separately.
    times = [r[7] for r in b['cues'] if r[3] == 'TimeSignal']
    exact = (delta is not None and not b['cue_errors'] and [r[4] for r in b['cues']] == [77, 77, 88, 99, None]
             and times == [(a['cues'][-1][7] + delta) % FIXTURE['WRAP']]
             and all(e['status'] == 'same_time' and e['observations'][0] == e['observations'][1]
                     for e in events))
    print(target.stem, '50 picture pairs, offset in ticks', delta,
          'registered cue rows', len(b['cues']), 'errors', len(b['cue_errors']),
          'events', [(e['event_id'], e['status'], e['observations'][1]) for e in events],
          'signals', len(times), 'preserved' if exact else 'NOT PRESERVED')
    return exact, b


def check(folder):
    print(subprocess.check_output(['ffmpeg', '-version'], text=True, timeout=10).splitlines()[0])
    source = FIXTURE['recordings'](folder, separate=True)[0]
    separate = folder / 'separate.ts'
    source_codecs, _ = packets(source)
    control_packets = packets(separate)
    exact, _ = inspect(source, separate)
    assert source_codecs == ['scte_35'] and control_packets == (['scte_35'], LABELS) and exact
    for path in delivery(source, 'video', '0:v'):
        video_packets = packets(path)
        exact, transport = inspect(source, path)
        assert video_packets == ([], []) and not exact
        assert not transport['cues'] and not transport['cue_errors']
    print('PASS registered and video-only controls')
    preserved = True
    for recording in (source, separate):
        for path in delivery(recording, recording.stem, '0'):
            packets(path)
            exact, _ = inspect(recording, path)
            preserved &= exact
    return preserved


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O so the fixture checks are active.')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--require-preserved', action='store_true',
                        help='also require all five timed observations at every all-stream stage')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        preserved = check(Path(folder))
    if not preserved:
        print('At least one all-stream output did not preserve the five registered cues and timing.')
        if args.require_preserved:
            raise SystemExit(1)
