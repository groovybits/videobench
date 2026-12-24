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
        // Use the same schema on iOS and macOS. No model requests are made.
        let normal = ["op": "answerReport", "question": "Summarize the compression efficiency", "evidence": "Preview matched 3150 pairs (96.6%)."]
        precondition(NativeNoteModel.Request(normal) != nil)
        func message(_ key: String, _ value: Any) -> [String: Any] {
            var body: [String: Any] = normal
            body[key] = value
            return body
        }
        precondition(NativeNoteModel.Request(message("question", "")) != nil)
        precondition(NativeNoteModel.Request(message("question", String(repeating: "🌎", count: 80))) != nil)
        precondition(NativeNoteModel.Request(message("question", String(repeating: "🌎", count: 81))) == nil)
        precondition(NativeNoteModel.Request(message("evidence", String(repeating: "1", count: 3201))) == nil)
        precondition(NativeNoteModel.Request(message("evidence", "  \n ")) == nil)
        precondition(NativeNoteModel.Request(message("media", [1,2])) == nil)
        precondition(NativeNoteModel.Request(message("question", ["x"])) == nil)
        precondition(NativeNoteModel.Request(message("op", "unexpected")) == nil)
        for bad in ["file:///tmp/media", "blob:opaque", "https://example.invalid", "source.MOV", "/tmp/source", "x\0y", "<script>"] {
            precondition(NativeNoteModel.Request(message("question", bad)) == nil)
            precondition(NativeNoteModel.Request(message("evidence", bad)) == nil)
        }
        precondition(NativeNoteModel.Request(["op": "rankNotes", "keys": ["gap","tail"]]) != nil)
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
