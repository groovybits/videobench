#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
printf abc > "$tmp/model.gguf"
printf hello > "$tmp/tokenizer.json"
swiftc -j 2 -parse-as-library -D CANDLE_HOST_TEST -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/modules}" \
    ../../Sources/CandleFiles.swift ../../Sources/CandleHost.swift ../../Sources/CandleInstall.swift ../../Sources/CandleSession.swift \
    SessionChecks.swift ReportChecks.swift main.swift -o "$tmp/host-test"
"$tmp/host-test" "$tmp"
