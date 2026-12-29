"""Validate deployable files offline. Optionally compare the public site byte for byte."""
import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
import os
import re
from pathlib import Path
from urllib.request import Request, urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / 'lab'
ENGINE = SITE / 'videobench/engine'
ASSETS = ['assets/mark.svg', 'workshop-small.webp', 'touch-icon.png', 'videobench-v1.jpg',
          'videobench-preview-v3.jpg', 'videobench-preview-v4.jpg']
APP = [
    'studio-icon.png',
    'studio.webp',
    'index.html', 'tools.html', 'tools.js', 'tools.css', 'bench.js', 'experiment.js', 'report-model.js', 'transport.js', 'transport-ai.js', 'transport-picture.js', 'quick-encode.js', 'quick-score.js', 'engine/vmaf-wasm.js', 'engine/quality-worker.js', 'engine/vmaf.wasm', 'queue.js', 'preview.js', 'audio-meter.js', 'cadence.js', 'console.js', 'ratings.js', 'result-store.js', 'filters.js', 'sync.js', 'example-reports.js', 'demo.js', 'lab-card.webp', 'scopes.js', 'feed.js', 'quality.js',
    'demo-hardcuts-master.js', 'demo-hardcuts.js', 'signal-hardcuts.webp',
    'demo-cutburst-master.js', 'demo-cutburst.js', 'signal-cutburst.webp',
    'demo-dissolve-master.js', 'demo-dissolve.js', 'signal-dissolve.webp',
    'demo-dipblack-master.js', 'demo-dipblack.js', 'signal-dipblack.webp',
    'demo-spotlight-master.js', 'demo-spotlight.js', 'signal-spotlight.webp',
    'demo-pillar-master.js', 'demo-pillar.js', 'signal-pillar.webp',
    'demo-letterbox-master.js', 'demo-letterbox.js', 'signal-letterbox.webp',
    'demo-chroma-master.js', 'demo-chroma.js', 'signal-chroma.webp',
    'demo-highlights-master.js', 'demo-highlights.js', 'signal-highlights.webp',
    'demo-finegrid-master.js', 'demo-finegrid.js', 'signal-finegrid.webp',
    'demo-pan-master.js', 'demo-pan.js', 'signal-pan.webp',
    'demo-beacon-master.js', 'demo-beacon.js', 'signal-beacon.webp',
    'demo-audiosides-master.js', 'demo-audiosides.js', 'signal-audiosides.webp',
    'demo-dropout-master.js', 'demo-dropout.js', 'signal-dropout.webp',
    'demo-levelstep-master.js', 'demo-levelstep.js', 'signal-levelstep.webp',
    'demo-estuary-master.js', 'demo-estuary.js', 'signal-estuary.webp',
    'demo-nightdrive-master.js', 'demo-nightdrive.js', 'signal-nightdrive.webp',
    'demo-express-master.js', 'demo-express.js', 'signal-express.webp',
    'demo-lanterns-master.js', 'demo-lanterns.js', 'signal-lanterns.webp',
    'demo-orbit-master.js', 'demo-orbit.js', 'signal-orbit.webp',
    'demo-pulse-master.js', 'demo-pulse.js', 'signal-pulse.webp',
    'demo-river-master.js', 'demo-river.js', 'demo-avocets-master.js', 'demo-avocets.js',
    'signal-river.webp', 'signal-avocets.webp',
    'demo-lineart-master.js', 'demo-lineart.js', 'demo-shadows-master.js',
    'demo-shadows.js', 'demo-crawl-master.js', 'demo-crawl.js',
    'signal-lineart.webp', 'signal-shadows.webp', 'signal-crawl.webp',
    'demo-master.js', 'demo-compressed.js', 'demo-gap.js', 'demo-sync.js', 'demo-scale.js', 'demo-spts.js', 'demo-mpts.js',
    'demo-flash.js', 'demo-damaged.js', 'caption-flash.webp', 'caption-core.wasm', 'caption-reader.js', 'text-worker.js', 'text-packets.js', 'teletext.js', 'tape-text.js', 'demo-teletext.js', 'demo-caption-mpts.js',
    'bench.css', 'panels.css', 'quality.css', 'preview.css', 'console.css', 'cadence.css', 'filters.css', 'engine/NOTICE.txt', 'engine/source.zip', 'engine/VMAF-NOTICE.txt', 'engine/vmaf-source.zip',
    'hls-local.js', 'hls-zip.js', 'engine/transport-output.js', 'engine/capture-worker.js', 'engine/avc-clock.js', 'engine/avc-bounded.js',
    'packet-finding.js', 'gsi-browser.js', 'engine/gsi-inference.js', 'engine/gsi-gpu.js', 'engine/gsi-worker.js',
    'engine/gsi.wasm', 'engine/gsi-v1.bin', 'engine/GSI-NOTICE.txt',
    'engine/decoder-source.zip', 'engine/DECODER-NOTICE.txt', 'engine/decoder.wasm', 'engine/framealign.wasm', 'engine/framealign.js', 'engine/worker.js',
]
FILES = ASSETS + ['videobench/' + f for f in APP]

