#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
plutil -lint PerceptionStudio.xcodeproj/project.pbxproj PrivacyInfo.xcprivacy
/usr/bin/python3 -IB tests/archive.py --project-only
/usr/bin/python3 -IB tests/transport_stage.py
/usr/bin/python3 -IB tests/archive.py --mac --project-only
xcrun --sdk macosx swiftc -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    PacketAudio.swift tests/PacketAudioTests.swift -o "$tmp/packet-audio-tests"
"$tmp/packet-audio-tests"
xcrun --sdk macosx swiftc -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    PlayerExport.swift tests/PlayerExportTests.swift -o "$tmp/export-tests"
"$tmp/export-tests"
xcrun --sdk macosx swiftc -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    CameraTimeline.swift AppleMovie.swift AppleInput.swift RecordTransfer.swift tests/RecordTransferTests.swift \
    -o "$tmp/record-tests"
"$tmp/record-tests"
/usr/bin/python3 -IB stage.py "$tmp/PerceptionStudio.app"
/usr/bin/python3 -IB ../macos/scripts/stage-assets.py --check "$tmp/PerceptionStudio.app"
set -- -parse-as-library -typecheck -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    PerceptionStudio.swift CameraTimeline.swift AppleMovie.swift AppleInput.swift RecordTransfer.swift PhoneLibrary.swift PlayerExport.swift ../macos/Sources/StaticServer.swift ../macos/Sources/NativeNoteModel.swift
if sdk=$(xcrun --sdk iphoneos --show-sdk-path 2>/dev/null); then
    xcrun --sdk iphoneos swiftc -sdk "$sdk" -target arm64-apple-ios18.0 "$@"
    echo "PASS iOS type check"
else
    echo "SKIP iPhoneOS SDK unavailable. Checking the UIKit code with Mac Catalyst."
    sdk=$(xcrun --sdk macosx --show-sdk-path)
    xcrun --sdk macosx swiftc -sdk "$sdk" -target "$(uname -m)-apple-ios18.0-macabi" \
        -F "$sdk/System/iOSSupport/System/Library/Frameworks" -I "$sdk/System/iOSSupport/usr/include" PacketAudio.swift "$@"
    echo "PASS Mac Catalyst type check"
fi
