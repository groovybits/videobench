#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# Use 26+ SDKs with older deployment targets to exercise both availability guards.
set -eu
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/Smoke.swift" <<'SWIFT'
import FoundationModels

@main struct Smoke {
    static func main() async {
        // These inputs must be rejected before any model request.
        for keys in [[], ["gap"], ["gap", "unknown"], Array(repeating: "gap", count: 8)] {
            let result = await NativeNoteModel.rank(keys)
            precondition(result == nil)
        }
    }
}
SWIFT
set -- -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" Sources/NativeNoteModel.swift "$tmp/Smoke.swift"
xcrun --sdk macosx swiftc -target "$(uname -m)-apple-macos14.0" "$@" -o "$tmp/check"
"$tmp/check"
echo "PASS macOS native note input checks"
if sdk=$(xcrun --sdk iphoneos --show-sdk-path 2>/dev/null); then
    xcrun --sdk iphoneos swiftc -sdk "$sdk" -target arm64-apple-ios18.0 -typecheck "$@"
    echo "PASS iOS native note type check"
else
    echo "SKIP iOS type check (iPhoneOS SDK unavailable)"
fi
