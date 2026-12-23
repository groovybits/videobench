"""Exercise a real WKWebView in two processes. Replace only the native dialogs."""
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
        for source in sources:
            source.unlink()
        run(app, 'open', tape, HERE / 'page.js', timeout=55)
        current = json.loads((tape / 'Tape.json').read_bytes())
        verify(data == current, 'altered original')
        print('PASS two launch sessions, active B only, no originals, fresh native comparison')


if __name__ == '__main__':
    main()
