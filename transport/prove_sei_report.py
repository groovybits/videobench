#!/usr/bin/env python3
"""Exercise the optional SEI arrays on short generated Annex B recordings."""
import argparse
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
READER = ROOT / 'target/debug/examples/sei'
COMPARE = ROOT / 'examples/compare.py'
GENERATE = runpy.run_path(str(ROOT / 'prove_sei.py'))
CODE = runpy.run_path(str(COMPARE))
SEI = runpy.run_path(str(COMPARE.with_name('sei_report.py')))


def report(a, b, target):
    raw = subprocess.check_output([sys.executable, '-IB', COMPARE, '--json', a, b], timeout=60)
    assert len(raw) <= 2 * 1024**2
    data = json.loads(raw)
    assert data['pairs'] == [[i, i] for i in range(25)]
    for deck, path in zip(data['decks'], [a, b]):
        # Verify against held-out decoder positions, never used by the join.
        positions = GENERATE['frames'](path)
        assert len(positions) == len(deck['frames']) == 25
        original = path.read_bytes()
        for i, packet, offset, pes, pts, nal, _, _, _ in deck['sei']:
            assert i is not None and positions[i]['pts'] % (1 << 33) == pts
            assert int(positions[i]['pkt_pos']) == pes * 188
            assert deck['frames'][i][1] == pes <= packet == offset // 188
            assert original[offset] == {'Avc': 6, 'HevcPrefix': 78, 'HevcSuffix': 80}[nal]
    target.write_bytes(raw)
    return data['decks']


def parser_checks():
    # Reordering, unavailable picture anchors and missing PES clocks do not drop rows.
    parse = SEI['_parse']
    line = b'sei\t5\t947\t7\t256\t0\t4\t100\tAvc\t5\t16\tUnregistered\n'
    deck = dict(program=7, pid=256, bytes=1880,
                frames=[[200, 2, 376, 200, None, 'Packet'], [100, 4, 752, 100, None, 'Packet']])

    def read(content=line, budget=2048, mapping=None):
        return parse(io.BytesIO(content), deck, 'h264', {4: 100} if mapping is None else mapping, budget)

    rows = read()
    assert rows == [[1, 5, 947, 4, 100, 'Avc', 5, 16, 'Unregistered']]
    size = len(json.dumps(rows, separators=(',', ':')))
    assert read(budget=size) == rows
    assert read(line.replace(b'100', b'-'), mapping={4: None})[0][0] is None
    deck['frames'].append([100 + (1 << 33), None, None, None, None, 'Ambiguous'])
    assert read()[0][0] is None
    deck['frames'] = []
    assert read()[0][0] is None
    for bad in (dict(budget=size-1), dict(content=line[:-1]), dict(content=line*257, budget=25000),
                dict(content=line.replace(b'947', b'9460')), dict(content=line.replace(b'Avc', b'HevcSuffix')),
                dict(content=line.replace(b'\t256\t', b'\t257\t')), dict(mapping={4: 101})):
        try:
            read(**bad)
        except ValueError:
            continue
        raise AssertionError('unexpected SEI row accepted')


def prove(folder):
    parser_checks()
    for hevc in (False, True):
        GENERATE['prove'](folder, READER, hevc)
        filename, name = ('libx265', 'hevc') if hevc else ('libx264', 'avc')
        a, b = (folder / f'{filename}-{variant}.ts' for variant in ('injected', 'changed'))
        decks = report(a, b, folder / f'{name}.json')
        captions = []
        for deck, expected in zip(decks, ('Cea608', 'Cea708')):
            found = [row for row in deck['sei'] if row[8] == expected]
            assert len(found) == 1 and found[0][1] == found[0][3]+2
            captions.append(found[0][0])
            assert [r[6:] for r in deck['sei'] if r[2] == found[0][2]] == [
                [4, 14, expected], [511, 300, 'Other']]
        assert captions[0] == captions[1]
        print(f'PASS {name} 25 pairs, split NAL at displayed picture {captions[0]}, '
              f'{sum(len(deck["sei"]) for deck in decks)} independent SEI offsets')
    source, converted = folder / 'libx265.ts', folder / 'transcoded.ts'
    # Encode to a different codec and PID, then remove AVC SEI including encoder tags.
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-i', source, '-map', '0:v:0',
                    '-c:v', 'libx264', '-crf', '12', '-threads', '1', '-g', '12', '-bf', '2',
                    '-bsf:v', 'filter_units=remove_types=6', '-mpegts_service_id', '9',
                    '-mpegts_start_pid', '600', '-f', 'mpegts', converted], check=True, timeout=30)
    a, b = report(source, converted, folder / 'transcode.json')
    assert a['pid'] == 256 and b['pid'] == 600 and not b['sei']
    assert {'MasteringDisplay', 'ContentLight', 'Unregistered'} <= {r[-1] for r in a['sei']}
    # A contradictory PMT selection must not be relabelled to suit the decoder.
    try:
        CODE['locate'](source, *CODE['probe'](source), codec='h264')
    except ValueError as error:
        assert 'PMT' in str(error)
    else:
        raise AssertionError('expected codec mismatch')
    print(f'PASS HEVC to AVC 25 pairs, {len(a["sei"])} source SEI messages, zero after stripping')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable Python assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--save', type=Path, help='retain recordings and JSON in a new directory')
    args = parser.parse_args()
    if args.save:
        args.save.mkdir(parents=True)
        prove(args.save.resolve())
    else:
        with tempfile.TemporaryDirectory() as folder:
            prove(Path(folder).resolve())
