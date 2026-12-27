#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Package completed local H.264 variants as continuous SPTS and adaptive HLS VOD."""
import argparse
from fractions import Fraction
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import stat
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sources = runpy.run_path(str(HERE / 'delivery_sources.py'))
write_master = runpy.run_path(str(HERE / 'delivery_playlist.py'))['write_master']
local_path = sources['avc'].local_path
CLOCK = 90_000
# One fixed shift for both muxers and all tracks. Per-rendition auto shifts
# would move the audio and video origins by different B-frame reorder delays.
SHIFT = 2
MAX_PACKETS = 100_000
MOV = ['-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0']
LOCAL = ['-protocol_whitelist', 'file', '-threads', '1', '-max_pixels', '8294400']


SERVICE_SCOPE = ('Only video and optional AAC audio are packaged. '
                 'Separate subtitles, teletext and SCTE-35 cues are unsupported. '
                 'Check embedded captions separately.')


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def fingerprint(path, copy=None):
    digest = hashlib.sha256()
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as f:
        info = os.fstat(f.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, 'Use regular local files.')
        while chunk := f.read(1024 * 1024):
            digest.update(chunk)
            if copy:
                require(f.tell() <= info.st_size, 'A source changed while packaging.')
                copy.write(chunk)
    return dict(bytes=info.st_size, sha256=digest.hexdigest())


def probe(path, *args):
    fmt = MOV if path.suffix == '.mp4' else ['-f', 'mpegts']
    result = subprocess.run(['ffprobe', '-v', 'error', *LOCAL, *fmt, *args, '-of', 'json', '-i', path],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            check=True, timeout=60)
    return json.loads(result.stdout)


def inspect(path, slot):
    fields = ('codec_name,codec_type,width,height,pix_fmt,field_order,time_base,avg_frame_rate,'
              'color_transfer,profile,channels,sample_rate,extradata')
    streams = probe(path, '-show_entries', 'stream=' + fields + ':stream_tags=language', '-show_data')['streams']
    video = streams[0]
    require(len(streams) in (1, 2) and video['codec_name'] == 'h264'
            and video['pix_fmt'] == 'yuv420p' and video['field_order'] == 'progressive'
            and video.get('color_transfer', 'unknown') in ('unknown', 'bt709', 'smpte170m', 'bt470bg'),
            'Use progressive, 8-bit SDR H.264 variants with 4:2:0 sampling.')
    match = re.search(r'00000000:\s*01([0-9a-f]{2}) ([0-9a-f]{4})', video['extradata'], re.I)
    require(match, 'Missing AVC configuration.')
    codecs = 'avc1.' + ''.join(match.groups()).upper()
    sound = None
    if len(streams) == 2:
        track = streams[1]
        require(track['codec_name'] == 'aac' and track.get('profile') == 'LC'
                and track['sample_rate'] in ('44100', '48000') and track['channels'] in (1, 2),
                'Choose AAC-LC at 44.1 or 48 kHz, mono or stereo.')
        codecs += ',mp4a.40.2'
        sound = (track['sample_rate'], track['channels'], sources['avc'].audio_language(track))
    row = dict(id=slot, width=video['width'], height=video['height'], fps=video['avg_frame_rate'],
               codecs=codecs, audio=sound is not None)
    return row, sound, [Fraction(s['time_base']) for s in streams]


def packets(path, bases, shift=0, language=None):
    data = probe(path, '-read_intervals', f'%+#{MAX_PACKETS + 1}',
                 '-show_entries', 'packet=stream_index,pts,dts,flags:packet_side_data='
                                  ':stream=codec_type:stream_tags=language')
    if len(bases) > 1:
        tags = [sources['avc'].audio_language(s) for s in data['streams'] if s['codec_type'] == 'audio']
        require(tags == [language], 'Audio language changed during packaging.')
    require(0 < len(data['packets']) <= MAX_PACKETS, 'Use 1–100,000 packets per variant.')
    tracks = [[] for _ in bases]
    for packet in data['packets']:
        i = packet['stream_index']
        require(0 <= i < len(bases) and 'C' not in packet['flags'], 'Unexpected track or damaged packet.')
        pts, dts = (round(packet[key] * bases[i] * CLOCK) + shift * CLOCK for key in ('pts', 'dts'))
        require(dts >= 0 and (not tracks[i] or dts > tracks[i][-1][1]), 'Invalid decode clock.')
        tracks[i].append((pts, dts, 'K' in packet['flags']))
    require(tracks[0] and tracks[0][0][2], 'A video segment needs an initial keyframe.')
    return tracks


def check_copy(original, output):
    for before, after in zip(original, output):
        require(before and len(before) == len(after)
                and all(abs(p - q) <= 1 and abs(d - e) <= 1 and k == l
                        for (p, d, k), (q, e, l) in zip(before, after)),
                'A packet, keyframe or timestamp changed during packaging.')


