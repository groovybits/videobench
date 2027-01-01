#!/usr/bin/env python3
"""Verify eight one-second WKDownload exports with locally installed ffprobe."""
import hashlib
import json
import math
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import tempfile
import zipfile

EXPECTED = {('mp4', 'h264'), ('mp4', 'hevc'), ('mp4', 'av1'),
            ('ts', 'h264'), ('ts', 'mpeg2video'), ('ts', 'hevc'),
            ('hls-ts', 'h264'), ('hls-fmp4', 'hevc')}
MAX_BYTES = 512 * 1024 * 1024


def require(ok, message):
    if not ok:
        raise ValueError(message)


def safe_name(name):
    require(name and '\\' not in name and not any(ord(c) < 32 for c in name), 'unsafe path')
    p = PurePosixPath(name)
    require(not p.is_absolute() and all(x not in ('', '.', '..') for x in name.split('/'))
            and not re.search(r'[:?#%]', name), 'unsafe path or URI: ' + name)
    return p


def playlist(root, path):
    lines = path.read_text(encoding='utf-8-sig').splitlines()
    require(lines and lines[0].strip() == '#EXTM3U', 'invalid HLS playlist')
    refs, segments, has_map, end = [], [], False, False
    # Only media playlists with local, unencrypted resources are accepted.
    allowed = ('#EXTM3U', '#EXT-X-VERSION:', '#EXT-X-TARGETDURATION:',
               '#EXT-X-MEDIA-SEQUENCE:', '#EXT-X-PLAYLIST-TYPE:', '#EXTINF:',
               '#EXT-X-ENDLIST', '#EXT-X-INDEPENDENT-SEGMENTS',
               '#EXT-X-DISCONTINUITY', '#EXT-X-PROGRAM-DATE-TIME:',
               '#EXT-X-BYTERANGE:', '#EXT-X-MAP:')
    for line in lines[1:]:
        line = line.strip()
        if not line:
            continue
        if line.startswith('#'):
            require(any(line == t if not t.endswith(':') else line.startswith(t) for t in allowed),
                    'unsupported HLS tag: ' + line)
            if line.startswith('#EXT-X-MAP:'):
                match = re.fullmatch(r'#EXT-X-MAP:URI="([^"\r\n]+)"(?:,BYTERANGE="[0-9]+(?:@[0-9]+)?")?', line)
                require(match is not None, 'unsafe HLS map')
                refs.append(match.group(1))
                has_map = True
            if line == '#EXT-X-ENDLIST':
                end = True
        else:
            refs.append(line)
            segments.append(line)
    require(end and refs, 'incomplete HLS playlist')
    for ref in refs:
        part = safe_name(ref)
        target = path.parent.joinpath(*part.parts)
        require(target.is_file() and target.resolve().is_relative_to(root.resolve()),
                'missing or unsafe HLS resource: ' + ref)
    require(segments, 'HLS playlist has no segments')
    for ref in segments:
        with path.parent.joinpath(*safe_name(ref).parts).open('rb') as segment:
            header = segment.read(4096)
        if has_map:
            require(any(box in header for box in (b'moof', b'styp', b'sidx')),
                    'HLS segment is not fragmented MP4')
        else:
            require(len(header) >= 189 and header[0] == 0x47 and header[188] == 0x47,
                    'HLS segment is not MPEG-TS')
    return 'hls-fmp4' if has_map else 'hls-ts'


def extract(archive, root):
    with zipfile.ZipFile(archive) as z:
        infos = z.infolist()
        require(len(infos) <= 10000 and sum(i.file_size for i in infos) <= MAX_BYTES,
                'archive too large')
        seen = set()
        for info in infos:
            name = info.filename.rstrip('/')
            p = safe_name(name)
            require(name not in seen, 'duplicate archive path')
            seen.add(name)
            mode = info.external_attr >> 16
            require(not stat.S_ISLNK(mode) and (not stat.S_IFMT(mode) or
                    stat.S_ISREG(mode) or stat.S_ISDIR(mode)), 'unsafe archive member')
            dest = root.joinpath(*p.parts)
            if info.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
            else:
                dest.parent.mkdir(parents=True, exist_ok=True)
                with z.open(info) as source, dest.open('xb') as out:
                    while chunk := source.read(1024 * 1024):
                        out.write(chunk)
    lists = list(root.rglob('*.m3u8'))
    require(len(lists) == 1, 'expected exactly one HLS playlist')
    return lists[0], playlist(root, lists[0])


