"""Check the Mac-only bridge with a hidden test window and a fake URL protocol."""
import os
from pathlib import Path
import platform
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
SRC = HERE.parents[1] / "Sources"
with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    fake = root / "Review.swift"
    source = (SRC / "OpenAIReview.swift").read_text()
    host = "https://api.openai.com/v1/responses"
    setup = "let config = URLSessionConfiguration.ephemeral"
    if source.count(host) != 1 or source.count(setup) != 1:
        raise SystemExit("Check the isolated mock before running this test.")
    fake.write_text(source.replace(host, "fixture://review.invalid/v1/responses")
                    .replace(setup, setup + "\n        config.protocolClasses = [SyntheticResponse.self]"))
    bench = root / "lab/videobench"
    (bench / "engine").mkdir(parents=True)
    (bench / "engine/framealign.wasm").write_bytes(b"fixture")
    (bench / "index.html").write_text('<meta http-equiv="Content-Security-Policy" content="connect-src \'none\'">')
    (bench / "tools.html").write_text("off path")
    binary = root / "test"
    env = dict(os.environ, OPENAI_API_KEY="synthetic-test-only", OPENAI_MODEL="gpt-fixture")
    subprocess.run(["xcrun", "swiftc", "-target", platform.machine() + "-apple-macos14.0",
                    "-module-cache-path", os.environ.get("SWIFT_MODULE_CACHE_PATH", root / "cache"),
                    SRC / "StaticServer.swift", SRC / "ExternalReview.swift", fake,
                    HERE / "main.swift", "-o", binary], env=env, check=True)
    subprocess.run([binary, root], env=env, timeout=40, check=True)
