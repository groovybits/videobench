#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/MediaCapturePermission.swift tests/media-capture/main.swift -o "$tmp/check"
"$tmp/check"
