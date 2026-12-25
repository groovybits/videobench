#!/usr/bin/env python3
"""Print the six Test Signals preview tiles as a single base64 WebP.

From the repo root, run python3 tools/signal-thumbnails.py > signals.b64
with FFmpeg and cwebp installed. The stdout line is the payload for bench.js.
The quick test card is drawn separately by demo.js. No network access needed.
"""
import base64
from pathlib import Path
import subprocess

# Row-major order. Source timestamps are relative to the start of each tape.
# The transport streams intentionally select two different service numbers.
TILES = (
    ('compressed', '8.00', '0:v:0'),
    ('gap', '4.18', '0:v:0'),
    ('sync', '6.15', '0:v:0'),
    ('scale', '1.50', '0:v:0'),
    ('spts', '0.875', '0:p:101:v:0'),
    ('mpts', '4.90', '0:p:202:v:0'),
)
WIDTH, HEIGHT = 224, 126
FFMPEG = ['ffmpeg', '-nostdin', '-v', 'error', '-cpuflags', '0', '-threads', '1',
          '-filter_threads', '1', '-fflags', '+bitexact']


def frame(name, timestamp, stream, directory):
    module = (Path('lab/videobench') / f'demo-{name}.js').read_bytes().strip()
    prefix = b'export default '
    quote = module[len(prefix):len(prefix)+1]
    if not (quote in (b"'", b'"') and module.startswith(prefix) and module.endswith(quote + b';')):
        raise ValueError(f'Unexpected module format in demo-{name}.js')
    # A local, seekable file also handles MP4s with the index after the payload.
    path = directory / (name + ('.ts' if name.endswith('pts') else '.mp4'))
    path.write_bytes(base64.b64decode(module[len(prefix)+1:-2], validate=True))
    pixels = subprocess.check_output(FFMPEG + [
        '-i', str(path), '-ss', timestamp, '-map', stream, '-frames:v', '1',
        '-vf', f'scale={WIDTH}:{HEIGHT}:flags=lanczos+accurate_rnd+bitexact',
        '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])
    if len(pixels) != WIDTH * HEIGHT * 3:
        raise ValueError(f'No complete frame for {name} at {timestamp}')
    return pixels


def main():
    import tempfile
    with tempfile.TemporaryDirectory(prefix='signal-frames-') as tmp:
        raw = b''.join(frame(*tile, Path(tmp)) for tile in TILES)
    png = subprocess.check_output(FFMPEG + [
        '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', f'{WIDTH}x{HEIGHT}',
        '-i', 'pipe:0', '-vf', 'tile=3x2', '-frames:v', '1', '-c:v', 'png',
        '-f', 'image2pipe', 'pipe:1'], input=raw)
    webp = subprocess.check_output([
        'cwebp', '-quiet', '-noasm', '-m', '6', '-sharp_yuv', '-q', '85',
        '-metadata', 'none', '-o', '-', '--', '-'], input=png)
    if webp[:4] != b'RIFF' or webp[8:12] != b'WEBP' or len(webp) > 45_000:
        raise ValueError(f'Unexpected WebP output ({len(webp)} bytes)')
    print(base64.b64encode(webp).decode('ascii'))


if __name__ == '__main__':
    main()
