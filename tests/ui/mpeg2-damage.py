#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generate synthetic two-service MPEG-2 damage fixtures: python3 tests/ui/mpeg2-damage.py.

Requires ffmpeg and ffprobe. Refuses to overwrite .scratch/damage. The six white
boxes at the top encode the frame number modulo 64, least significant bit first.
"""
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '.scratch' / 'damage'
SIZE = 188
PIDS = (0x100, 0x101)


def run(args, **kwargs):
    return subprocess.run(args, check=True, text=True, capture_output=True, **kwargs)


def packets(data):
    assert len(data) % SIZE == 0
    return [data[i:i + SIZE] for i in range(0, len(data), SIZE)]


def pid(p):
    return ((p[1] & 31) << 8) | p[2]


def payload(p):
    control = (p[3] >> 4) & 3
    if not control & 1:
        return b''
    start = 4 + (1 + p[4] if control & 2 else 0)
    assert start <= SIZE
    return p[start:]


def elementary(ps, target):
    """Extract PES elementary payload without decoder error concealment."""
    result = bytearray()
    for p in ps:
        if p[0] != 0x47 or pid(p) != target:
            continue
        data = payload(p)
        if p[1] & 0x40 and data:
            assert data[:3] == b'\x00\x00\x01' and len(data) >= 9
            data = data[9 + data[8]:]
        result.extend(data)
    return bytes(result)


def main():
    OUT.mkdir(parents=True, exist_ok=False)
    source = OUT / 'clean.ts'
    # A binary counter is visible even on FFmpeg builds without drawtext.
    boxes = ','.join("drawbox=x=%d:y=4:w=12:h=12:color=white:t=fill:enable='eq(mod(floor(n/%d),2),1)'" % (4 + bit * 16, 2 ** bit) for bit in range(6))
    run(['ffmpeg', '-nostdin', '-v', 'error', '-filter_threads', '1',
         '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=4',
         '-f', 'lavfi', '-i', 'smptebars=size=320x180:rate=25:duration=4',
         '-filter_complex', '[0:v]' + boxes + '[a];[1:v]' + boxes + '[b]',
         '-map', '[a]', '-map', '[b]', '-c:v', 'mpeg2video', '-threads:v', '1',
         '-bf', '2', '-g', '12', '-q:v', '5', '-streamid', '0:256', '-streamid', '1:257',
         '-program', 'program_num=1:st=0', '-program', 'program_num=2:st=1',
         '-f', 'mpegts', str(source)])
    original = source.read_bytes()
    ps = packets(original)
    assert all(p[0] == 0x47 for p in ps)
    es = {p: elementary(ps, p) for p in PIDS}
    programs = json.loads(run(['ffprobe', '-v', 'error', '-show_entries',
                               'program=program_id:program_stream=id,codec_name',
                               '-of', 'json', str(source)]).stdout)['programs']
    assert {p['program_id']: [(s['id'], s['codec_name']) for s in p['streams']]
            for p in programs} == {1: [('0x100', 'mpeg2video')], 2: [('0x101', 'mpeg2video')]}
    frames = json.loads(run(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                             '-show_entries', 'frame=pict_type', '-of', 'json', str(source)]).stdout)['frames']
    assert any(f.get('pict_type') == 'B' for f in frames)
    # Find a contiguous, payload-only run on service 1 away from PES headers.
    candidates = [i for i in range(len(ps) // 4, 3 * len(ps) // 4)
                  if all(pid(p) == PIDS[0] and p[0] == 0x47 and not p[1] & 0x40
                         and len(payload(p)) == 184 for p in ps[i:i + 3]) and len(ps[i:i + 3]) == 3]
    assert candidates, 'no suitable video packet burst'
    i = candidates[len(candidates) // 2]
    before = len(elementary(ps[:i], PIDS[0]))
    # The cut is inside a coded picture within a GOP, before another GOP.
    prefix, suffix = es[PIDS[0]][:before], es[PIDS[0]][before:]
    assert prefix.rfind(b'\x00\x00\x01\x00') > prefix.rfind(b'\x00\x00\x01\xb8') >= 0
    assert b'\x00\x00\x01\xb8' in suffix
    burst = b''.join(payload(p) for p in ps[i:i + 3])
    one = payload(ps[i])
    variants = {}
    variants['packet-drop'] = (ps[:i] + ps[i + 1:], es[PIDS[0]][:before] + es[PIDS[0]][before + len(one):], 'One video TS packet removed; continuity gap.')
    variants['duplicate-burst'] = (ps[:i + 3] + ps[i:i + 3] + ps[i + 3:], es[PIDS[0]][:before + len(burst)] + burst + es[PIDS[0]][before + len(burst):], 'Three exact video packets repeated, including their continuity counters.')
    cc = bytearray(ps[i]); cc[3] = (cc[3] & 0xf0) | ((cc[3] + 2) & 15)
    variants['continuity-only'] = (ps[:i] + [bytes(cc)] + ps[i + 1:], es[PIDS[0]], 'Only the video packet continuity counter changed; elementary bytes identical.')
    sync = bytearray(ps[i]); sync[0] = 0
    variants['bad-sync'] = (ps[:i] + [bytes(sync)] + ps[i + 1:], es[PIDS[0]][:before] + es[PIDS[0]][before + len(one):], 'One video packet has a bad sync byte; raw elementary extraction skips that packet.')
    tei = bytearray(ps[i]); tei[1] |= 0x80
    variants['tei'] = (ps[:i] + [bytes(tei)] + ps[i + 1:], es[PIDS[0]], 'Transport error indicator set on one video packet; elementary bytes identical.')
    variants['truncated-gop'] = (ps[:i], es[PIDS[0]][:before], 'File ends within the video stream; both services are truncated.')
    manifest = {'description': 'Synthetic MPEG-2 TS, 25 fps, B pictures. Top boxes are frame number modulo 64, low bit left. Service 1 uses moving test pattern; service 2 uses color bars.',
                'source_sha256': hashlib.sha256(original).hexdigest(), 'packet_size': SIZE,
                'services': {'1': 'video PID 0x100', '2': 'video PID 0x101'},
                'target_packet_zero_based': i, 'target_file_byte_offset': i * SIZE,
                'target_service_elementary_byte_offset': before, 'cases': {}}
    for name, (variant, expected, note) in {'clean': (ps, es[PIDS[0]], 'Undamaged control.'), **variants}.items():
        path = OUT / (name + '.ts')
        if name != 'clean':
            path.write_bytes(b''.join(variant))
        actual = elementary(variant, PIDS[0])
        assert actual == expected, name
        other = elementary(variant, PIDS[1])
        if name == 'truncated-gop':
            assert es[PIDS[1]].startswith(other)
        else:
            assert other == es[PIDS[1]], name
        # Actual decoder output, not a prediction: ffmpeg progress reports emitted pictures.
        diagnostics = {}
        for service in (1, 2):
            result = subprocess.run(['ffmpeg', '-nostdin', '-v', 'warning', '-threads', '1', '-i', str(path),
                                     '-map', '0:p:%d:v:0' % service, '-an', '-fps_mode', 'passthrough',
                                     '-progress', 'pipe:1', '-f', 'null', '-'], text=True, capture_output=True)
            counts = re.findall(r'^frame=\s*(\d+)', result.stdout, re.M)
            log = '%s-service-%d.log' % (name, service)
            (OUT / log).write_text(result.stderr)
            diagnostics[str(service)] = {'decoded_pictures': int(counts[-1]) if counts else 0,
                                         'exit_code': result.returncode, 'ffmpeg_log': log}
        changes = {
            'clean': (0, 0, None), 'packet-drop': (len(one), 0, before),
            'duplicate-burst': (0, len(burst), before + len(burst)),
            'continuity-only': (0, 0, None), 'bad-sync': (len(one), 0, before),
            'tei': (0, 0, None), 'truncated-gop': (len(es[PIDS[0]]) - before, 0, before),
        }
        removed, inserted, offset = changes[name]
        manifest['cases'][name] = {'file': path.name, 'damage': note,
            'service_1_elementary_edit': {'offset_in_clean': offset, 'removed_bytes': removed, 'inserted_bytes': inserted},
            'service_1_elementary_bytes': len(actual), 'service_1_byte_delta': len(actual) - len(es[PIDS[0]]),
            'service_2_elementary_bytes': len(other), 'service_2_byte_delta': len(other) - len(es[PIDS[1]]),
            'diagnostic_decode': diagnostics}
    assert source.read_bytes() == original
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print('Generated and verified', OUT / 'manifest.json')


if __name__ == '__main__':
    main()
