# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check the shared scheme and inspect a Release archive, without signing or exporting."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import runpy
import struct
import subprocess
import tempfile
from xml.etree import ElementTree

IOS = Path(__file__).resolve().parents[1]
PROJECT = IOS / "PerceptionStudio.xcodeproj"
SCHEME = "PerceptionStudio"


def require(value, reason):
    if not value:
        raise SystemExit("FAIL " + reason)


def project(scheme_name=SCHEME):
    scheme = ElementTree.parse(PROJECT / "xcshareddata/xcschemes" / (scheme_name + ".xcscheme"))
    entry = scheme.find("./BuildAction/BuildActionEntries/BuildActionEntry[@buildForArchiving='YES']")
    require(entry is not None and scheme.find("./ArchiveAction[@buildConfiguration='Release']") is not None,
            "Shared scheme must archive Release")
    objects = json.loads(subprocess.check_output([
        "plutil", "-convert", "json", "-o", "-", PROJECT / "project.pbxproj"
    ]))["objects"]
    target = objects[entry.find("BuildableReference").get("BlueprintIdentifier")]
    require(target["productType"] == "com.apple.product-type.application" and target["name"] == scheme_name,
            "Shared scheme selects the wrong product")
    phases = [objects[ref] for ref in target["buildPhases"]]
    sources = [objects[objects[ref]["fileRef"]]["path"] for phase in phases
               if phase["isa"] == "PBXSourcesBuildPhase" for ref in phase["files"]]
    require(all(sources.count(name + ".swift") == 1 for name in
                ("PerceptionStudio", "AppleInput", "AppleMovie", "CameraTimeline", "RecordTransfer")),
            "Both targets must contain the local recording bridge exactly once")
    resources = {objects[objects[ref]["fileRef"]]["path"] for phase in phases
                 if phase["isa"] == "PBXResourcesBuildPhase" for ref in phase["files"]}
    require({"Artwork.xcassets", "PrivacyInfo.xcprivacy"} <= resources, "Missing iOS resources")
    config = {}
    for line in (IOS / "Studio.xcconfig").read_text().splitlines():
        if "=" in line and not line.startswith("//"):
            key, value = line.split("=", 1)
            config[key.strip()] = value.strip()
    require(config["SKIP_INSTALL"] == "NO" and config["ENABLE_USER_SCRIPT_SANDBOXING"] == "YES",
            "Keep the app installable and stage its assets under Xcode sandboxing")
    icon = IOS / "Artwork.xcassets" / (config["ASSETCATALOG_COMPILER_APPICON_NAME"] + ".appiconset")
    universal, = json.loads((icon / "Contents.json").read_text())["images"]
    require((universal["platform"], universal["idiom"], universal["size"]) == ("ios", "universal", "1024x1024"),
            "Expected one universal iOS app icon")
    data = (icon / universal["filename"]).read_bytes()
    require(data.startswith(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") and
            struct.unpack(">IIBB", data[16:26]) == (1024, 1024, 8, 2) and b"tRNS" not in data,
            "App icon must be an opaque 1024 × 1024 RGB PNG")
    privacy = plistlib.loads((IOS / "PrivacyInfo.xcprivacy").read_bytes())
    require(any(item["NSPrivacyAccessedAPIType"] == "NSPrivacyAccessedAPICategoryFileTimestamp"
                and "C617.1" in item["NSPrivacyAccessedAPITypeReasons"]
                for item in privacy["NSPrivacyAccessedAPITypes"]), "Missing app-container metadata reason")
    print("PASS shared Release scheme, sandbox, icon and privacy resources", flush=True)
    return config, privacy


def inspect(archive, config, privacy, mac=False):
    if os.environ.get("VIDEOBENCH_APPLE_CODECS_TESTFLIGHT"):
        stage = runpy.run_path(str(IOS / "stage.py"))
        config = dict(config, MARKETING_VERSION=stage["VERSION"],
                      CURRENT_PROJECT_VERSION=stage["BUILD"])
    props = plistlib.loads((archive / "Info.plist").read_bytes())["ApplicationProperties"]
    product = "Perception Studio" if mac else "PerceptionStudio"
    require(props["ApplicationPath"] == "Applications/" + product + ".app", "Unexpected app archive")
    app = archive / "Products" / props["ApplicationPath"]
    root = app / "Contents" if mac else app
    resources = root / "Resources" if mac else app
    info = plistlib.loads((root / "Info.plist").read_bytes())
    for key, setting in (("CFBundleIdentifier", "PRODUCT_BUNDLE_IDENTIFIER"),
                         ("CFBundleVersion", "CURRENT_PROJECT_VERSION"),
                         ("CFBundleShortVersionString", "MARKETING_VERSION")):
        require(info[key] == config[setting], "Unexpected " + key)
    if mac:
        require(info["CFBundleSupportedPlatforms"] == ["MacOSX"] and
                info["LSApplicationCategoryType"] == "public.app-category.video", "Expected a Mac video app")
        require(info["CFBundleIconName"] == "AppIcon" and (resources / "AppIcon.icns").stat().st_size > 0,
                "Missing Mac icon")
        binary = root / "MacOS" / info["CFBundleExecutable"]
        require(list(binary.parent.iterdir()) == [binary], "Unexpected helper executable")
        arches = ["arm64", "x86_64"]
    else:
        require(info["CFBundleSupportedPlatforms"] == ["iPhoneOS"] and set(info["UIDeviceFamily"]) == {1, 2},
                "Expected an iPhone and iPad device archive")
        require(info["CFBundleIcons"]["CFBundlePrimaryIcon"]["CFBundleIconName"] == "AppIcon",
                "Missing iOS app icon")
        binary = app / info["CFBundleExecutable"]
        arches = ["arm64"]
    require((resources / "Assets.car").stat().st_size > 0, "Missing compiled app artwork")
    require(plistlib.loads((resources / "PrivacyInfo.xcprivacy").read_bytes()) == privacy,
            "Bundled privacy manifest differs")
    for arch in arches:
        subprocess.run(["xcrun", "lipo", binary, "-verify_arch", arch], check=True)
    require(b"StudioSmoke-" not in binary.read_bytes(), "Smoke actions in release executable")
    subprocess.run(["/usr/bin/python3", "-IB", IOS / "stage.py",
                    "--check", resources], check=True)
    print("PASS", *arches, "archive, application identity, icon, privacy manifest and shared player")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mac", action="store_true", help="Inspect the sandboxed Mac Catalyst app")
    options = parser.add_mutually_exclusive_group()
    options.add_argument("--project-only", action="store_true", help="Validate project and scheme only")
    options.add_argument("--check", type=Path, metavar="ARCHIVE", help="Inspect an existing .xcarchive")
    args = parser.parse_args()
    scheme = "StoreMac" if args.mac else SCHEME
    destination = "generic/platform=macOS,variant=Mac Catalyst" if args.mac else "generic/platform=iOS"
    config, privacy = project(scheme)
    if args.mac:
        flags = plistlib.loads((IOS / "StoreMac.entitlements").read_bytes())
        expected = {"app-sandbox", "network.client", "network.server", "device.camera",
                    "device.audio-input", "files.user-selected.read-write"}
        require(flags == {"com.apple.security." + name: True for name in expected},
                "Review the Mac sandbox entitlements")
    if args.project_only:
        return
    if args.check:
        inspect(args.check, config, privacy, args.mac)
        return
    with tempfile.TemporaryDirectory(prefix="studio-archive-") as tmp:
        archive = Path(tmp).resolve() / (scheme + ".xcarchive")
        subprocess.run([
            "xcodebuild", "-project", PROJECT, "-scheme", scheme, "-configuration", "Release",
            "-destination", destination, "-derivedDataPath", archive.parent / "DerivedData",
            "-archivePath", archive, "CODE_SIGNING_ALLOWED=NO", "archive"
        ], check=True, timeout=600)
        inspect(archive, config, privacy, args.mac)


if __name__ == "__main__":
    main()
