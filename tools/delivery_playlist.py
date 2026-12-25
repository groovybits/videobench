# SPDX-License-Identifier: LGPL-2.1-or-later
"""Build a local HLS master from the queue's FFmpeg MPEG-TS VOD playlists."""
from fractions import Fraction
from itertools import accumulate
from pathlib import Path
import re
import stat

SECOND = 1_000_000
HEADERS = {'#EXT-X-VERSION:6', '#EXT-X-MEDIA-SEQUENCE:0',
           '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS'}


def _size(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not info.st_size:
        raise ValueError(f'Expected a nonempty local file for {path.name}.')
    return info.st_size


def _media(directory):
    if not stat.S_ISDIR(directory.lstat().st_mode):
        raise ValueError('Expected a local rendition directory.')
    index = directory / 'index.m3u8'
    if _size(index) > 4 * 1024 * 1024:
        raise ValueError('Media playlist exceeds 4 MiB.')
    text = index.read_bytes().decode('ascii').replace('\r\n', '\n')
    lines = text.removesuffix('\n').split('\n')
    if (len(lines) < 9 or lines[0] != '#EXTM3U' or lines[-1] != '#EXT-X-ENDLIST'
            or (len(lines) - 7) % 2 or len(lines) > 200_007):
        raise ValueError('Expected a complete VOD playlist with 1–100,000 segments and ENDLIST.')
    headers = set(lines[1:6])
    if len(headers) != 5 or not HEADERS.issubset(headers):
        raise ValueError('Expected independent FFmpeg VOD headers.')
    target = re.fullmatch(r'#EXT-X-TARGETDURATION:([1-9]|10)', (headers - HEADERS).pop())
    if not target:
        raise ValueError('Expected a target duration of 1–10 seconds.')
    target = int(target[1])
    durations, sizes = [], []
    for i in range(6, len(lines) - 1, 2):
        name = f'seg-{len(sizes):05d}.ts'
        interval = re.fullmatch(r'#EXTINF:([0-9]{1,2})(?:\.([0-9]{1,6}))?,', lines[i])
        if not interval or lines[i + 1] != name:
            raise ValueError(f'Expected EXTINF and local segment {name}.')
        us = int(interval[1]) * SECOND + int((interval[2] or '').ljust(6, '0'))
        if not 0 < us < target * SECOND + SECOND // 2 or (us < 100_000 and i < len(lines) - 3):
            raise ValueError(f'Invalid segment duration for {name}.')
        durations.append(us)
        sizes.append(_size(directory / name))
    return target, durations, sizes


def _rates(target, durations, sizes):
    # HLS peak uses contiguous segments covering 0.5–1.5 target durations.
    # Non-final segments last at least 100 ms, bounding the inner loop.
    def bps(size, us):
        return (8 * SECOND * size + us - 1) // us

    half = target * SECOND // 2
    peak = 0
    for start in range(len(sizes)):
        elapsed = size = 0
        for end in range(start, len(sizes)):
            elapsed += durations[end]
            if elapsed > 3 * half:
                break
            size += sizes[end]
            if elapsed >= half:
                peak = max(peak, bps(size, elapsed))
    if not peak:
        raise ValueError('Clip is too short for its target duration.')
    return peak, bps(sum(sizes), sum(durations))


def _attributes(row):
    width, height = row.get('width'), row.get('height')
    audio, codecs, fps = row.get('audio'), row.get('codecs'), row.get('fps')
    if (type(audio) is not bool or not isinstance(codecs, str)
            or not re.fullmatch(r'avc1\.[0-9A-Fa-f]{6}' + (r',mp4a\.40\.2' if audio else ''), codecs)):
        raise ValueError('Expected AVC and optional AAC-LC codec identifiers.')
    if (not all(type(n) is int and 0 < n <= 3840 for n in (width, height))
            or width * height > 3840 * 2160 or not isinstance(fps, str)
            or not re.fullmatch(r'[1-9][0-9]{0,11}(?:/[1-9][0-9]{0,11})?', fps)
            or not 1 <= Fraction(fps) <= 240):
        raise ValueError('Invalid rendition dimensions or frame rate.')
    return f'RESOLUTION={width}x{height},FRAME-RATE={float(Fraction(fps)):.3f},CODECS="{codecs}"'


def write_master(folder: Path, rows: list[dict]) -> dict:
    """Validate a fresh staging directory and report measured bit rates in playlist order."""
    if not 1 <= len(rows) <= 6 or not stat.S_ISDIR(folder.lstat().st_mode):
        raise ValueError('Expected one to six local renditions.')
    attributes, variants, boundaries = {}, [], []
    for row in rows:
        slot = row.get('id') if isinstance(row, dict) else None
        if not isinstance(slot, str) or not re.fullmatch(r'VB0[1-6]', slot) or slot in attributes:
            raise ValueError('Expected unique rendition IDs VB01 through VB06.')
        attributes[slot] = _attributes(row)
        target, durations, sizes = _media(folder / slot)
        if not variants:
            common_target = target
        elif (target != common_target or row['audio'] != rows[0]['audio']
              or len(durations) != len(boundaries[0])):
            raise ValueError(f'{slot} has a different target, audio selection or segment count.')
        boundaries.append(list(accumulate(durations)))
        peak, average = _rates(target, durations, sizes)
        variants.append(dict(id=slot, playlist=f'{slot}/index.m3u8', bytes=sum(sizes),
                             bandwidth=peak, average_bandwidth=average))

    if any(max(ends) - min(ends) > 1000 for ends in zip(*boundaries)):
        raise ValueError('Rendition segment boundaries differ by over 1 ms.')
    variants.sort(key=lambda v: (v['bandwidth'], v['average_bandwidth'], v['id']))
    lines = ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-INDEPENDENT-SEGMENTS']
    for v in variants:
        lines.append(f'#EXT-X-STREAM-INF:BANDWIDTH={v["bandwidth"]},'
                     f'AVERAGE-BANDWIDTH={v["average_bandwidth"]},{attributes[v["id"]]}')
        lines.append(v['playlist'])
    with (folder / 'master.m3u8').open('x', encoding='ascii', newline='\n') as output:
        output.write('\n'.join(lines) + '\n')
    return dict(master='master.m3u8', target_duration=common_target, segments=len(boundaries[0]),
                duration_us=max(b[-1] for b in boundaries), variants=variants)
