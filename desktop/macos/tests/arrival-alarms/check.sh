#!/bin/sh
# Exercise generated UDP and RTP reports without opening a socket.
set -eu
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$tmp/cache" \
    Sources/ArrivalReceiver.swift Sources/ArrivalAlarms.swift \
    tests/arrival-alarms/main.swift -o "$tmp/check"
"$tmp/check"
