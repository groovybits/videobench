#!/usr/bin/env python3
"""Record generated SCTE-35 controls without changing video packets or offsets."""
import argparse
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
BIN = ROOT / "target/debug/bench-transport"
WRAP = 1 << 33
PID = 500


def section(data):
    data = bytearray(data)
    data[1:3] = ((data[1] & 0xf0) << 8 | (len(data) + 1)).to_bytes(2, 'big')
    crc = 0xffffffff
    for b in data:
        crc ^= b << 24
        for _ in range(8):
            crc = ((crc << 1) ^ (0x04c11db7 if crc & (1 << 31) else 0)) & 0xffffffff
    return bytes(data) + crc.to_bytes(4, 'big')


def clock(n):
    return ((0xfe << 32) | n).to_bytes(5, 'big')


def cue(cmd, adjustment=0, kind=5, descriptors=b""):
    return section(b'\xfc\x30\x00\x00' + adjustment.to_bytes(5, 'big') + b'\0' +
                   (0xfff000 | len(cmd)).to_bytes(3, 'big') + bytes([kind]) + cmd +
                   len(descriptors).to_bytes(2, 'big') + descriptors)


def insert(event, tick, adjustment=0):
    return cue(event.to_bytes(4, 'big') + b'\x7f\xef' + clock(tick) + clock(90000)
               + b'\0\1\1\1', adjustment)


def reference_sections():
    original = insert(77, WRAP-45000, 180000)
    return original, original, insert(88, 180000), insert(99, 210000), cue(clock(245000), 250, 6)


def recordings(directory, *, separate=False):
    master = directory / 'master.ts'
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
                    'testsrc2=size=160x90:rate=25:duration=2', '-map', '0:v', '-c:v', 'mpeg2video',
                    '-threads', '1', '-g', '12', '-bf', '2', '-mpegts_service_id', '7',
                    '-mpegts_start_pid', '256', '-mpegts_pmt_start_pid', '4096', '-muxrate',
                    '1200000', '-f', 'mpegts', master], check=True, timeout=15)
    stream = master.read_bytes()
    packets = [stream[i:i+188] for i in range(0, len(stream), 188)]
    pids = [int.from_bytes(p[1:3], 'big') & 0x1fff for p in packets]
    slots = [n for n, pid in enumerate(pids) if pid == 8191 and n >= 110][:24]

    def record(name, fragments, registered=True):
        output = packets.copy()
        for n, pid in enumerate(pids):
            if pid != 4096:
                continue
            pkt = packets[n]
            assert pkt[3] & 0x30 == 0x10 and pkt[4:6] == b'\0\2'
            # The FFmpeg PMT fits in a single packet. Strip its old CRC.
            length = 3 + (int.from_bytes(pkt[6:8], 'big') & 4095)
            pmt = bytearray(pkt[5:5 + length - 4])
            assert pmt[10:12] == b'\xf0\0'
            pmt[10:12] = b'\xf0\x06'
            pmt[12:12] = b'\x05\x04' + (b'CUEI' if registered else b'TEST')
            pmt += b'\x86\xe1\xf4\xf0\x00'
            output[n] = (pkt[:5] + section(pmt)).ljust(188, b'\xff')
        for n, (payload, pusi, cc) in enumerate(fragments):
            size = 183 - len(payload)
            head = bytes([0x47, (0x40 if pusi else 0) | (PID >> 8), PID & 255, 0x30 | cc, size])
            output[slots[n]] = head + b'\0' + b'\xff' * (size - 1) + payload
            assert len(output[slots[n]]) == 188
        path = directory / name
        path.write_bytes(b''.join(output))
        return path

    commands = reference_sections()
    original, repeat, unchanged, missing, signal = commands
    shifted = insert(77, WRAP-41400, 180000)
    cancel = cue((88).to_bytes(4, 'big') + b'\xff')
    # Test both continuation forms. A ends a split section without PUSI,
    # while B ends it in the pointer field before starting another command.
    a = record('reference.ts', [(b'\0'+original[:12], True, 0), (original[12:], False, 1),
                                (b'\0'+repeat, True, 2), (b'\0'+unchanged+missing+signal, True, 3)])
    if separate:
        # Same cue sequence and clocks, one complete section per packet.
        record('separate.ts', [(b'\0'+data, True, i) for i, data in enumerate(commands)])
    tail = shifted[9:]
    b = record('candidate.ts', [(b'\0'+shifted[:9], True, 0),
                                (bytes([len(tail)])+tail+unchanged, True, 1), (b'\0'+cancel, True, 2)])
    bad = record('damaged.ts', [(b'\0'+original[:-1]+bytes([original[-1] ^ 1]), True, 0),
                                (b'\0'+original[:15], True, 1), (original[15:], False, 3),
                                (b'\x80'+original, True, 4), (b'\0'+signal, True, 5),
                                (b'\0'+original[:2], True, 6)])
    unregistered = record('unregistered.ts', [(b'\0'+original, True, 0)], False)
    immediate = cue((123).to_bytes(4, 'big') + b'\x7f\x5f\0\1\1\1')
    signal_no_time = cue(b'\x7f', 0, 6)
    component = cue((123).to_bytes(4, 'big') + b'\x7f\x9f\0\0\1\1\1')
    more = record('additional.ts', [(b'\0'+cue(b'', 0, 0)+immediate+signal_no_time+component,
                                     True, 0)])
    # Several descriptors in one time_signal, then another signal in the same packet.
    # No raw UPID bytes should leave the reader.
    (directory / 'segments').mkdir()
    def descriptor(payload, tag=2):
        return bytes([tag, len(payload)]) + payload

    event = b'CUEI' + (0xfedcba98).to_bytes(4, 'big')
    start = descriptor(event + b'\x7f\xff' + (WRAP+123).to_bytes(5, 'big') +
                       b'\x01\x04DEMO\x34\x01\x03\x02\x05')
    end = descriptor(event + b'\x7f\xbf\0\0\x35\x01\x03')
    cancel = descriptor(event + b'\xff')
    # A UPID length beyond its descriptor must not consume an adjacent valid command.
    bad_upid = descriptor(event + b'\x7f\xbf\x01\xff\x35\x01\x03')
    unknown = descriptor(b'CUEItest', 0x80)
    components = descriptor(event + b'\x7f\x3f\0\0\0\x10\1\1')
    wrong_id = descriptor(b'TEST' + event[4:] + b'\xff')
    a1 = cue(clock(140000), 10, 6, start + unknown)
    a2 = cue(clock(190000), 10, 6, bad_upid + end)
    a3 = cue(clock(220000), 0, 6, components + wrong_id)
    b1 = cue(clock(143600), 10, 6, start)
    b2 = cue(clock(190000), 10, 6, cancel)
    broken = cue(clock(220000), 0, 6, b'\x02\xffCUEI')
    record('segments/reference.ts', [(b'\0'+a1+a2, True, 0), (b'\0'+a3, True, 1)])
    record('segments/candidate.ts', [(b'\0'+b1[:29], True, 0), (b1[29:], False, 1),
                                     (b'\0'+b2+broken, True, 2)])
    return a, b, bad, unregistered, more, slots


