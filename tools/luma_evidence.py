# SPDX-License-Identifier: LGPL-2.1-or-later
"""Count original Y codes on the validated local input, before picture preparation."""
from collections import Counter
import math
import subprocess
import sys
import threading
import time


def measure(path, inputs, width, height, depth, nominal, count, timeout):
    """Return sample counts and observed extrema. Nominal endpoints are inclusive."""
    if depth not in (8, 10) or nominal not in ('limited', 'full'):
        raise ValueError('Choose limited or full range for 8-bit or 10-bit luma.')
    if not all(type(n) is int and n > 0 for n in (width, height, count)):
        raise ValueError('Expected positive source dimensions and picture count.')
    if not math.isfinite(timeout) or not 0 < timeout <= threading.TIMEOUT_MAX:
        raise ValueError('Expected a positive, finite luma measurement timeout.')

    # A leading + rejects implicit pixel-format conversions. The 10-bit words
    # are in native byte order for the zero-copy unsigned-short view below.
    fmt = 'gray' if depth == 8 else ('gray10le' if sys.byteorder == 'little' else 'gray10be')
    args = ['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-filter_threads', '1',
            '-noauto_conversion_filters', '-noautorotate', *inputs, '-i', str(path),
            '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', 'extractplanes=y',
            '-fps_mode', 'passthrough', '-frames:v', str(count + 1), '-threads:v', '1',
            '-c:v', 'rawvideo', '-pix_fmt', '+' + fmt, '-f', 'rawvideo', 'pipe:1']
    expected = width * height * count * (1 if depth == 8 else 2)
    size = 0
    codes = Counter()
    deadline = time.monotonic() + timeout
    try:
        with subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL) as decoder:
            # Bound a blocked pipe read as well as the wait after EOF.
            timer = threading.Timer(max(0, deadline - time.monotonic()), decoder.kill)
            timer.start()
            try:
                while block := decoder.stdout.read(256 * 1024):
                    size += len(block)
                    if size > expected or (depth == 10 and len(block) % 2):
                        raise ValueError('Unexpected amount of decoded luma data.')
                    codes.update(block if depth == 8 else memoryview(block).cast('H'))
                status = decoder.wait()
            finally:
                timer.cancel()
                if decoder.poll() is None:
                    decoder.kill()
                timer.join()
    except OSError:
        raise ValueError('Could not run FFmpeg for source luma measurement.') from None
    if time.monotonic() >= deadline:
        raise ValueError('Source luma measurement timed out.')
    if status:
        raise ValueError('FFmpeg could not extract the original Y plane at the requested depth.')
    if size != expected:
        raise ValueError('Decoded luma sample count disagrees with the source probe.')
    if max(codes) >= 1 << depth:
        raise ValueError('Observed a luma code outside the source bit depth.')
    scale = 1 << (depth - 8)
    low, high = (16 * scale, 235 * scale) if nominal == 'limited' else (0, (1 << depth) - 1)
    return dict(samples=sum(codes.values()), minimum=min(codes), maximum=max(codes),
                below=sum(n for y, n in codes.items() if y < low),
                above=sum(n for y, n in codes.items() if y > high))
