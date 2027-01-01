# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB desktop/ios/tests/hls-resources.py /path/to/transport.wasm"""
from hashlib import sha256
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory

ios = Path(__file__).resolve().parents[1]
root = ios.parents[1]
stage = runpy.run_path(str(ios / "stage.py"))
writer = Path(sys.argv[1]).read_bytes()
assert sha256(writer).hexdigest() == stage["WRITER_SHA256"]
files = runpy.run_path(str(ios.parent / "macos/scripts/stage-assets.py"))["player_files"]()
prefix = "Web/lab/videobench/"
index = prefix + "index.html"
assert b"videobench-local-hls" not in files[index]
# Exercise the resource transform only. No app bundle or source kit is built.
files[index] = stage["transport_index"](files, index, b'<meta name="videobench-queue" content="static">',
                                        b'<div id="encoder-editor"></div>')
assert files[index].count(b'<meta name="videobench-local-hls" content="apple-trial">') == 1
assert b'<meta name="videobench-transport" content="e178b0de">' in files[index]
files[stage["ENGINE"] + "transport.wasm"] = writer
outputs = (ios / "PlayerOutputs.xcfilelist").read_text().splitlines()
with TemporaryDirectory() as directory:
    for key, data in files.items():
        assert "$(TARGET_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)/" + key in outputs, key
        path = Path(directory) / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    player = Path(directory) / prefix
    subprocess.run(["node", root / "tests/ui/hls-delivery.mjs", player / "engine/transport.wasm",
                    player], check=True)