def check_segments(directory):
    a, b = directory / 'reference.ts', directory / 'candidate.ts'
    raw = subprocess.check_output([sys.executable, '-IB', ROOT / 'examples/compare.py',
                                   '--json', a, b], timeout=60)
    assert b'DEMO' not in raw and b'44454d4f' not in raw.lower()
    (directory / 'cues.json').write_bytes(raw)
    report = json.loads(raw)
    assert len(report['pairs']) == 50
    left, right = [deck['transport'] for deck in report['decks']]
    start = [0, 0, 2, 'Segment', 0xfedcba98, 0x34, WRAP+123, 1, 3, 2, 5, 1, 4]
    assert left['cue_descriptors'] == [
        start, [0, 1, 128, 'Unsupported'] + [None]*9,
        [1, 0, 2, 'Length'] + [None]*9,
        [1, 1, 2, 'Segment', 0xfedcba98, 0x35, None, 1, 3, None, None, 0, 0],
        [2, 0, 2, 'Components'] + [None]*9, [2, 1, 2, 'Identifier'] + [None]*9,
    ], left
    assert right['cue_descriptors'] == [start, [1, 0, 2, 'Cancel', 0xfedcba98] + [None]*8]
    assert not left['cue_errors'] and [e[3] for e in right['cue_errors']] == ['length']
    assert [row[7] for row in left['cues']] == [140010, 190010, 220000]
    assert [row[7] for row in right['cues']] == [143610, 190010]
    assert right['cues'][0][0] != right['cues'][0][1]
    # Keep descriptor rows within the same compact JSON budget as every counter.
    reader = runpy.run_path(str(ROOT / 'examples/transport_counters.py'))
    stream = subprocess.check_output([BIN, a], timeout=10)
    size = reader['_size'](left)
    assert reader['_parse'](io.BytesIO(stream), 7, False, size, a.stat().st_size//188) == left
    try:
        reader['_parse'](io.BytesIO(stream), 7, False, size-1, a.stat().st_size//188)
    except ValueError as error:
        assert str(error) == reader['LIMIT']
    else:
        raise AssertionError('descriptor export exceeded budget')
    print('50 matched pictures, 8 descriptor rows, program/cancel/unsupported and length checks passed.')


def check(directory):
    a, b, bad, unregistered, more, slots = recordings(directory)
    probe = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name,id',
                                     '-select_streams', 'd', '-of', 'json', a], timeout=10)
    assert json.loads(probe)['streams'] == [{'codec_name': 'scte_35', 'id': hex(PID)}]

    def events(path):
        rows = subprocess.check_output([BIN, path], text=True, timeout=10).splitlines()
        return [row.split('\t') for row in rows if row.startswith('cue')]

    assert not events(unregistered)
    assert [row[6:] for row in events(more)] == [
        ['ImmediateIn', '123', '-', '0', '-', '-', '-'],
        ['TimeSignal', '-', '-', '0', '-', '-', '-'],
        ['components']]
    invalid = events(bad)
    assert [row[6] for row in invalid] == ['crc', 'incomplete', 'pointer', 'TimeSignal', 'incomplete'], invalid
    raw = subprocess.check_output([sys.executable, '-IB', ROOT / 'examples/compare.py',
                                   '--json', a, b], timeout=60)
    (directory / 'cues.json').write_bytes(raw)
    report = json.loads(raw)
    assert len(report['pairs']) == 50
    left, right = [deck['transport'] for deck in report['decks']]
    assert 'cue_descriptors' not in left and 'cue_descriptors' not in right
    assert not (left['cue_errors'] or right['cue_errors'])
    n, m, j, k = slots[:4]
    assert left['cues'] == [
        [n, m, PID, 'Out', 77, WRAP-45000, 180000, 135000, 90000, 1],
        [j, j, PID, 'Out', 77, WRAP-45000, 180000, 135000, 90000, 1],
        [k, k, PID, 'Out', 88, 180000, 0, 180000, 90000, 1],
        [k, k, PID, 'Out', 99, 210000, 0, 210000, 90000, 1],
        [k, k, PID, 'TimeSignal', None, 245000, 250, 245250, None, None],
    ], left['cues']
    assert right['cues'] == [
        [n, m, PID, 'Out', 77, WRAP-41400, 180000, 138600, 90000, 1],
        [m, m, PID, 'Out', 88, 180000, 0, 180000, 90000, 1],
        [j, j, PID, 'Cancel', 88, None, 0, None, None, None],
    ], right['cues']
    command = [sys.executable, '-IB', ROOT / 'examples/compare.py', '--cues', a, b]
    summary = json.loads(subprocess.check_output(command, timeout=60))
    assert summary['picture_delta_90k'] == 0 and summary['time_signals'] == [1, 0]
    first, second, third = summary['events']
    assert (first['event_id'], first['status'], first['delta_90k'], first['repeats']) == (
        77, 'shifted', 3600, [1, 0])
    assert second['status'] == 'cancel_observed' and second['cancels'] == [0, 1]
    assert third['status'] == 'only_a' and third['observations'] == [1, 0]

    compare = runpy.run_path(str(ROOT / 'examples/cue_diff.py'))['compare_cues']
    # A clock rebase is not a shift in cue timing against the pictures.
    for frame in report['decks'][1]['frames']:
        frame[0] += 3600
    assert compare(report)['events'][0]['status'] == 'same_time'
    report['decks'][1]['frames'][0][0] += 1
    assert compare(report)['events'][0]['status'] == 'unresolved'
    report['pairs'] = []
    assert compare(report)['events'][0]['status'] == 'unresolved'
    left['cues'].append(right['cues'][0])
    assert compare(report)['events'][0]['status'] == 'ambiguous'
    check_segments(directory / 'segments')
    print('50 matched pictures, 5 + 3 cue rows with exact spans and clocks. Damaged and unregistered controls passed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--save', type=Path, help='retain generated recordings in a new directory')
    args = parser.parse_args()
    if args.save:
        args.save.mkdir(parents=True)
        check(args.save)
    else:
        with tempfile.TemporaryDirectory() as folder:
            check(Path(folder))
