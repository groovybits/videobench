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
    'capture-parts.js', 'capture-store.js', 'capture-store-worker.js', 'first-clock.js', 'recover.js',
    'index.html', 'tools.html', 'tools.js', 'tools.css', 'bench.js', 'local-choice.js', 'experiment.js', 'report-model.js', 'transport.js', 'transport-ai.js', 'transport-picture.js', 'quick-encode.js', 'quick-score.js', 'engine/vmaf-wasm.js', 'engine/quality-worker.js', 'engine/vmaf.wasm', 'queue.js', 'preview.js', 'audio-meter.js', 'cadence.js', 'console.js', 'ratings.js', 'result-store.js', 'filters.js', 'sync.js', 'example-reports.js', 'demo.js', 'lab-card.webp', 'scopes.js', 'feed.js', 'quality.js',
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
# Optional browser checks. Ship the engine and matching source without model files.
CANDLE_FILES = {
    'CANDLE-NOTICE.txt': '9364f33a02b23cbc7c2d919420f60b8526cacf933200507772fa82869a9b27b7',
    'candle-check.js': 'b1dea462046427bcf8246f7043667b0365eb51e503456169cb3d01255194cd84',
    'candle-answers.js': 'e49dd8bc9e813cd1d32513f1c43537ae6d2dfc9d896613cd882857625267c9b7',
    'candle-example-297.ts': '147bcfad86ee12d610a2ec13972616c90f1f419e5987251865cbb71a8342e791',
    'candle-mac.js': '2ebecebfd605b279c7c198ea19ba6161fa26244f6a4e9c6f438c44b9310a6207',
    'candle-source.zip': '7f70a8867cd719addf6e20d70260cca297a708bc1955a421fba04b8054175f33',
    'candle-download.js': 'a1dd6f64e920d9646b9b67e7cc103e070e373b78585ea841ccb170c50ea7dc68',
    'candle-store.js': 'af256136cfa46ac1bb91b5bb8b137a30632f6fc181b0818af95ca4fa07a6215d',
    'candle-web.js': '4e43ca9d29bc6ecbe458fae9c53154371b13f1f262cdc0d355ff9fe65882d6b4',
    'candle-worker.js': '1025ddaf130839327072ca9f830a22513bbb702c44b10ffb0064b35d1d15b710',
}
APP.extend(CANDLE_FILES)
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
    'videobench/file-ts/panel.mjs': 'add1dacd45dfd620a105a9ccfa512dac519d07c113271ba8bb77502151eb228a',
    'videobench/file-ts/preflight-worker.mjs': '98a021422d923ce1c8fb2501f9dcd161cfd54bb688cbb16bb73d77cd6a3d2981',
    'videobench/file-ts/preflight.mjs': '37c1e780825c3d48394f1f9994e22f9cf653094f9c2d17c62638c81425a0f147',
    'videobench/file-ts/profile.mjs': 'a73037377f937a71e40ae3100fd5924c903003d4ca28d5a2f5a9b86cf8339685',
    'videobench/file-ts/psi.mjs': '9e1a69f9cf2a38c44e02b21701a93db85a5c43a48f348180e72c010c77ddb3de',
    'videobench/file-ts/source.mjs': '47df213dd9e08dc274e91faa725c7e67233ed74e6e7053780734c34cc4bf1f15',
    'videobench/file-ts/supervisor.mjs': 'ea21e35c8863a2f7a653051a97962d8808b0ee18cbfc71ce7bad097171a7a085',
    'videobench/file-ts/worker-output.mjs': 'd2706edf55ff7bb53ca1557605b9a5cae8439ffb877dea28dc37a75ba94f70fe',
}


