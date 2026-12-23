#!/usr/bin/env python3
"""Compare generated ATSC captions with known CEA-708 commands and visible screens."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
CC = runpy.run_path(str(ROOT / 'prove_captions.py'))
STEPS = CC['STEPS']


def define(window, y, x, text, visible=True):
    # Locked 2-row, 12-column window. Relative coordinates, top-left anchor,
    # priority zero, window style 1 and pen style 1. G0 text at the origin.
    return bytes((0x98 + window, 0x18 | (0x20 if visible else 0), 0x80 | y, x, 1, 11, 9)) + text


def packet(sequence, *blocks):
    payload = bytearray()
    for service, commands in blocks:
        assert 1 <= service <= 63 and 1 <= len(commands) <= 31
        payload.append(min(7, service) << 5 | len(commands))
        if service >= 7:
            payload.append(service)
        payload.extend(commands)
    if len(payload) % 2 == 0:
        payload.append(0)  # Null service padding.
    words = (len(payload) + 1) // 2
    assert 0 <= sequence < 4 and 1 <= words <= 64
    payload.insert(0, sequence << 6 | (words & 63))
    return b''.join(bytes((0xfe if i else 0xff,)) + payload[i:i+2] for i in range(0, len(payload), 2))


def triplets(candidate, damaged=False):
    fields = CC['triplets'](candidate)
    start = 4 if candidate else 2
    first = packet(0, (1, define(0, 10, 8, b'LABS')))
    # On A the PES containing the end precedes the start in decode order.
    digital = {start: first[:9], start+1: first[9:]}
    title = define(1, 35, 22 if candidate else 8, b'WEST' if candidate else b'EAST')
    if damaged:
        # Drop sequence 1. Service 1 must lose its stale screen, while a new
        # service 9 definition in sequence 2 remains independently decodable.
        digital[6] = packet(2, (9, title))
        digital[12] = packet(3, (1, define(0, 10, 8, b'SAFE')))
    else:
        digital[6] = packet(1, (9, title))
        # Service 2 is prepared off screen and shown only on A.
        for picture, sequence, primary, extra in [
            (8, 2, b'\x8a\x01', define(2, 60, 8, b'SOLO', False)),
            (10, 3, b'\x89\x01', b'\x89\x04'),
            (12, 0, b'\x88\x01', b'\x8a\x04'),
        ]:
            blocks = [(1, primary)]
            if not candidate:
                blocks.append((2, extra))
            digital[picture] = packet(sequence, *blocks)
        digital[14] = packet(1, (9, b'\x88\x02'))
        digital[25] = packet(2, (1, b'\x8a\x01'))  # 708 only, already blank.
    for picture, data in digital.items():
        fields[picture] = fields.get(picture, b'') + data
        assert len(fields[picture]) <= 30
    return dict(sorted(fields.items()))


def expected(candidate, damaged=False):
    """Independent window, packet and change oracle in presentation order."""
    def window(number, y, x, text):
        return [[number, 0, 1, y, x, 0, 2, 12, [[0, 0, 63, text]]]]

    labs = window(0, 10, 8, 'LABS')
    title = window(1, 35, 22, 'WEST') if candidate else window(1, 35, 8, 'EAST')
    start = 4 if candidate else 2
    packets = [[start, start+1, 0, [[1, 11]]]]
    changes = [[start+1, 1, labs]]
    errors = []
    if damaged:
        packets.extend([[6, 6, 2, [[9, 11]]], [12, 12, 3, [[1, 11]]]])
        errors.append([6, 'sequence', 0])
        changes.extend([[6, 1, None], [6, 9, title], [12, 1, window(0, 10, 8, 'SAFE')]])
    else:
        packets.extend([
            [6, 6, 1, [[9, 11]]],
            [8, 8, 2, [[1, 2]] if candidate else [[1, 2], [2, 11]]],
            [10, 10, 3, [[1, 2]] if candidate else [[1, 2], [2, 2]]],
            [12, 12, 0, [[1, 2]] if candidate else [[1, 2], [2, 2]]],
            [14, 14, 1, [[9, 2]]], [25, 25, 2, [[1, 2]]],
        ])
        changes.extend([[6, 9, title], [8, 1, []], [10, 1, labs], [12, 1, []], [14, 9, []]])
        if not candidate:
            changes.extend([[10, 2, window(2, 60, 8, 'SOLO')], [12, 2, []]])
    return {'format': 'cea708/1', 'packets': packets, 'errors': errors,
            'changes': sorted(changes), 'unresolved': 0}


def verify_carriage(path, times, payloads):
    # Read the caption side data back independently from the decoded pictures.
    # The input basename is fixed here so user paths never enter filter syntax.
    raw = subprocess.check_output([
        'ffprobe', '-v', 'error', '-f', 'lavfi', '-i', f'movie={path.name}[out0+subcc]',
        '-select_streams', 's:0', '-show_packets', '-show_entries', 'packet=pts,data_hash',
        '-show_data_hash', 'SHA256', '-of', 'json'], cwd=path.parent, timeout=30)
    packets = [(int(p['pts']), p['data_hash']) for p in json.loads(raw)['packets']]
    assert packets == [(times[i], 'SHA256:' + hashlib.sha256(data).hexdigest())
                       for i, data in payloads.items()]


def generate(folder, name):
    hevc = name == 'hevc'
    params = (['libx265', '-x265-params', 'pools=none:frame-threads=1:log-level=error:b-adapt=0:repeat-headers=1']
              if hevc else ['libx264', '-x264-params', 'b-adapt=0:repeat-headers=1'])
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        master = Path(tmp) / 'master.ts'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
                        'testsrc2=size=192x112:rate=30:duration=1', '-vf', 'scale=in_color_matrix=bt601:out_color_matrix=bt709',
                        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
                        '-color_range', 'tv', '-c:v', *params, '-threads', '1', '-g', '30', '-bf', '2',
                        '-mpegts_service_id', '7', '-mpegts_start_pid', '256', '-f', 'mpegts', master],
                       check=True, timeout=30)
        pictures = CC['FRAMES'](master)
        assert int(pictures[2]['pkt_pos']) > int(pictures[3]['pkt_pos'])
        for side in ('a', 'b') if hevc else ('a', 'b', 'damaged'):
            payloads = triplets(side == 'b', side == 'damaged')
            out = folder / f'{name}-{side}.ts'
            times = CC['inject'](master, out, hevc, payloads)
            verify_carriage(out, times, payloads)
    return times


def missing_anchor(source, deck):
    # Omit the four continuation words on picture 3 from the display map.
    # Their time is unknown. Repeated 608 positioning still resolves through
    # picture 2 while the digital decoder must withhold this entire track.
    timing = ''.join(f'{i} {row[1]} {row[3]}\n' for i, row in enumerate(deck['frames']) if i != 3)
    rows = subprocess.check_output([ROOT / 'target/debug/examples/sei', source,
                                    str(deck['program']), str(deck['pid']), '--captions'],
                                   input=timing, text=True, timeout=15).splitlines()
    assert [r for r in rows if r.startswith('dtv_')] == ['dtv_status\t4']
    assert 'screen\t6\t1\t0\t0\t0\tLABS' in rows
    assert rows[-1] == 'caption_status\t0\t2'
    print('PASS', source.name, 'four unresolved digital words, track withheld, CC1 retained')


def check(folder, name, times, damaged=False):
    stem = 'damaged' if damaged else name
    files = [folder / f'{name}-a.ts', folder / f'{name}-{"damaged" if damaged else "b"}.ts']
    command = [sys.executable, '-IB', CC['COMPARE'], '--json']
    raw = subprocess.check_output([*command, *files], timeout=60)
    assert all(s not in raw for s in (b'LABS', b'EAST', b'WEST', b'SOLO', b'SAFE', b'GA94'))
    plain = json.loads(raw)
    detailed = subprocess.check_output([*command, '--captions', *files], timeout=60)
    assert b'GA94' not in detailed
    report = json.loads(detailed)
    assert report['pairs'] == [[i, i] for i in range(STEPS)]
    assert len(report['decks']) == 2
    for index, deck in enumerate(report['decks']):
        candidate, loss = index == 1 and not damaged, index == 1 and damaged
        assert [row[0] for row in deck['frames']] == times
        assert deck['captions'] == CC['expected'](candidate)
        truth = expected(candidate, loss)
        assert deck['digital'] == truth, (stem, index, deck['digital'], truth)
        markers = {r[0]: r[8] for r in deck['sei'] if r[8] != 'Unregistered'}
        assert markers[6] == 'CeaMixed'
        if not loss:
            assert markers[25] == 'Cea708'
        assert markers[0] == 'Cea608'
    assert {**report, 'decks': [{k: v for k, v in d.items() if k not in ('captions', 'digital')}
                                for d in report['decks']]} == plain
    if not damaged:
        missing_anchor(files[0], report['decks'][0])
    (folder / f'{stem}.json').write_bytes(detailed)
    print('PASS', stem, '30 pairs, exact CEA-608 controls, CEA-708 packet and window history, opt-in only')


def reader_limits():
    parse = runpy.run_path(str(ROOT / "examples/sei_report.py"))["_parse"]
    prefix = b"dtv_packet\t0\t0\t0\t9\t11\ndtv_change\t0\t9\t1\n"
    screen = "dtv_window\t0\t0\t1\t90\t9\t0\t1\t3\t0\t0\t255\tÉ♪\n".encode()
    status = b"dtv_status\t0\ncaption_status\t0\t0\n"
    stream = prefix + screen + status

    def read(data, budget):
        deck = {"frames": [[12, 2, 376, 12, None, "Packet"]]}
        assert parse(io.BytesIO(data), deck, "h264", {}, budget, captions=True) == []
        return deck

    deck = read(stream, 4096)
    assert deck["digital"]["changes"][0][2][0][8][0][-1] == "É♪"
    size = 2 + sum(len(json.dumps(deck[k], separators=(",", ":"))) + len(k) + 4
                   for k in ("captions", "digital"))
    assert read(stream, size) == deck
    cases = [
        (stream, size - 1), (prefix + status, 4096),
        (stream.replace(b"dtv_window\t0", b"dtv_window\t8"), 4096),
        (stream.replace(b"\t255\t", b"\t256\t"), 4096),
        (stream.replace(b"dtv_status\t0", b"dtv_status\t2"), 4096),
        (stream.replace(b"dtv_status\t0\n", b""), 4096),
        (stream + status, 4096), (stream.replace(b"\t9\t11", b"\t9\t32"), 4096)
    ]
    for data, limit in cases:
        try:
            read(data, limit)
        except ValueError:
            continue
        raise AssertionError("invalid native report accepted")
    print("PASS digital Unicode, exact combined JSON budget and eight invalid native reports")


def prove(folder):
    reader_limits()
    for name in ('avc', 'hevc'):
        times = generate(folder, name)
        check(folder, name, times)
        if name == 'avc':
            check(folder, name, times, True)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable Python assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--save', type=Path, help='retain generated recordings and reports in a new directory')
    args = parser.parse_args()
    if args.save:
        args.save.mkdir(parents=True)
        prove(args.save.resolve())
    else:
        with tempfile.TemporaryDirectory() as temp:
            prove(Path(temp).resolve())
