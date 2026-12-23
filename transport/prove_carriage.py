#!/usr/bin/env python3
"""Generate PMT carriage signals, without any ancillary or teletext payloads."""
import argparse
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
CUES = runpy.run_path(str(ROOT / 'prove_cues.py'))
BIN = CUES['BIN']
READER = runpy.run_path(str(ROOT / 'examples/transport_counters.py'))


def descriptor(tag, payload):
    return bytes((tag, len(payload))) + payload


def entries(stage):
    # Keep the same PID list in every table. No packets for the declared
    # auxiliary streams exist. The PMT alone cannot establish their content.
    if stage == 0:
        info = [
            descriptor(0x56, b'ENG\x10\x88fra\x29\x23'),
            descriptor(0x46, b'spa\x12\x99'),
            descriptor(0x05, b'VANC'),
            descriptor(0xc4, b'SMPTE2038'),
            descriptor(0xc4, b''),
            descriptor(0x56, b'eng\x10'),          # Four bytes, missing page.
            descriptor(0x46, b'eng\x10\x11X'),    # Trailing partial entry.
            descriptor(0x05, b'VANC'),              # Audio PID, wrong type.
            descriptor(0xc4, b'OTHER'),
        ]
    elif stage == 1:
        info = [descriptor(0x56, b'eng\x10\x89'), b'', descriptor(0x05, b'VANC')] + [b'']*6
    else:
        info = [b'']*9
    streams = bytearray()
    for pid, descriptors in enumerate(info, start=500):
        streams.append(0x03 if pid == 507 else 0x06)
        streams.extend((0xe000 | pid).to_bytes(2, 'big'))
        streams.extend((0xf000 | len(descriptors)).to_bytes(2, 'big'))
        streams.extend(descriptors)
    return streams


def generate(directory):
    path = directory / 'master.ts'
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
                    'testsrc2=size=160x90:rate=25:duration=1', '-c:v', 'mpeg2video', '-threads', '1',
                    '-g', '12', '-bf', '2', '-mpegts_service_id', '7', '-mpegts_start_pid', '256',
                    '-mpegts_pmt_start_pid', '4096', '-f', 'mpegts', path], check=True, timeout=15)
    source = path.read_bytes()
    positions = [n for n in range(len(source)//188)
                 if int.from_bytes(source[n*188+1:n*188+3], 'big') & 8191 == 4096]
    assert len(positions) >= 6

    def write(name, stages):
        output = bytearray(source)
        for index, stage in zip(positions, stages):
            start = 188*index
            pkt = source[start:start+188]
            assert pkt[3] & 0x30 == 0x10 and pkt[4:6] == b'\0\2'
            length = 3 + (int.from_bytes(pkt[6:8], 'big') & 4095)
            pmt = bytearray(pkt[5:5+length-4])
            assert pmt[10:12] == b'\xf0\0'
            pmt[5] = 0xc1 | stage << 1
            pmt.extend(entries(stage))
            packet = pkt[:5] + CUES['section'](pmt)
            assert len(packet) <= 188
            output[start:start+188] = packet.ljust(188, b'\xff')
        (directory / name).write_bytes(output)

    write('reference.ts', [0]*len(positions))
    write('candidate.ts', [1]*len(positions))
    write('changed.ts', [0]*2 + [1]*2 + [2]*(len(positions)-4))
    return positions


def expected(index, stage):
    other = [None]*4
    if stage == 0:
        return [
            [index, 500, 'DVB', 'eng', 2, 8, 88],
            [index, 500, 'DVB', 'fra', 5, 1, 23],
            [index, 501, 'VBI', 'spa', 2, 2, 99],
            [index, 502, 'VANC', *other],
            [index, 503, 'SMPTE2038', *other],
            [index, 504, 'AncHint', *other],
            [index, 505, 'InvalidDVB', *other],
            [index, 506, 'InvalidVBI', *other],
        ]
    return [[index, 500, 'DVB', 'eng', 2, 8, 89], [index, 502, 'VANC', *other]]


def check(directory):
    positions = generate(directory)
    a, b = directory / 'reference.ts', directory / 'candidate.ts'
    # A second demuxer sees both languages in one descriptor. These are
    # stream announcements even though no teletext packets were injected.
    probe = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
                                     'stream=id,codec_name:stream_tags=language', '-of', 'json', a], timeout=15)
    page, = [s for s in json.loads(probe)['streams'] if int(s['id'], 0) == 500]
    assert page['codec_name'] == 'dvb_teletext' and page['tags']['language'].lower() == 'eng,fra'
    raw = subprocess.check_output([sys.executable, '-IB', ROOT / 'examples/compare.py',
                                   '--json', a, b], timeout=60)
    report = json.loads(raw)
    assert report['pairs'] == [[i, i] for i in range(25)]
    assert len(report['decks']) == 2
    for stage, deck in enumerate(report['decks']):
        counters = deck['transport']
        assert counters['carriage'] == expected(positions[0], stage), counters
        assert not any(500 <= p[0] <= 508 for p in counters['pids'])
    assert b'OTHER' not in raw
    (directory / 'carriage.json').write_bytes(raw)
    print('PASS 25 pairs, two teletext entries on one PID, VBI, ancillary signals and malformed lengths')

    assert 'carriage' not in READER['transport_counters'](directory / 'master.ts', 7)
    # A changed program snapshot creates a segment boundary. Check the
    # native table observations separately from the single-segment pair map.
    path = directory / 'changed.ts'
    counters = READER['transport_counters'](path, 7)
    assert [[row[0], row[-1]] for row in counters['tables']] == [
        [positions[0], 0], [positions[2], 1], [positions[4], 2]], counters['tables']
    assert counters['carriage'] == expected(positions[0], 0) + expected(positions[2], 1)
    data = subprocess.check_output([BIN, path], timeout=10)
    size = READER['_size'](counters)
    total = path.stat().st_size // 188
    assert READER['_parse'](io.BytesIO(data), 7, False, size, total) == counters
    try:
        READER['_parse'](io.BytesIO(data), 7, False, size-1, total)
    except ValueError as error:
        assert str(error) == READER['LIMIT']
    else:
        raise AssertionError('Carriage data exceeded the report budget')
    print('PASS PMT repeats, changed page, removal, no descriptors and compact JSON budget')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable Python assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--save', type=Path, help='retain generated recordings and report in a new directory')
    options = parser.parse_args()
    if options.save:
        options.save.mkdir(parents=True)
        check(options.save.resolve())
    else:
        with tempfile.TemporaryDirectory() as tmp:
            check(Path(tmp).resolve())
