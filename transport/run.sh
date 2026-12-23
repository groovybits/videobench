#!/usr/bin/env bash
# Local-only check for a native build. See BUILD.md for initial provisioning.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
bash "$here/prepare.sh"
cd "$here"
. ./env.sh
for tool in cargo rustc cc make autoreconf automake aclocal "${LIBTOOLIZE:-libtoolize}" pkg-config python3 ffmpeg ffprobe; do
    command -v "$tool" >/dev/null || { printf 'Missing %s. See BUILD.md.\n' "$tool" >&2; exit 1; }
done
mkdir -p build
# prove.py runs the native debug binary at this location.
export CARGO_TARGET_DIR="$PWD/target"
cargo build --locked --offline --bin bench-transport
cargo test --locked --offline --lib
python3 -IB prove.py
cargo build --locked --offline --example timeline --example sei
cargo test --locked --offline --test presentation
python3 -IB prove_timeline.py
python3 -IB prove_sei.py