# Like the original writer, this route stays outside the default player.
# Only the scripts ship in source. Preview binaries are supplied separately.
NATIVE_WRITER = {
    'videobench/native-ts/handoff.mjs': '5dc1f2146e2e54174b25d4692145285ca50734dcea514ecf6261a99730720265',
    'videobench/native-ts/hd/file-ts/archive.mjs': '99af31b20c55dd36be37445477e864c913419c88987a89c45c08f193c35e4107',
    'videobench/native-ts/hd/file-ts/declare.mjs': '242d5aa919b3cdfa28b23230bc29be0867d4cedc44cf81b2670bdd740a83246c',
    'videobench/native-ts/hd/file-ts/decode.mjs': '5d16d7c3060227bb43e5718175ea583ee807b4f5139e7f391961e979289b357c',
    'videobench/native-ts/hd/file-ts/encode.mjs': '69fdedd43f4536d5d2dfd3b0ba092552702abbf45486c52ed7e00a55411a5317',
    'videobench/native-ts/hd/file-ts/file-input.mjs': '866661afded0f2a6f7414aa96af2ef6082dd750c86aabaee050966d33784b12e',
    'videobench/native-ts/hd/file-ts/guard.mjs': 'd39981f032e2880b0059b3451ca6d1304170e60e5ee30c4de615e954d62e7057',
    'videobench/native-ts/hd/file-ts/hls-worker.mjs': '6083197062313170d1c0b5c7e97b07258c273b640b4bcf69ce0e60aafd768d6e',
    'videobench/native-ts/hd/file-ts/hls.mjs': '5ac2ae34a5686448a5c9a887250202c29caf0fbc1822e336eb24ad068408b7f4',
    'videobench/native-ts/hd/file-ts/long-hls.mjs': 'adf15d1d3745c509c1c474a54cd2ce0a2390372ffb5a18b3f7fa1cf34f4307ee',
    'videobench/native-ts/hd/file-ts/preflight-worker.mjs': '26f74746ee8d00b035da030fb3cf07265ac356970ce412d4af9d15fd1b0bd687',
    'videobench/native-ts/hd/file-ts/preflight.mjs': 'a4051b5eaf2af80bf35fc91fae6acf28207b5cad9abc76423538d1d148a75244',
    'videobench/native-ts/hd/file-ts/profile.mjs': 'a73037377f937a71e40ae3100fd5924c903003d4ca28d5a2f5a9b86cf8339685',
    'videobench/native-ts/hd/file-ts/psi.mjs': '9e1a69f9cf2a38c44e02b21701a93db85a5c43a48f348180e72c010c77ddb3de',
    'videobench/native-ts/hd/file-ts/source.mjs': '08990872e6558b56b207213145a17de75831452dd26ad7b45a9d46f768ec9dbd',
    'videobench/native-ts/hd/file-ts/square.mjs': '7bdcb31dd546197f5f89785d4a5092c8cbcb285f8b38d0bf0756f6347cddb33b',
    'videobench/native-ts/hd/file-ts/supervisor.mjs': '1fe131d47566502a03cf3bc1ae1591fd0a73eb1a2208d8b193713b5855e3badd',
    'videobench/native-ts/hd/file-ts/worker-output.mjs': 'd2706edf55ff7bb53ca1557605b9a5cae8439ffb877dea28dc37a75ba94f70fe',
    'videobench/native-ts/index.mjs': '23ae25bc050ce868ad4dc8f27020a5b1ac26751a25fe9845bf4cb68ed7555f43',
    'videobench/native-ts/levels.mjs': 'f59af4d28b3bba250942e55ab5f0a57775dd216886d182e843037606d9ebbdc3',
    'videobench/native-ts/metadata-worker.mjs': '183eb3d7b1d068354b3817b7263f4bd9b378469ea87cd5dfb72e54540deae5e8',
    'videobench/native-ts/module-worker.mjs': '993945477c9e82e80c2f3824ba34b3ae53ce7fa81e8e5bdbfa3692e9030fa5ff',
    'videobench/native-ts/panel.mjs': '3adaa02e0515518e06efecd1beeddddd315bef4805d8dbd268808bf757f143dd',
    'videobench/native-ts/pins.mjs': '3c9915f6bbab70237e37a14cac024a6e93a3ae88c726d97ef8a39182303bb57c',
    'videobench/native-ts/rate/file-ts/archive.mjs': '99af31b20c55dd36be37445477e864c913419c88987a89c45c08f193c35e4107',
    'videobench/native-ts/rate/file-ts/declare.mjs': 'ea1dde4fc46943cd6108f4d17fe2ccc6cd5898c13572d2fef6882de93473732c',
    'videobench/native-ts/rate/file-ts/decode.mjs': '59a8a78eedb0a66afb0022b47a70e8875659ec255e72874678c8b17edaf64d93',
    'videobench/native-ts/rate/file-ts/encode.mjs': 'afbcb93a2e1d07f6a49117f9a08ceae1485ca764674c43a68951122ad45357d8',
    'videobench/native-ts/rate/file-ts/file-input.mjs': '866661afded0f2a6f7414aa96af2ef6082dd750c86aabaee050966d33784b12e',
    'videobench/native-ts/rate/file-ts/guard.mjs': '81bc5f00b948a69af6e64019597998b71bf41917bb2d8c8c52ece9d6b5e527f7',
    'videobench/native-ts/rate/file-ts/hls-worker.mjs': '6083197062313170d1c0b5c7e97b07258c273b640b4bcf69ce0e60aafd768d6e',
    'videobench/native-ts/rate/file-ts/hls.mjs': '5ac2ae34a5686448a5c9a887250202c29caf0fbc1822e336eb24ad068408b7f4',
    'videobench/native-ts/rate/file-ts/long-hls.mjs': 'adf15d1d3745c509c1c474a54cd2ce0a2390372ffb5a18b3f7fa1cf34f4307ee',
    'videobench/native-ts/rate/file-ts/preflight-worker.mjs': '26f74746ee8d00b035da030fb3cf07265ac356970ce412d4af9d15fd1b0bd687',
    'videobench/native-ts/rate/file-ts/preflight.mjs': 'a4051b5eaf2af80bf35fc91fae6acf28207b5cad9abc76423538d1d148a75244',
    'videobench/native-ts/rate/file-ts/profile.mjs': 'a73037377f937a71e40ae3100fd5924c903003d4ca28d5a2f5a9b86cf8339685',
    'videobench/native-ts/rate/file-ts/psi.mjs': '9e1a69f9cf2a38c44e02b21701a93db85a5c43a48f348180e72c010c77ddb3de',
    'videobench/native-ts/rate/file-ts/source.mjs': '0b98962b3e35899be91041d3a761e44c211f0117ff8b5dac914749d4593c5d4e',
    'videobench/native-ts/rate/file-ts/supervisor.mjs': '1fe131d47566502a03cf3bc1ae1591fd0a73eb1a2208d8b193713b5855e3badd',
    'videobench/native-ts/rate/file-ts/worker-output.mjs': 'd2706edf55ff7bb53ca1557605b9a5cae8439ffb877dea28dc37a75ba94f70fe',
    'videobench/native-ts/resolver.mjs': '0fbf81ae689a3d5127afefe1f390ee0d46f712d543e91b1184ec45065bd18f55',
    'videobench/native-ts/vui.mjs': 'ac76f4ed5896396f05b3b50862c10fb492dc25315e7f4320887bdc562daf8fec',
}