def remux(folder, path, slot, seconds, language):
    (folder / slot).mkdir()
    copy = ['-map', '0:v:0', '-map', '0:a:0?', '-codec', 'copy', '-bsf:v', 'h264_mp4toannexb',
            '-map_metadata', '-1', '-map_chapters', '-1', '-avoid_negative_ts', 'disabled',
            '-output_ts_offset', str(SHIFT), '-muxdelay', '0']
    if language:
        copy.extend(['-metadata:s:a:0', 'language=' + language])
    subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-nostdin', '-n', '-copyts', *LOCAL, *MOV,
                    '-i', path, *copy, '-f', 'mpegts', slot + '.ts', *copy, '-f', 'hls',
                    '-hls_time', str(seconds), '-hls_playlist_type', 'vod', '-hls_segment_type', 'mpegts',
                    '-hls_flags', 'independent_segments', '-hls_segment_filename', slot + '/seg-%05d.ts',
                    slot + '/index.m3u8'], cwd=folder, stdin=subprocess.DEVNULL,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=180)


def verify(folder, slot, original, language):
    bases = [Fraction(1, CLOCK)] * len(original)
    check_copy(original, packets(folder / (slot + '.ts'), bases, language=language))
    combined = [[] for _ in bases]
    switches = []
    for path in sorted((folder / slot).glob('seg-*.ts')):
        part = packets(path, bases, language=language)
        for track, chunk in zip(combined, part):
            track.extend(chunk)
        # EXTINF can agree even when audio packets cross different segment
        # boundaries. Compare the actual cut on every track before switching.
        pictures = sorted(p[0] for p in part[0])
        require(pictures[0] == part[0][0][0] and len(set(pictures)) == len(pictures)
                and (not switches or pictures[0] > switches[-1][1][-1]),
                'Use closed GOPs with distinct presentation times.')
        switches.append((part[0][0][1], pictures, [p[0] for track in part[1:] for p in track]))
    check_copy(original, combined)
    return switches


def package(args):
    kind, root = ('queue', args.queue) if args.queue else ('sweep', args.sweep)
    rows = sources['collect'](kind, root)
    dest = args.output.parent.resolve(strict=True) / args.output.name
    require(not os.path.lexists(dest) and root.resolve() not in dest.parents,
            'Choose a new output folder outside the completed inputs.')
    with tempfile.TemporaryDirectory(prefix='.vb-delivery-', dir=dest.parent) as tmp:
        folder = Path(tmp) / 'publish'
        folder.mkdir(mode=0o700)
        variants, reference = [], None
        for row in rows:
            slot = row['id']
            require(row['duration_us'] <= 600_000_000 and row['bytes'] <= 512 * 1024**2,
                    'Choose a window up to 10 minutes and 512 MiB per variant.')
            require(all(row[k] == rows[0][k] for k in ('source_sha256', 'start_us', 'duration_us')),
                    'Use the same source and time window for every variant.')
            path = Path(tmp) / (slot + '.mp4')
            with path.open('xb') as copy:
                require(fingerprint(row['path'], copy) == {k: row[k] for k in ('bytes', 'sha256')},
                        'A source changed while packaging.')
            variant, audio, bases = inspect(path, slot)
            language = audio[2] if audio else None
            original = packets(path, bases, SHIFT, language)
            # A single FRAME-RATE for the ladder must describe actual playback,
            # even when the encoder inherited a variable-rate phone recording.
            fps = Fraction(variant['fps'])
            pictures = sorted(p[0] for p in original[0])
            require(1 <= fps <= 240 and all(abs(t - pictures[0] - round(i * CLOCK / fps)) <= 1
                                           for i, t in enumerate(pictures)),
                    f'{slot} needs a constant frame rate. Set the same fps on every recipe.')
            remux(folder, path, slot, args.segment_seconds, language)
            switches = verify(folder, slot, original, language)
            require(reference is None or reference == (audio, switches),
                    f'{slot} does not switch cleanly. Match frame rate, GOP, B-frames, AAC settings and audio language.')
            reference = (audio, switches)
            variants.append(dict(**variant, transport=slot + '.ts', pictures=len(original[0]),
                                 audio_packets=len(original[1]) if audio else 0))
            path.unlink()
        receipt = write_master(folder, variants)
        for item in receipt['variants']:
            item.update(next(v for v in variants if v['id'] == item['id']))
        receipt.update(schema='videobench.delivery.v1', offset_90khz=SHIFT * CLOCK,
                       files={p.relative_to(folder).as_posix(): fingerprint(p)
                              for p in sorted(folder.rglob('*')) if p.is_file()})
        (folder / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
        require(not os.path.lexists(dest), 'The output folder is now in use.')
        folder.rename(dest)
    if len(rows) > 1 and receipt['segments'] == 1:
        print('Only one segment per rendition. For switching, try a longer clip or a shorter GOP.')
    print(SERVICE_SCOPE)
    print(f"Packaged {len(rows)} rendition(s), {receipt['segments']} segments each. Open master.m3u8.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=SERVICE_SCOPE)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--queue', type=local_path, help='completed variant-queue directory')
    group.add_argument('--sweep', type=local_path, help='completed encode-variants directory')
    parser.add_argument('--output', type=local_path, required=True, help='new local delivery directory')
    parser.add_argument('--segment-seconds', type=int, choices=range(1, 11), default=2)
    try:
        package(parser.parse_args())
    except ValueError as exc:
        parser.exit(1, f'Packaging stopped. {exc}\n')
    except (OSError, subprocess.SubprocessError, LookupError, ArithmeticError, TypeError):
        parser.exit(1, 'Packaging stopped. Check FFmpeg, the local variants and free space.\n')


if __name__ == '__main__':
    main()
