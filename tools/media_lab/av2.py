# SPDX-License-Identifier: LGPL-2.1-or-later
"""Local AVM adapter. The selected FFmpeg does not need an AV2 codec."""
from hashlib import sha256
import re
import struct
import subprocess
import time


def exercise(args, report):
    root = args.out.resolve()
    tools = args.avm.resolve(strict=True)
    report.update(stage='reference', codec='av2', experimental=True, container='ivf',
                  input=dict(generator='testsrc2', size='64x64', fps=24, frames=6,
                             pixel_format='yuv420p', audio=False))
    for name, role in [('avmenc','Encoder'), ('avmdec','Decoder')]:
        path = tools / name
        if not path.is_file():
            report.update(status='unavailable', detail=f'Missing {name}')
            return
        text = subprocess.run([path, '--help'], cwd=root, capture_output=True,
                              timeout=8, stdin=subprocess.DEVNULL)
        version = re.search(rb'AV2 '+role.encode()+rb' v([0-9][A-Za-z0-9.-]*)', text.stdout+text.stderr)
        if not version:
            report.update(status='unavailable', detail=f'{name} did not identify an AV2 implementation')
            return
        report[name] = dict(version=version[1].decode('ascii'), executable_sha256=sha256(path.read_bytes()).hexdigest())
    timings = report['elapsed_ms'] = {}

    def step(stage, *flags):
        report['stage'] = stage
        start = time.monotonic()
        try:
            result = subprocess.run(flags, cwd=root, check=True, timeout=120, capture_output=True,
                                    stdin=subprocess.DEVNULL)
        finally:
            timings[stage] = round((time.monotonic()-start)*1000, 2)
        return result.stdout

    writer = [args.ffmpeg, '-nostdin', '-v', 'error', '-xerror', '-n']
    step('generate', *writer, '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=24', '-frames:v', '6',
         '-pix_fmt', 'yuv420p', '-f', 'yuv4mpegpipe', 'source.y4m')
    report['input']['sha256'] = sha256((root/'source.y4m').read_bytes()).hexdigest()
    report['settings'] = dict(qp=args.qp, cpu_used=8, passes=1, threads=1)
    step('encode', tools/'avmenc', '--codec=av2', '--ivf', '--passes=1', '--threads=1', '--cpu-used=8',
         '--end-usage=q', f'--qp={args.qp}', '--limit=6', '-o', 'encoded.ivf', 'source.y4m')
    encoded = (root/'encoded.ivf').read_bytes()
    header = struct.pack('<4sHH4sHHIII', b'DKIF', 0, 32, b'AV02', 64, 64, 24, 1, 6)
    if len(encoded) <= 32 or not encoded.startswith(header):
        raise ValueError('Invalid AV2 IVF header')
    report['encoded'] = dict(file='encoded.ivf', fourcc='AV02', size=len(encoded),
                             sha256=sha256(encoded).hexdigest())
    step('decode', tools/'avmdec', '--codec=av2', '--threads=1', '--summary',
         '-o', 'decoded.y4m', 'encoded.ivf')
    reader = [args.reader, '-nostdin', '-v', 'error', '-xerror', '-n', '-protocol_whitelist', 'file']
    raw = step('check', *reader, '-i', 'decoded.y4m', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', 'pipe:1')
    if len(raw) != 6*64*64*3//2:
        raise ValueError('Incomplete AV2 decode')
    report['decoded'] = dict(file='decoded.y4m', frames=6, sha256=sha256(raw).hexdigest())
    if args.preview:
        step('preview', *reader, '-i', 'decoded.y4m', '-vf', 'scale=384:384:flags=neighbor',
             '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', 'preview.mp4')
        returned = step('preview-decode', *reader, '-i', 'preview.mp4', '-f', 'rawvideo',
                        '-pix_fmt', 'yuv420p', 'pipe:1')
        if len(returned) != 6*384*384*3//2:
            raise ValueError('Incomplete preview')
        report['preview'] = dict(file='preview.mp4', size='384x384', codec='H.264', frames=6,
                                 direct_playback_tested=False)
    report['status'] = 'passed'
