"""Exercise legacy and paired tapes in separate hidden WKWebView processes."""
import hashlib
import json
from pathlib import Path
import runpy
import sys
import tempfile

HERE = Path(__file__).resolve().parent
support = runpy.run_path(str(HERE.parent / 'background/run.py'))
run = support['run']


def verify(condition, why):
    if not condition:
        raise RuntimeError(why)


def save_pair(app, folder, master):
    library = folder / 'Paired'
    library.mkdir()
    run(app, 'savePair', library, HERE / 'page.js', master, timeout=55)
    tape, = library.iterdir()
    data = json.loads((tape / 'Tape.json').read_bytes())
    verify(data['format'] == 'groovy-tape/2', 'pair schema')
    verify([d['side'] for d in data['decks']] == ['a','b1','b2'], 'wrong order')
    verify(master.read_bytes() == (tape / 'A.mp4').read_bytes(), 'wrong source')
    for deck in data['decks']:
        path = tape / (deck['side'].upper() + '.mp4')
        verify(hashlib.sha256(path.read_bytes()).hexdigest() == deck['sha256'], 'wrong digest')
    settings = data['settings']
    pair = settings['run']
    verify(settings['startMs'] == [125,250] and settings['lengthMs'] == 1250, 'pair range')
    verify(pair['active'] == 1 and [t['cueMs'] for t in pair['tracks']] == [125,250], 'pair cues')
    verify([v['crf'] for v in pair['recipe']['variants']] == [22,28], 'wrong recipe')
    for track in pair['tracks']:
        verify(len(track['readings']) == len(track['preview']['pairs']) > 0, 'missing measurements')
        verify(track['frames'] == 32 and track['codec'] == 'h264', 'missing encoder readback')
    return tape, data


def reopen_pair(app, folder, tape, data):
    library = folder / 'Resaved'
    library.mkdir()
    run(app, 'openPair', tape, HERE / 'page.js', library, timeout=55)
    saved, = library.iterdir()
    verify(json.loads((tape / 'Tape.json').read_bytes()) == data, 'altered original pair')
    data['settings']['run']['active'] = 0
    data['settings']['startMs'][1] = 125
    verify(json.loads((saved / 'Tape.json').read_bytes()) == data, 'lost settings or measurements')
    for filename in ['A.mp4','B1.mp4','B2.mp4']:
        verify((saved / filename).read_bytes() == (tape / filename).read_bytes(), 'lost media')
    print('PASS native encode, measure both, reopen B2, rate X/Y blind, reveal, switch to B1, resave all media and both reports')


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Supply a clean preview .app built from this checkout")
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        app = support['build'](Path(sys.argv[1]), folder, HERE / 'Launch.swift')
        library = folder / 'Library'
        library.mkdir()
        sources = [folder / name for name in ['Master.mp4','First.mp4','Second.mp4']]
        for clip, quality in zip(sources, [14, 24, 18]):
            run('ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
                'testsrc2=size=320x180:rate=16:duration=2', '-c:v', 'libx264', '-g', '16',
                '-threads', '1', '-bf', '2', '-crf', str(quality), '-pix_fmt', 'yuv420p', clip)
        run(app, 'save', library, HERE / 'page.js', *sources, timeout=55)
        tape, = library.iterdir()
        data = json.loads((tape / 'Tape.json').read_bytes())
        verify(data['format'] == 'groovy-tape/1', 'schema')
        for item, source in zip(data['decks'], [sources[0],sources[2]], strict=True):
            verify(source.name == item['label'], 'wrong variant')
            verify(hashlib.sha256(source.read_bytes()).hexdigest() == item['sha256'], 'wrong file')
        verify(data['settings']['startMs'] == [125,250] and data['settings']['lengthMs'] == 1250, 'cues')
        verify(len(data['settings']['preview']['pairs']) > 0, 'no pairs')
        pair, pair_data = save_pair(app, folder, sources[0])
        for source in sources:
            source.unlink()
        run(app, 'open', tape, HERE / 'page.js', timeout=55)
        current = json.loads((tape / 'Tape.json').read_bytes())
        verify(data == current, 'altered original')
        print('PASS two launch sessions, active B only, no originals, fresh native comparison')
        reopen_pair(app, folder, pair, pair_data)


if __name__ == '__main__':
    main()
