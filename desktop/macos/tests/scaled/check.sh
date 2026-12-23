#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# From desktop/macos. Requires the same Homebrew tools as the app.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
contents="$tmp/Scoring.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources/Experiment"
for script in picture_plan scan_prepare scaled_vmaf; do
    cp "../../tools/$script.py" "$contents/Resources/Experiment/"
done
plutil -create xml1 "$contents/Info.plist"
plutil -insert CFBundleExecutable -string check "$contents/Info.plist"
plutil -insert CFBundlePackageType -string APPL "$contents/Info.plist"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/VMAFJob.swift tests/scaled/main.swift -o "$contents/MacOS/check"
# Two complete files without color tags. B omits one real picture.
ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=s=640x360:r=24 -frames:v 72 \
    -c:v libx264 -crf 16 -threads 1 "$tmp/a.mp4"
ffmpeg -nostdin -n -v error -i "$tmp/a.mp4" -vf "select='not(eq(n,25))',scale=320:180,setpts=N/(24*TB)" \
    -c:v libx264 -crf 18 -threads 1 "$tmp/b.mp4"
"$contents/MacOS/check" "$tmp/a.mp4" "$tmp/b.mp4" gap
# Optional extra control with two equally timed, untagged 360p and 180p movies.
if [ "$#" = 2 ]; then "$contents/MacOS/check" "$1" "$2" equal; fi
