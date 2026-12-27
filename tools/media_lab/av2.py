# SPDX-License-Identifier: LGPL-2.1-or-later
"""Local AVM adapter. The selected FFmpeg does not need an AV2 codec."""
from hashlib import sha256
import json
import re
import struct
import subprocess
import time


def generate_markers(root):
    # Save the expected left edges before encoding.
    expected = [8, 32, 16, 48, 24, 40]
    (root/'expected.json').write_text(json.dumps(expected)+'\n', encoding='ascii')
    with (root/'source.y4m').open('xb') as out:
        out.write(b'YUV4MPEG2 W64 H64 F24:1 Ip C420jpeg\n')
        for x in expected:
            y = bytearray([16]) * 4096
            for row in range(28, 36):
                y[row*64+x:row*64+x+8] = bytes([235])*8
            out.write(b'FRAME\n' + y + bytes([128])*2048)
    return expected


def read_pictures(data):
    """Only the fixed 8-bit 4:2:0 Y4M layout produced by this AVM experiment."""
    header, _, payload = data.partition(b'\n')
    if header != b'YUV4MPEG2 W64 H64 F24:1 Ip C420jpeg':
        raise ValueError('Unexpected marker Y4M header')
    size = len(b'FRAME\n') + 64*64*3//2
    pictures = [payload[i:i+size] for i in range(0, len(payload), size)]
    if len(pictures) != 6 or any(len(p) != size or not p.startswith(b'FRAME\n') for p in pictures):
        raise ValueError('Expected six complete Y4M pictures')
    return header+b'\n', pictures


def marker_x(luma):
    """Read a single 64×64 luma plane without access to the picture index or reference."""
    if len(luma) != 4096:
        raise ValueError('Incomplete luma plane')
    rows = [luma[y*64:(y+1)*64] for y in range(28, 36)]
    means = [sum(sum(row[x:x+8]) for row in rows)/64 for x in range(0, 64, 8)]
    if max(means) >= 192 and sum(m > 64 for m in means) == 1:
        return 8*means.index(max(means))
    return None


def measure(data):
    _, pictures = read_pictures(data)
    start = len(b'FRAME\n')
    return [marker_x(p[start:start+4096]) for p in pictures]


def check_order(root, expected, report):
    original = (root/'decoded.y4m').read_bytes()
    header, pictures = read_pictures(original)
    pictures[2], pictures[3] = pictures[3], pictures[2]
    control = root/'swapped.y4m'
    control.write_bytes(header+b''.join(pictures))
    order = report['order'] = dict(expected_x=expected, positions='one-based')
    for name, data in [('clean', original), ('swapped', control.read_bytes())]:
        observed = measure(data)
        order[name] = dict(y4m_sha256=sha256(data).hexdigest(), observed_x=observed,
                           ambiguous=[i for i, x in enumerate(observed, 1) if x is None],
                           mismatches=[i for i, (x, y) in enumerate(zip(observed, expected, strict=True), 1)
                                       if x != y])
    order['clean_preserved'] = (root/'decoded.y4m').read_bytes() == original
    swapped = expected.copy()
    swapped[2], swapped[3] = swapped[3], swapped[2]
    if (not order['clean_preserved'] or order['clean']['mismatches']
            or order['swapped']['observed_x'] != swapped or order['swapped']['mismatches'] != [3, 4]):
        raise ValueError('Unexpected marker readings')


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

    if args.check_order:
        report['stage'] = 'generate'
        report['input']['generator'] = 'moving-marker'
        expected = generate_markers(root)
    else:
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
    if args.check_order:
        report['stage'] = 'order'
        check_order(root, expected, report)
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
