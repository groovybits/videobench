# SPDX-License-Identifier: LGPL-2.1-or-later
"""Build once and exercise TapeDeck on disposable iOS simulators."""
import argparse
import json
from pathlib import Path
import plistlib
import subprocess
import tempfile
import time
from uuid import UUID

IOS = Path(__file__).resolve().parents[1]


def simctl(*args, timeout=60):
    return subprocess.check_output(["xcrun", "simctl", *args], text=True, timeout=timeout).strip()


def devices(inventory):
    # Use a device type from the installed runtime, never a developer's device.
    runtimes = [r for r in inventory["runtimes"] if r["isAvailable"] and
                r["identifier"].startswith("com.apple.CoreSimulator.SimRuntime.iOS-")]
    def version(runtime):
        return tuple(map(int, runtime["version"].split(".")))

    for runtime in sorted(runtimes, key=version, reverse=True):
        if version(runtime) < (18,):
            continue
        rid = runtime["identifier"]
        types = [d["deviceTypeIdentifier"] for d in inventory["devices"].get(rid, []) if d["isAvailable"]]
        types.extend(d["identifier"] for d in runtime.get("supportedDeviceTypes", []))
        models = {}
        for family in ("iPhone", "iPad"):
            prefix = "com.apple.CoreSimulator.SimDeviceType." + family + "-"
            for model in types:
                if model.startswith(prefix):
                    models[family] = model
                    break
        if len(models) == 2:
            return rid, models
    raise RuntimeError("Install an iOS 18+ simulator runtime supporting both iPhone and iPad.")


def build(root):
    subprocess.run([
        "xcodebuild", "-project", IOS / "PerceptionStudio.xcodeproj", "-target", "PerceptionStudio",
        "-configuration", "Debug", "-sdk", "iphonesimulator", "CODE_SIGNING_ALLOWED=NO",
        "SWIFT_ACTIVE_COMPILATION_CONDITIONS=DEBUG STUDIO_SIMULATOR_SMOKE",
        f"CONFIGURATION_BUILD_DIR={root}/products", f"OBJROOT={root}/objects", "build"
    ], check=True, timeout=300)
    app = root / "products/PerceptionStudio.app"
    with (app / "Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    if set(info["UIDeviceFamily"]) != {1, 2}:
        raise RuntimeError("Expected a universal iPhone and iPad target.")
    return app, info["CFBundleIdentifier"]


def smoke(family, model, runtime, app, bundle):
    print(f"{family}: {model}, {runtime}", flush=True)
    device = str(UUID(simctl("create", f"Studio smoke {family}", model, runtime))).upper()
    try:
        # The first boot on a new CI runner includes initial system migration.
        print(f"Booting {family}", flush=True)
        simctl("bootstatus", device, "-b", timeout=600)
        print(f"Installing on {family}", flush=True)
        # Installation can wait on services warming up after the first iPad boot.
        # Keep the separate deadlines for the two WebKit launches.
        simctl("install", device, app, timeout=240)
        data = Path(simctl("get_app_container", device, bundle, "data"))
        for phase in ("save", "reopen"):
            name = "StudioSmoke-" + phase
            marker = data / "Library/Caches" / name
            if marker.exists():
                raise RuntimeError(f"{phase}: unexpected result before launch")
            # A newly installed app can spend more than a minute waiting for
            # CoreSimulator. Keep that separate from the WebKit result deadline.
            print(f"Launching {family} {phase}", flush=True)
            simctl("launch", device, bundle, name, timeout=180)
            deadline = time.monotonic() + 120
            while not marker.is_file():
                if time.monotonic() >= deadline:
                    raise RuntimeError(f"{phase}: timed out waiting for WebKit")
                time.sleep(0.5)
            result = marker.read_text()
            if result != "PASS":
                raise RuntimeError(f"{phase}: {result}")
            simctl("terminate", device, bundle)
            print(f"PASS {family} {phase}", flush=True)
    finally:
        try:
            simctl("shutdown", device, timeout=120)
        finally:
            simctl("delete", device)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--family", choices=("iPhone", "iPad"),
                        help="Run only this family. The default runs both.")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="studio-simulator-") as temp:
        app, bundle = build(Path(temp).resolve())
        # The first query on a clean runner may need to mount simulator runtimes.
        print("Looking for available iOS runtimes", flush=True)
        runtime, models = devices(json.loads(simctl("list", "--json", timeout=240)))
        failures = []
        for family, model in models.items():
            if args.family and family != args.family:
                continue
            try:
                smoke(family, model, runtime, app, bundle)
            except (OSError, RuntimeError, subprocess.SubprocessError) as error:
                print(f"FAIL {family}: {error}", flush=True)
                failures.append(family)
        if failures:
            raise SystemExit("Simulator checks failed on " + ", ".join(failures))


if __name__ == "__main__":
    main()
