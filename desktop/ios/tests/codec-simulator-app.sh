#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
flag=VB_MOBILE_PROOF
identifier=net.ensomnia.vbcodec.localtrial
if [ "${INTERACTIVE:-0}" = 1 ]; then
    flag=VB_CODEC_INTERACTIVE
    identifier=net.ensomnia.vbcodec.interactive
fi

if [ "$#" -ne 1 ] || [ ! -d "${1:-}" ]; then
    echo "Usage: $0 /path/to/existing/VBTrial.app" >&2
    exit 2
fi
app=$(CDPATH= cd -- "$1" && pwd -P)
cd "$(dirname "$0")/.."

sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun --sdk iphonesimulator swiftc -sdk "$sdk" -target arm64-apple-ios18.0-simulator \
    -parse-as-library -D"$flag" \
    PerceptionStudio.swift tests/CodecProbe.swift CameraTimeline.swift AppleMovie.swift AppleInput.swift \
    RecordTransfer.swift PhoneLibrary.swift PlayerExport.swift \
    ../macos/Sources/StaticServer.swift ../macos/Sources/NativeNoteModel.swift \
    -o "$app/VBTrial"

cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>UILaunchScreen</key><dict/>
    <key>CFBundleExecutable</key>
    <string>VBTrial</string>
    <key>CFBundleIdentifier</key>
    <string>$identifier</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleVersion</key>
    <string>1</string>
    <key>CFBundleSupportedPlatforms</key>
    <array><string>iPhoneSimulator</string></array>
    <key>MinimumOSVersion</key>
    <string>18.0</string>
    <key>UIDeviceFamily</key>
    <array><integer>1</integer><integer>2</integer></array>
</dict>
</plist>
PLIST

codesign --force --sign - "$app"
