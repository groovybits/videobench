#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# Synthetic files only. No devices, WebView, network or application bundle.
set -eu
umask 077
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=640x360:rate=24 -frames:v 64 \
    -an -pix_fmt yuv420p -c:v libx264 -threads 2 -g 12 -crf 12 -movflags +faststart "$tmp/movie.mp4"
ffmpeg -v error -nostdin -n -i "$tmp/movie.mp4" -c copy \
    -movflags +frag_keyframe+empty_moov+default_base_moof "$tmp/fragmented.mp4"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/CameraTake.swift Sources/SelectedFile.swift Sources/MovieReader.swift \
    Sources/QuickEncodes.swift Sources/VMAFJob.swift tests/camera-take/main.swift -o "$tmp/check"
mkdir "$tmp/staging"
"$tmp/check" "$tmp/movie.mp4" "$tmp/fragmented.mp4" "$tmp/staging"
