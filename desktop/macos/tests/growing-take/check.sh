#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../../.." && pwd)
temp=$(mktemp -d "${TMPDIR:-/tmp}/studio-growing-take.XXXXXX")
trap 'rm -rf "$temp"' EXIT HUP INT TERM
rustc --edition=2021 -O "$root/tools/transport-iat/main.rs" -o "$temp/receiver"
sources="$root/desktop/macos/Sources"
sed '/^let app = NSApplication.shared$/,$d' "$sources/main.swift" > "$temp/main.swift"
cat "$here/Check.swift" >> "$temp/main.swift"
set --
for source in "$sources"/*.swift; do
    [ "$(basename "$source")" = main.swift ] || set -- "$@" "$source"
done
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$temp/modules" "$@" "$temp/main.swift" -o "$temp/check"
python3 -B "$here/loopback.py" "$temp"
