#!/usr/bin/env python3
"""Generate paired CEA-608 controls and check optional visible-screen JSON."""
import argparse
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
COMPARE = ROOT / 'examples/compare.py'
FRAMES = runpy.run_path(str(ROOT / 'prove_sei.py'))['frames']
STEPS = 30
# Convert testsrc2's matrix before tagging the synthetic frames. Output options
# alone can leave the AVC transfer and primaries unspecified on FFmpeg 9.
SDR_FILTER = ('scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv,'
              'format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709')


def triplets(candidate):
    """One data pair per occupied field, indexed by displayed picture."""
    pairs = {}

    def send(i, service, a, b, *, bad=False):
        field = (service - 1) // 2
        assert (i, field) not in pairs
        # CEA-608 has odd parity on each seven-bit code.
        a, b = [n | (0x80 if bin(n).count('1') % 2 == 0 else 0) for n in (a, b)]
        pairs[i, field] = bytes([0xfc | field, a ^ (0x80 if bad else 0), b])

    def control(i, service, command):
        high = (0x14 if service <= 2 else 0x15) | (8 if service % 2 == 0 else 0)
        for j in (i, i+1):
            send(j, service, high, command)

    def pop(i, service, pac, word, swap, erase):
        control(i, service, 0x20)  # Resume caption loading.
        for j in (i+2, i+3):
            send(j, service, *pac)
        send(i+4, service, *word[:2])
        send(i+5, service, *word[2:])
        control(swap, service, 0x2f)  # End of caption swaps the two memories.
        control(erase, service, 0x2c)

    pop(0, 1, (0x11, 0x40), b'LABS', 8 if candidate else 6, 10)
    pop(0, 3, (0x11, 0x62), b'OVER' if candidate else b'EVEN', 6, 10)
    control(12, 2, 0x25)  # Roll up two rows.
    for j in (14, 15):
        send(j, 2, 0x1c, 0x60)
    send(16, 2, *b'HI')
    control(17, 2, 0x2d)  # Repeated carriage return must move the rows only once.
    send(19, 2, *b'OK')
    control(22, 2, 0x2c)
    if candidate:
        send(20, 2, *b'XX', bad=True)
    else:
        pop(12, 4, (0x1a, 0x4f), b'ROLL', 18, 22)

    return {i: b''.join(pairs.get((i, f), b'') for f in (0, 1)) for i in sorted({i for i, _ in pairs})}


def expected(candidate):
    """Visible screens only. No entries for preload, repeats or the bad pair."""
    changes = [
        [8 if candidate else 6, 1, [[0, 0, 0, 'LABS']]],
        [6, 3, [[1, 0, 1, 'OVER' if candidate else 'EVEN']]],
        [10, 1, []], [10, 3, []],
        [16, 2, [[14, 0, 0, 'HI']]],
        [17, 2, [[13, 0, 0, 'HI']]],
        [19, 2, [[13, 0, 0, 'HI'], [14, 0, 0, 'OK']]],
        [22, 2, []],
    ]
    if not candidate:
        changes.extend([[18, 4, [[2, 0, 15, 'ROLL']]], [22, 4, []]])
    return {'format': 'cea608/1', 'changes': sorted(changes), 'parity_errors': int(candidate),
            'unresolved': 0}


