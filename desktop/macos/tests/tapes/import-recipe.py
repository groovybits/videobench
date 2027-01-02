"""Run the web-to-Mac recipe regression in a scratch bundle on macOS."""
from pathlib import Path
import json
import platform
import plistlib
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[1]


def run(*args, timeout=120):
    subprocess.run(args, check=True, timeout=timeout)


def main():
    with tempfile.TemporaryDirectory(prefix="tape-recipe-") as tmp:
        scratch = Path(tmp).resolve()
        for name, size in (("A.mp4", "180x320"), ("B.mp4", "144x256")):
            run("ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
                f"testsrc2=size={size}:rate=24:duration=2", "-c:v", "libx264",
                "-threads", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", scratch / name)
        bad = scratch / "changed"
        bad.mkdir()
        clip = bytearray((scratch / "B.mp4").read_bytes())
        clip[-1] ^= 1
        (bad / "B.mp4").write_bytes(clip)
        print("PASS generated H.264 fixtures and same-size B substitution", flush=True)

        contents = scratch / "TapeRecipeTest.app/Contents"
        resources = contents / "Resources"
        run(sys.executable, MAC / "scripts/stage-assets.py", resources)
        (resources / "Web/lab/videobench/recipe-fixture.html").write_text(
            '<!doctype html><meta charset="utf-8"><title>Web recipe fixture</title>')
        exe = contents / "MacOS/TapeRecipeTest"
        exe.parent.mkdir()
        (contents / "Info.plist").write_bytes(plistlib.dumps({
            "CFBundleIdentifier": "net.ensomnia.videobench.taperecipetest",
            "CFBundleExecutable": exe.name, "CFBundlePackageType": "APPL", "LSUIElement": True,
        }))

        sources = MAC / "Sources"
        source = (sources / "main.swift").read_text()
        entry = "let app = NSApplication.shared"
        config = "let configuration = WKWebViewConfiguration()"
        if source.count(entry) != 1 or source.count(config) != 1:
            raise RuntimeError("Review the test entry point and ephemeral WebKit configuration")
        main_swift = scratch / "main.swift"
        # Substitute only the save panel decision in this offscreen test host.
        # WKDownload, the temporary file and final publication are the app's.
        first = source.index("        let panel = NSSavePanel()", source.index("decideDestinationUsing"))
        last = source.index("            do {", first)
        if source.count("let panel = NSSavePanel()") != 1 or "panel.beginSheetModal" not in source[first:last]:
            raise RuntimeError("Review the native download panel handoff")
        source = source[:first] + """
        guard suggestedFilename == "tape-recipe.json" else { completionHandler(nil); return }
        let final = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("returned.json")
        do {
        """ + source[last:]
        # Keep the production window and bridge, with an ephemeral website store.
        main_swift.write_text(source.partition(entry)[0].replace(
            config, config + "\n        configuration.websiteDataStore = .nonPersistent()"
        ) + (HERE / "RecipeLaunch.swift").read_text())
        others = sorted(path for path in sources.glob("*.swift") if path.name != "main.swift")
        run("xcrun", "swiftc", "-target", platform.machine() + "-apple-macos14.0",
            "-module-cache-path", scratch / "modules", *others, main_swift,
            "-framework", "AppKit", "-framework", "WebKit", "-o", exe)
        print("PASS compiled scratch WKWebView harness", flush=True)
        run(exe, scratch, HERE / "recipe-page.js", timeout=55)
        sent = json.loads((scratch / "recipe.json").read_bytes())
        received = json.loads((scratch / "returned.json").read_bytes())
        if sent != received:
            raise RuntimeError("Mac export changed the original recipe or media identities")
        print("PASS native WKDownload returned the same recipe, file digests and cues")


if __name__ == "__main__":
    main()
