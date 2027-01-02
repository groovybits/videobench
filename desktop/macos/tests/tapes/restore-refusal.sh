#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/studio-tape-refusal.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
# Swift private members are visible to an extension in the same source file.
# The copied production code is unchanged; only test accessors are appended.
cp Sources/CaptureBridge.swift "$tmp/CaptureBridge.swift"
cat >> "$tmp/CaptureBridge.swift" <<'SWIFT'
extension CaptureBridge {
    func testSetTake(_ value: CameraTake) { take = value }
    func testTakeIs(_ value: CameraTake) -> Bool { take === value }
}
SWIFT
sed '/^let app = NSApplication.shared$/,$d' Sources/main.swift > "$tmp/main.swift"
cat tests/tapes/restore-refusal.swift >> "$tmp/main.swift"
set --
for source in Sources/*.swift; do
    case "$(basename "$source")" in main.swift|CaptureBridge.swift) ;; *) set -- "$@" "$source" ;; esac
done
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$tmp/modules" \
    "$@" "$tmp/CaptureBridge.swift" "$tmp/main.swift" -o "$tmp/check"
"$tmp/check" "$tmp"
