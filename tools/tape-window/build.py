"""Build an opt-in tape preview from the same player. Keep the release tree unchanged."""
from pathlib import Path
import sys
import hashlib
import re

HERE = Path(__file__).resolve().parent
PLAYER = HERE.parents[1] / 'lab/videobench'

def version(path):
    return path.name+'?v='+hashlib.sha256(path.read_bytes()).hexdigest()[:12]

def render(root):
    assets = root/'assets'
    catalog = version(assets/'tapes.js')
    js = (PLAYER/'bench.js').read_text()
    html = (PLAYER/'index.html').read_text()
    modules = re.findall(r'<script type="module" src="\./bench\.js\?v=[A-Za-z0-9._-]+"></script>', html)
    if len(modules) != 1:
        raise ValueError('Expected one versioned player module')
    # The player initializes the deck and then mounts the direct encoder.
    # Match top-level calls without prescribing the final line in the module.
    for hook in ('clear();', 'mountEncoderEditor(select);'):
        if js.splitlines().count(hook) != 1:
            raise ValueError('Missing or duplicate player hook: ' + hook)
    # This file runs from /hls-video-gallery/assets/. Resolve the player’s
    # imports, lazy encoder and module workers against their original base.
    pattern = r"""(\bfrom\s+|\b(?:import|new URL)\(\s*)(['"])\./"""
    js = re.sub(pattern, r'\1\2/lab/videobench/', js)
    if "import('/lab/videobench/quick-encode.js?" not in js:
        raise ValueError('Expected the versioned direct encoder in the shared player')
    js = js.replace('No uploads or persistent storage.', 'Optional local tape storage on Save.')
    script = assets/'bench-tapes.js'
    script.write_text(js+'\n'+(HERE/'shelf.js').read_text())
    style = assets/'shelf.css'
    style.write_bytes((HERE/'shelf.css').read_bytes())
    html = html.replace('href="../','href="/lab/').replace('src="../','src="/lab/').replace('href="./','href="/lab/videobench/')
    html = html.replace(modules[0],
        f'<link rel="stylesheet" href="assets/{version(style)}">\n<script defer src="assets/{catalog}"></script>\n<script type="module" src="assets/{version(script)}"></script>')
    html = html.replace('<a href="/lab/#framealign">FrameAlign</a>', '<button type="button" id="show-tapes">Tapes</button>')
    assert html.count('id="show-tapes"') == 1
    html = html.replace('Original files stay on this device.', 'Save tapes only on trusted devices.').replace('>Beta 11</a>','>Beta 11 · Archive preview</a>')
    html = re.sub('<title>.*?</title>','<title>GroovyVideoBench · Tape archive preview</title>',html)
    html = re.sub('<meta name="robots"[^>]*>','<meta name="robots" content="noindex,follow">',html)
    html = html.replace('</body>',(HERE/'shelf.html').read_text()+'</body>')
    (root/'bench.html').write_text(html)

if __name__=='__main__':
    render(Path(sys.argv[1]))
