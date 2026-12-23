#!/usr/bin/env python3
"""Generate local Annex B controls and check metadata against original TS positions."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent


def run(*args):
    return subprocess.check_output(args, timeout=30)


def frames(source):
    return json.loads(run('ffprobe', '-v', 'error', '-select_streams', 'v:0',
                          '-show_entries', 'frame=pts,pkt_pos,pict_type', '-of', 'json', source))['frames']


def inspect(binary, source):
    data = source.read_bytes()
    result = []
    for line in run(binary, source, '7').decode().splitlines():
        key, index, byte, program, pid, segment, pes, pts, nal, ty, size, kind = line.split('\t')
        assert (key, program, pid) == ('sei', '7', '256')
        assert int(index) == int(byte) // 188 >= int(pes) and int(segment) >= 0
        assert data[int(byte)] == {'Avc': 6, 'HevcPrefix': 78, 'HevcSuffix': 80}[nal]
        assert data[int(pes)*188+1] & 64
        result.append((int(pes)*188, int(pts), int(ty), int(size), kind, int(index), int(byte)))
    return result


def split(source, frame, hevc, change=False, damage=False):
    """Insert one SEI after the access unit delimiter of a reordered picture.
    Split the PES header, start code and extended-length payload across packets.
    """
    data = source.read_bytes()
    pos = int(frame['pkt_pos'])
    pkt = data[pos:pos+188]
    assert pkt[1] & 64 and (pkt[1] & 31, pkt[2]) == (1, 0)
    payload = pkt[5+pkt[4] if pkt[3] & 32 else 4:]
    assert payload[:6] == b'\x00\x00\x01\xe0\x00\x00'
    header = 9 + payload[8]
    aud = b'\x00\x00\x00\x01' + (b'\x46\x01' if hevc else b'\x09')
    assert payload[header:].startswith(aud)
    start = header + len(aud) + 1
    # Only header labels are reported. No captions or user messages are rendered.
    cc = b'\xb5\x00\x31GA94\x03\x41\xff' + bytes([0xff if change else 0xfc, 0x80, 0x80, 0xff])
    sei = (b'\x4e\x01' if hevc else b'\x06') + bytes([4, len(cc)]) + cc
    # Unknown payload 511, 300 unescaped bytes. Include an escaped start-code pattern.
    sei += b'\xff\xff\x01\xff\x2d\x00\x00\x03\x01' + b'x' * 297 + b'\x80'
    pieces = [payload[:5], payload[5:start] + b'\0\0', b'\x01' + sei[:110], sei[110:240],
              sei[240:], payload[start:]]
    out = bytearray(data[:pos])
    for i, block in enumerate(pieces):
        pad = 183 - len(block)
        assert pad >= 1
        # Optional loss marker invalidates the unfinished message before completion.
        flags = 128 if damage and i == 3 else 0
        out.extend(bytes([71, 65 if i == 0 else 1, 0, 0x30 | ((pkt[3]+i) & 15), pad, flags]))
        out.extend(b'\xff' * (pad-1) + block)
    for i in range(pos+188, len(data), 188):
        p = bytearray(data[i:i+188])
        if (p[1] & 31, p[2]) == (1, 0):
            p[3] = p[3] & 0xf0 | ((p[3] + len(pieces)-1) & 15)
        out.extend(p)
    return out, pos + 3*188 - len(pieces[2]) + 1


def prove(root, binary, hevc):
    codec = 'libx265' if hevc else 'libx264'
    source = root / (codec+'.ts')
    params = ['-x265-params', 'pools=none:frame-threads=1:log-level=error:b-adapt=0:repeat-headers=1:'
              'master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50):'
              'max-cll=1000,400'] if hevc else ['-x264-params', 'b-adapt=0:repeat-headers=1']
    mux = ['-mpegts_service_id', '7', '-mpegts_start_pid', '256', '-f', 'mpegts']
    run('ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
        'testsrc2=size=192x112:rate=25:duration=1', '-c:v', codec, '-threads', '1',
        '-g', '12', '-bf', '2', *params, *mux, source)
    pictures = frames(source)
    original = inspect(binary, source)
    assert len(pictures) == 25 and any(r[2] == 5 and r[4] == 'Unregistered' for r in original)
    if hevc:
        assert {(137, 24, 'MasteringDisplay'), (144, 4, 'ContentLight')} <= {r[2:5] for r in original}
    # This fixture muxes one picture per PES. Check actual displayed positions and times.
    positions = {(int(f['pkt_pos']), int(f['pts'])) for f in pictures}
    assert all(r[:2] in positions for r in original)
    target = next(f for i, f in enumerate(pictures) if f['pict_type']=='B'
                  and any(int(p['pkt_pos']) < int(f['pkt_pos']) for p in pictures[i+1:]))
    for variant in ['injected', 'changed', 'interrupted']:
        modified = root / (codec + '-' + variant + '.ts')
        contents, offset = split(source, target, hevc, variant=='changed', variant=='interrupted')
        modified.write_bytes(contents)
        added = [r for r in inspect(binary, modified) if r[6]==offset]
        if variant=='interrupted':
            assert not added
            continue
        assert [r[2:5] for r in added] == [(4, 14, 'Cea708' if variant=='changed' else 'Cea608'),
                                            (511, 300, 'Other')]
        key = (int(target['pkt_pos']), int(target['pts']))
        assert all(r[:2]==key and r[5] == key[0]//188+2 for r in added)
        assert key in {(int(f['pkt_pos']), int(f['pts'])) for f in frames(modified)}
    stripped = root / (codec+'-stripped.ts')
    run('ffmpeg', '-nostdin', '-v', 'error', '-n', '-i', source, '-map', '0:v:0',
        '-c', 'copy', '-bsf:v', 'filter_units=remove_types='+('39|40' if hevc else '6'), *mux, stripped)
    assert len(frames(stripped))==25 and not inspect(binary, stripped)
    print(f'PASS {codec} · {len(original)} source SEI records · reordered PES, split header, '
          'CEA change, escaped unknown payload, interruption and removal')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable Python assertions')
    parser = argparse.ArgumentParser()
    parser.add_argument('--binary', type=Path, default=ROOT/'target/debug/examples/sei')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='sei-') as directory:
        for hevc in (False, True):
            prove(Path(directory), args.binary.resolve(), hevc)
