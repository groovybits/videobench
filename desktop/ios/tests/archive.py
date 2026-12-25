# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check the shared scheme and inspect a Release archive, without signing or exporting."""
import argparse
import json
from pathlib import Path
import plistlib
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


def project():
    scheme = ElementTree.parse(PROJECT / "xcshareddata/xcschemes" / (SCHEME + ".xcscheme"))
    entry = scheme.find("./BuildAction/BuildActionEntries/BuildActionEntry[@buildForArchiving='YES']")
    require(entry is not None and scheme.find("./ArchiveAction[@buildConfiguration='Release']") is not None,
            "Shared scheme must archive Release")
    objects = json.loads(subprocess.check_output([
        "plutil", "-convert", "json", "-o", "-", PROJECT / "project.pbxproj"
    ]))["objects"]
    target = objects[entry.find("BuildableReference").get("BlueprintIdentifier")]
    require(target["productType"] == "com.apple.product-type.application" and target["name"] == SCHEME,
            "Shared scheme selects the wrong product")
    phases = [objects[ref] for ref in target["buildPhases"]]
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


def inspect(archive, config, privacy):
    props = plistlib.loads((archive / "Info.plist").read_bytes())["ApplicationProperties"]
    require(props["ApplicationPath"] == "Applications/PerceptionStudio.app", "Expected one iOS app archive")
    app = archive / "Products" / props["ApplicationPath"]
    info = plistlib.loads((app / "Info.plist").read_bytes())
    for key, setting in (("CFBundleIdentifier", "PRODUCT_BUNDLE_IDENTIFIER"),
                         ("CFBundleVersion", "CURRENT_PROJECT_VERSION"),
                         ("CFBundleShortVersionString", "MARKETING_VERSION")):
        require(info[key] == config[setting], "Unexpected " + key)
    require(info["CFBundleSupportedPlatforms"] == ["iPhoneOS"] and set(info["UIDeviceFamily"]) == {1, 2},
            "Expected an iPhone and iPad device archive")
    require(info["CFBundleIcons"]["CFBundlePrimaryIcon"]["CFBundleIconName"] == "AppIcon" and
            (app / "Assets.car").stat().st_size > 0, "Missing compiled app icon")
    require(plistlib.loads((app / "PrivacyInfo.xcprivacy").read_bytes()) == privacy,
            "Bundled privacy manifest differs")
    binary = app / info["CFBundleExecutable"]
    subprocess.run(["xcrun", "lipo", binary, "-verify_arch", "arm64"], check=True)
    require(b"StudioSmoke-" not in binary.read_bytes(), "Simulator actions in device executable")
    subprocess.run(["/usr/bin/python3", "-IB", IOS.parent / "macos/scripts/stage-assets.py",
                    "--check", app], check=True)
    print("PASS arm64 iOS archive, application identity, icon, privacy manifest and shared player")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_mutually_exclusive_group()
    options.add_argument("--project-only", action="store_true", help="Validate sources without an iOS SDK")
    options.add_argument("--check", type=Path, metavar="ARCHIVE", help="Inspect an existing .xcarchive")
    args = parser.parse_args()
    config, privacy = project()
    if args.project_only:
        return
    if args.check:
        inspect(args.check, config, privacy)
        return
    with tempfile.TemporaryDirectory(prefix="studio-archive-") as tmp:
        archive = Path(tmp).resolve() / (SCHEME + ".xcarchive")
        subprocess.run([
            "xcodebuild", "-project", PROJECT, "-scheme", SCHEME, "-configuration", "Release",
            "-destination", "generic/platform=iOS", "-derivedDataPath", archive.parent / "DerivedData",
            "-archivePath", archive, "CODE_SIGNING_ALLOWED=NO", "archive"
        ], check=True, timeout=600)
        inspect(archive, config, privacy)


if __name__ == "__main__":
    main()
