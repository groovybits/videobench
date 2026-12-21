#!/bin/sh
# Fallback when the macOS Podman client stalls transferring the build directory.
set -eu
cd "$(dirname "$0")/../.."
machine=${1:?Supply the name from podman machine list}
COPYFILE_DISABLE=1 tar --format=ustar -cf - suite.json .dockerignore tools/inspect_video.py \
    tools/native/Dockerfile tools/native/run.sh | podman machine ssh "$machine" '
        set -eu
        d=$(mktemp -d /tmp/ensomnia-native.XXXXXXXX)
        trap "rm -rf -- $d" EXIT
        cd "$d"
        tar -xf -
        podman build --jobs 1 -f tools/native/Dockerfile -t localhost/ensomnia-analysis:local .
    '