def probe(path):
    cmd = ['ffprobe', '-v', 'error', '-protocol_whitelist', 'file',
           '-allowed_extensions', 'ALL', '-count_frames', '-show_packets', '-show_streams',
           '-show_format', '-of', 'json', str(path)]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    require(result.returncode == 0, 'ffprobe: ' + result.stderr.strip()[:500])
    return json.loads(result.stdout)


def seconds(value, label):
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError('missing ' + label)
    require(math.isfinite(number), 'invalid ' + label)
    return number


def verify(path, kind):
    data = probe(path)
    streams = data.get('streams', [])
    video = [s for s in streams if s.get('codec_type') == 'video']
    audio = [s for s in streams if s.get('codec_type') == 'audio']
    require(len(video) == len(audio) == 1, 'expected one video and one audio stream')
    v, a = video[0], audio[0]
    require(a.get('codec_name') == 'aac', 'audio is not AAC')
    require(v.get('nb_read_frames') == '24', 'expected 24 decoded pictures')
    duration = seconds(data.get('format', {}).get('duration'), 'format duration')
    require(0.85 <= duration <= 1.20, 'format duration outside one-second tolerance')
    for stream in (v, a):
        if stream.get('duration') not in (None, 'N/A'):
            require(0.80 <= seconds(stream['duration'], 'stream duration') <= 1.20,
                    'stream duration outside one-second tolerance')
    for stream in (v, a):
        packets = [p for p in data.get('packets', []) if p.get('stream_index') == stream['index']]
        require(packets, 'missing media packets')
        starts = [seconds(p.get('pts_time'), 'packet timestamp') for p in packets]
        ends = [start + seconds(p.get('duration_time', 0), 'packet duration')
                for start, p in zip(starts, packets)]
        require(0.80 <= max(ends) - min(starts) <= 1.20,
                'packet timing outside one-second tolerance')
    vs = seconds(v.get('start_time'), 'video start time')
    aus = seconds(a.get('start_time'), 'audio start time')
    require(abs(vs - aus) <= 0.15, 'audio/video start times differ by over 150 ms')
    formats = set(data.get('format', {}).get('format_name', '').split(','))
    if kind == 'mp4':
        require('mp4' in formats or 'mov' in formats, 'not an MP4 container')
    elif kind == 'ts':
        require('mpegts' in formats, 'not an MPEG-TS container')
    return kind, v.get('codec_name')


def main():
    require(len(sys.argv) == 2, 'usage: verify-eight-exports.py FOLDER')
    folder = Path(sys.argv[1])
    require(folder.is_dir() and not folder.is_symlink(), 'folder must be a real directory')
    files = sorted(folder.iterdir())
    require(len(files) == 8 and all(p.is_file() and not p.is_symlink() for p in files),
            'folder must contain exactly eight regular files')
    seen = set()
    for path in files:
        digest = hashlib.sha256()
        with path.open('rb') as f:
            while chunk := f.read(1024 * 1024):
                digest.update(chunk)
        with tempfile.TemporaryDirectory(prefix='.verify-eight-exports-',
                                         dir=Path(__file__).resolve().parent) as tmp:
            if zipfile.is_zipfile(path):
                target, kind = extract(path, Path(tmp))
            else:
                target = path.resolve()
                suffix = path.suffix.lower()
                require(suffix in ('.mp4', '.ts'), 'unknown output type: ' + path.name)
                kind = suffix[1:]
            identity = verify(target, kind)
        require(identity in EXPECTED, 'unexpected detected output: ' + str(identity))
        require(identity not in seen, 'duplicate detected output: ' + str(identity))
        seen.add(identity)
        print('PASS', path.name, '/'.join(identity), 'sha256=' + digest.hexdigest(), flush=True)
    require(seen == EXPECTED, 'missing expected outputs')
    print('PASS all eight outputs')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, zipfile.BadZipFile, subprocess.TimeoutExpired, json.JSONDecodeError) as exc:
        print('FAIL:', exc, file=sys.stderr)
        sys.exit(1)