# Source for the opt-in file writer. Keep it separate from APP and FILES:
# local serving, Apple bundles and the default ZIP use those as their public inventory.
FILE_WRITER = {
    'videobench/file-ts/archive.mjs': '99af31b20c55dd36be37445477e864c913419c88987a89c45c08f193c35e4107',
    'videobench/file-ts/encode.mjs': '4375b9bca7a3f603b40480be9b1b852023f53f23272d831094dd654279ac851a',
    'videobench/file-ts/file-input.mjs': '866661afded0f2a6f7414aa96af2ef6082dd750c86aabaee050966d33784b12e',
    'videobench/file-ts/guard.mjs': 'a53a7e2ceca80f239e5913f98aa8701f60a79c102d111e5a1cbbcde26fb3e9ce',
    'videobench/file-ts/hls-worker.mjs': '65135bfdd4c66a441c4aa9063ac1103a0957f9e48d6ca4e475eb94af4c60d0ed',
    'videobench/file-ts/hls.mjs': '94fe1c14e9c070da93d4d67a34b1bbcf0845e0d4bf0adca1c12eb30d08439031',
    'videobench/file-ts/load-module.js': '9432330b745296feb2e43e27b6aaa9454f05baeef1187ad1e3adb043fea2955c',
    'videobench/file-ts/long-hls.mjs': 'b893f9eccd04fd8ddabbe56115c1a593e51aad188e67effa1dcc3dd5c41b06d0',
    'videobench/file-ts/panel.mjs': '2495afea35cf91d78986a7c916a6eb620493200860281da98f65c9598985116c',
    'videobench/file-ts/preflight-worker.mjs': '98a021422d923ce1c8fb2501f9dcd161cfd54bb688cbb16bb73d77cd6a3d2981',
    'videobench/file-ts/preflight.mjs': '37c1e780825c3d48394f1f9994e22f9cf653094f9c2d17c62638c81425a0f147',
    'videobench/file-ts/profile.mjs': 'a73037377f937a71e40ae3100fd5924c903003d4ca28d5a2f5a9b86cf8339685',
    'videobench/file-ts/psi.mjs': '9e1a69f9cf2a38c44e02b21701a93db85a5c43a48f348180e72c010c77ddb3de',
    'videobench/file-ts/source.mjs': '47df213dd9e08dc274e91faa725c7e67233ed74e6e7053780734c34cc4bf1f15',
    'videobench/file-ts/supervisor.mjs': 'ea21e35c8863a2f7a653051a97962d8808b0ee18cbfc71ce7bad097171a7a085',
    'videobench/file-ts/worker-output.mjs': 'd2706edf55ff7bb53ca1557605b9a5cae8439ffb877dea28dc37a75ba94f70fe',
}


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def player_version(data):
    versions = re.findall(rb'data-player-build="([0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-z0-9.-]+)?)"', data)
    require(len(versions) == 1, 'Expected one player version')
    return versions[0].decode()


