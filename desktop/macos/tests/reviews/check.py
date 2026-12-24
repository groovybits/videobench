"""Check two process restarts with the generated four-encode queue fixture.

Run with the export directory produced by tests/queue/restart.py. Only
disposable copies of the fixture and test-only review records are used.
"""
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[1]
SOURCES = MAC / "Sources"


def run(*args):
    subprocess.run(args, check=True, timeout=180)


def check(export, root):
    target = platform.machine() + "-apple-macos14.0"
    compile_swift = ("xcrun", "swiftc", "-target", target, "-module-cache-path", root / "cache")
    run(*compile_swift, *(SOURCES / (name + ".swift") for name in
        ("SelectedFile", "Tape", "TapePair", "QueueReview")), HERE / "main.swift", "-o", root / "checks")
    for mode in ("save", "reopen"):
        run(root / "checks", mode, export, root)

    shutil.copytree(export, root / "export", symlinks=True)
    (root / "support").mkdir()
    run(sys.executable, "-IB", MAC / "scripts/stage-assets.py", root / "Resources")
    # Compile the actual window and picker, replacing the application entry
    # point and redirecting review storage to this run's private directory.
    main, marker, _ = (SOURCES / "main.swift").read_text().partition("let app = NSApplication.shared")
    original = (SOURCES / "TapeController.swift").read_text()
    call = "grant.perform(action, slot: slot)"
    if not marker or original.count(call) != 1:
        raise RuntimeError("Check the application entry point and isolated storage hook.")
    isolated = 'grant.perform(action, slot: slot, support: URL(fileURLWithPath:CommandLine.arguments[1]).appendingPathComponent("support"))'
    (root / "main.swift").write_text(main + (HERE / "window.swift").read_text())
    (root / "TapeController.swift").write_text(original.replace(call, isolated))
    sources = sorted(f for f in SOURCES.glob("*.swift") if f.name not in ("main.swift", "TapeController.swift"))
    run(*compile_swift, *sources, root / "TapeController.swift", root / "main.swift", "-o", root / "window")
    for mode in ("save", "reopen"):
        run(root / "window", root, mode)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Supply the generated four-encode export directory.")
    with tempfile.TemporaryDirectory(prefix="BenchQueue.") as directory:
        check(Path(sys.argv[1]).resolve(strict=True), Path(directory).resolve())