NATIVE_MODULES = {
    'videobench/native-ts/decoder.wasm': 'd3946024a37f45e061680e079711d59c51665e7f4b0f5e93fce9aa41ab953dcc',
    'videobench/native-ts/hd/pump.wasm': '5584c4d93c8c57214f7b0ad3348ce04da40e98a6bcb4c26a27f3f5cb4779594b',
    'videobench/native-ts/rate/pump.wasm': '42f6fdc944e5bc73224ad752fd9ea6aab7b8da20e6b4c04e70459217fa05a594',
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
    scripts = FILE_WRITER | NATIVE_WRITER
    expected = set(FILES) | scripts.keys()
    require(files == expected, f'Unexpected or missing paths {files ^ expected}')
    require(set(FILES).isdisjoint(scripts.keys() | NATIVE_MODULES.keys()), 'File writer in default player')
    for name, digest in scripts.items():
        require(sha256((SITE / name).read_bytes()).hexdigest() == digest,
                'Unexpected file writer script: ' + name)
    page = (SITE / 'videobench/index.html').read_bytes()
    require(b'videobench-file-ts' not in page and b'videobench-native-ts' not in page, 'Unexpected file writer activation')


def verify():
    files = set()
    for p in SITE.rglob('*'):
        require(not p.is_symlink(), f'Unexpected symlink {p.name}')
        if p.is_file():
            files.add(p.relative_to(SITE).as_posix())
    verify_inventory(files)
    for name, checksum in CANDLE_FILES.items():
        require(sha256((SITE / 'videobench' / name).read_bytes()).hexdigest() == checksum,
                'Candle asset differs: ' + name)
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
    print(f'Checked {len(FILES)} default files, {len(FILE_WRITER) + len(NATIVE_WRITER)} optional scripts, module digest and {len(names)} source entries.')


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