def inject(master, output, hevc, data, *, steps=STEPS):
    """Write an Annex B SEI after each chosen AUD, preserving PES PTS and PCR."""
    pictures = FRAMES(master)
    assert len(pictures) == steps and any(f['pict_type'] == 'B' for f in pictures)
    times = [f['pts'] for f in pictures]
    assert times == [times[0] + i*3000 for i in range(steps)]
    pending = {int(pictures[i]['pkt_pos']): block for i, block in data.items()}
    assert len(pending) == len(data) and list(pending) != sorted(pending)
    original = master.read_bytes()
    out = bytearray()
    inserted = 0
    for pos in range(0, len(original), 188):
        pkt = bytearray(original[pos:pos+188])
        if (pkt[1] & 31, pkt[2]) != (1, 0):
            out.extend(pkt)
            continue
        cc = ((pkt[3] & 15) + inserted) & 15
        pkt[3] = (pkt[3] & 0xf0) | cc
        if pos not in pending:
            out.extend(pkt)
            continue
        assert pkt[1] & 64 and pkt[3] & 16
        at = 5 + pkt[4] if pkt[3] & 32 else 4
        payload = pkt[at:]
        assert payload[:6] == b'\x00\x00\x01\xe0\x00\x00'
        header = 9 + payload[8]
        aud = b'\x00\x00\x00\x01' + (b'\x46\x01' if hevc else b'\x09')
        assert payload[header:].startswith(aud)
        split = header + len(aud) + 1
        block = pending.pop(pos)
        cc_data = b'\xb5\x00\x31GA94\x03' + bytes([0x40 | (len(block)//3), 0xff]) + block + b'\xff'
        nal = b'\0\0\1' + (b'\x4e\x01' if hevc else b'\x06') + bytes([4, len(cc_data)]) + cc_data + b'\x80'
        for part, body in enumerate((payload[:split] + nal, payload[split:])):
            pad = 183 - len(body)
            # Copy all original adaptation flags and clock bytes in the first packet.
            adaptation = pkt[5:at] if not part and at > 5 else b'\0'
            assert 1 <= len(adaptation) <= pad
            out.extend(bytes([0x47, 0x01 if part else 0x41, 0, 0x30 | ((cc+part) & 15), pad]))
            out.extend(adaptation.ljust(pad, b'\xff'))
            out.extend(body)
        inserted += 1
    assert not pending and len(out) == len(original) + inserted*188
    output.write_bytes(out)
    assert [f['pts'] for f in FRAMES(output)] == times
    return times


def generate(folder, name):
    hevc = name == 'hevc'
    codec = 'libx265' if hevc else 'libx264'
    params = (['-x265-params', 'pools=none:frame-threads=1:log-level=error:b-adapt=0:repeat-headers=1']
              if hevc else ['-x264-params', 'b-adapt=0:repeat-headers=1'])
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        master = Path(tmp) / 'master.ts'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
                        'testsrc2=size=192x112:rate=30:duration=1', '-vf', SDR_FILTER,
                        '-c:v', codec, '-threads', '1',
                        '-g', '30', '-bf', '2', *params, '-mpegts_service_id', '7', '-mpegts_start_pid',
                        '256', '-f', 'mpegts', master], check=True, timeout=30)
        for side in ('a', 'b'):
            times = inject(master, folder / f'{name}-{side}.ts', hevc, triplets(side == 'b'))
    return times


def check(folder, name, times):
    files = [folder / f'{name}-{s}.ts' for s in ('a', 'b')]
    command = [sys.executable, '-IB', COMPARE, '--json']
    raw = subprocess.check_output([*command, *files], timeout=60)
    plain = json.loads(raw)
    assert all(text not in raw for text in (b'LABS', b'EVEN', b'OVER', b'ROLL', b'GA94'))
    for deck in plain['decks']:
        assert set(deck) == {'sha256', 'bytes', 'program', 'pid', 'frames', 'transport', 'sei', 'audio', 'tables_detail'}
        assert all(len(row) == 9 and row[8] in ('Cea608', 'Unregistered') for row in deck['sei'])
    rejected = subprocess.run([sys.executable, '-IB', COMPARE, '--captions', *files],
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    assert rejected.returncode != 0 and not rejected.stdout
    detailed = subprocess.check_output([*command, '--captions', *files], timeout=60)
    report = json.loads(detailed)
    assert b'GA94' not in detailed and b'XX' not in detailed
    assert report['pairs'] == [[i, i] for i in range(STEPS)]
    for i, deck in enumerate(report['decks']):
        assert [f[0] for f in deck['frames']] == times
        assert deck['digital'] == {'format': 'cea708/1', 'packets': [], 'errors': [],
                                   'changes': [], 'unresolved': 0}
        observed = deck['captions']
        assert observed == expected(bool(i)), (name, i, observed, expected(bool(i)))
        markers = sorted(r[0] for r in deck['sei'] if r[-1] == 'Cea608')
        assert markers == list(triplets(bool(i)))
        assert all(len(r) == 9 for r in deck['sei'])
    assert {**report, 'decks': [{k: v for k, v in d.items() if k not in ('captions', 'digital')}
                                for d in report['decks']]} == plain
    # Exclude both EOC transmissions from the native display map. No timing
    # from adjacent pictures or the other deck should make CC1 or CC3 visible.
    a = plain['decks'][0]
    timing = ''.join(f'{i} {f[1]} {f[3]}\n' for i, f in enumerate(a['frames']) if i not in (6, 7))
    output = subprocess.check_output([ROOT / 'target/debug/examples/sei', files[0],
                                      str(a['program']), str(a['pid']), '--captions'],
                                     input=timing, text=True, timeout=15)
    assert 'LABS' not in output and 'EVEN' not in output and 'ROLL' in output
    assert output.splitlines()[-1] == 'caption_status\t0\t4'
    (folder / f'{name}.json').write_bytes(detailed)
    print(f'PASS {name} 30 pairs, 10 + 8 exact screen changes, CC1–4, one parity error, opt-in only')


def prove(folder):
    for name in ('avc', 'hevc'):
        check(folder, name, generate(folder, name))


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