def stamp_player(data, revision):
    """Stamp the pinned player after commit. Never guess a revision for a source archive."""
    if not revision or b'id="player-version"' not in data:
        return data
    require(re.fullmatch('[a-f0-9]{40}', revision), 'Use the full player Git revision')
    number = player_version(data)
    require('+' not in number, 'Player already stamped')
    label = number + '+' + revision[:8]
    html = data.decode()
    for pattern in (r'(data-player-build="){}(")', r'(<a id="player-version" [^>]*>){}(</a>)'):
        html, count = re.subn(pattern.format(re.escape(number)), lambda m: m[1] + label + m[2], html)
        require(count == 1, 'Player badge and version must agree')
    return html.encode()


class ToolsHead(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_head = False
        self.canonicals = []
        self.policies = []

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == 'head':
            self.in_head = True
        if tag == 'link' and 'canonical' in fields.get('rel', '').lower().split():
            require(self.in_head, 'Tools canonical must be in the head')
            self.canonicals.append(fields.get('href'))
        if tag == 'meta' and fields.get('http-equiv', '').lower() == 'content-security-policy':
            require(self.in_head, 'Tools policy must be in the head')
            self.policies.append(fields.get('content', ''))
        if tag == 'meta':
            require(fields.get('name') != 'videobench-queue', 'Queue access belongs to the player')

    def handle_endtag(self, tag):
        if tag == 'head':
            self.in_head = False


def verify_tools(data):
    head = ToolsHead()
    head.feed(data.decode('utf-8'))
    head.close()
    require(head.canonicals == ['https://ensomnia.net/lab/videobench/tools.html'],
            'Unexpected or missing VideoBench tools canonical')
    require(len(head.policies) == 1, 'Expected one VideoBench tools policy')
    rules = [s.split() for s in head.policies[0].split(';') if s.strip()]
    require([r for r in rules if r[0].lower() == 'connect-src'] == [['connect-src', "'none'"]],
            'Tools page must not make network connections')


def verify_inventory(files):
    expected = set(FILES) | FILE_WRITER.keys()
    require(files == expected, f'Unexpected or missing paths {files ^ expected}')
    require(set(FILES).isdisjoint(FILE_WRITER), 'File writer in default player')
    for name, digest in FILE_WRITER.items():
        require(sha256((SITE / name).read_bytes()).hexdigest() == digest,
                'Unexpected file writer script: ' + name)
    page = (SITE / 'videobench/index.html').read_bytes()
    require(b'videobench-file-ts' not in page, 'Unexpected file writer activation')


def verify():
    files = set()
    for p in SITE.rglob('*'):
        require(not p.is_symlink(), f'Unexpected symlink {p.name}')
        if p.is_file():
            files.add(p.relative_to(SITE).as_posix())
    verify_inventory(files)
    verify_tools((SITE / 'videobench/tools.html').read_bytes())
    index = (SITE / 'videobench/index.html').read_bytes()
    version = player_version(index)
    stamp_player(index, '0' * 40)
    for page in (index, (SITE / 'videobench/tools.html').read_bytes()):
        require(f'"softwareVersion":"{version}"'.encode() in page, 'Stale player metadata')
    captions = sha256((SITE / 'videobench/caption-core.wasm').read_bytes()).hexdigest()
    require(f"captionHash='{captions}'" in (SITE / 'videobench/caption-reader.js').read_text(),
            'Closed-caption decoder checksum differs')
    model_worker = (ENGINE / 'gsi-worker.js').read_text()
    for name in ('gsi-v1.bin', 'gsi.wasm'):
        asset = (ENGINE / name).read_bytes()
        require(f"['{name}', {len(asset)}, '{sha256(asset).hexdigest()}']" in model_worker,
                'Model asset differs from worker pin for ' + name)
    decoder = sha256((ENGINE / 'decoder.wasm').read_bytes()).hexdigest()
    require(f"decoderHash='{decoder}'" in (ENGINE / 'quality-worker.js').read_text(), 'Video decoder checksum differs')
    with ZipFile(ENGINE / 'decoder-source.zip') as z:
        names = {'adapter.c','no-host.c','check.cjs','notice.txt','README.md','build.py'}
        require(sorted(z.namelist()) == sorted('decoder-wasm/' + n for n in
                names | {'DECODER-NOTICE.txt','ffmpeg-9.0.1.tar.xz'}), 'Unexpected video decoder source')
        for name in names | {'DECODER-NOTICE.txt'}:
            base = ENGINE if name == 'DECODER-NOTICE.txt' else ROOT / 'decoder-wasm'
            require(z.read('decoder-wasm/'+name) == (base/name).read_bytes(), 'Decoder source mismatch for '+name)
        tar = sha256(z.read('decoder-wasm/ffmpeg-9.0.1.tar.xz')).hexdigest()
        require(tar in (ROOT / 'decoder-wasm/build.py').read_text(), 'FFmpeg source pin mismatch')
    digest = sha256((ENGINE / 'vmaf.wasm').read_bytes()).hexdigest()
    require(f"moduleHash='{digest}'" in (ENGINE / 'quality-worker.js').read_text(),
            'Browser scorer does not match the quality worker')
    with ZipFile(ENGINE / 'vmaf-source.zip') as source:
        for name in ['README.md', 'adapter.c', 'build.py', 'no-host.c', 'check.mjs', 'VMAF-NOTICE.txt']:
            path = ENGINE / name if name == 'VMAF-NOTICE.txt' else ROOT / 'quality-wasm' / name
            require(source.read('quality-wasm/' + name) == path.read_bytes(), f'Browser scorer source mismatch for {name}')
    # Browser and native tools can advance independently within a suite.
    browser = json.loads((ROOT / 'suite.json').read_text())['browser_matcher']
    notice = (ENGINE / 'NOTICE.txt').read_text(encoding='utf-8')
    require(browser['source'] == 'groovybits/framealign'
            and re.fullmatch('[0-9a-f]{40}', browser['revision'])
            and f"https://github.com/{browser['source']}/tree/{browser['revision']}" in notice
            and f"FrameAlign {browser['version']} for WebAssembly" in notice,
            'Browser source pin differs from NOTICE.txt')
    data = (ENGINE / 'framealign.wasm').read_bytes()
    require(sha256(data).hexdigest() in notice, 'Module digest differs from NOTICE.txt')
    with ZipFile(ENGINE / 'source.zip') as z:
        names = z.namelist()
        require(len(names) == len(set(names)), 'Duplicate source entry')
        for name in names:
            rel = Path(name).relative_to('videobench-engine')
            require('..' not in rel.parts, 'Unexpected path in source bundle')
            base = ENGINE if str(rel) in {'worker.js','framealign.js','NOTICE.txt'} else ROOT / 'matcher'
            src = base / rel
            require(not src.is_symlink() and z.read(name) == src.read_bytes(),
                    f'Source bundle mismatch for {name}')
        crate = f"framealign-{browser['version']}"
        for key in ['web.rs','build.sh','native.rs','verify.sh','framealign.js','worker.js',
                    'test.mjs','worker-test.mjs','source.py','NOTICE.txt', f'{crate}/bridge.rs',
                    f'{crate}/api.rs', f'{crate}/rate_path.rs', f'{crate}/repeat_runs.rs']:
            require('videobench-engine/' + key in names, f'Missing source {key}')
    print(f'Checked {len(FILES)} default files, {len(FILE_WRITER)} optional scripts, module digest and {len(names)} source entries.')


def compare():
    for name in ['videobench/', *FILES]:
        url = 'https://ensomnia.net/lab/' + name
        if name.endswith('/'):
            name += 'index.html'
        local = (SITE / name).read_bytes()
        if name == 'videobench/index.html':
            local = stamp_player(local, os.environ.get('VIDEOBENCH_REVISION'))
        request = Request(url, headers={'Accept-Encoding':'identity', 'Cache-Control':'no-cache', 'User-Agent':'VideoBench-release-check'})
        with urlopen(request, timeout=20) as response:
            require(response.status == 200 and response.geturl() == url, f'Unexpected response for {name}')
            require(response.read(len(local)+1) == local, f'Live file differs for {name}')
        print('Matched directory' if url.endswith('/') else 'Matched', name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true', help='Read the public assets from ensomnia.net')
    options = parser.parse_args()
    verify()
    if options.live:
        compare()
