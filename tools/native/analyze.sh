#!/bin/sh
# Stream only two regular files to a trusted local container engine.
# This works on Podman machines without file sharing.
set -eu
umask 077
engine=${1:-docker}
mode=${2:-all}
case "$engine" in docker|podman) ;; *) echo 'Use docker or podman.' >&2; exit 2;; esac
case "$mode" in all|signals) ;; *) echo 'Use all or signals.' >&2; exit 2;; esac
cd "$(dirname "$0")/../../samples"
for f in reference.mp4 encode.mp4; do
    if [ -L "$f" ] || [ ! -f "$f" ] || [ ! -s "$f" ] || [ "$(wc -c <"$f")" -gt 268435456 ]; then
        echo "Expected a regular $f of up to 256 MiB in samples." >&2
        exit 1
    fi
done
out=$(mktemp -d reports.XXXXXXXX)
echo "Writing to samples/$out" >&2
COPYFILE_DISABLE=1 tar --format=ustar -cf - reference.mp4 encode.mp4 | "$engine" run -i --rm --pull never \
    --read-only --network none --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /work:rw,nosuid,nodev,noexec,size=580m,mode=1777 \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,size=128m \
    --entrypoint /bin/sh localhost/ensomnia-analysis:local -c '
        set -eu
        tar -xf - reference.mp4 encode.mp4
        if sh /opt/analysis/run.sh "$1" >&2; then
            if [ "$1" = all ]; then
                tar -cf - signals.json quality.json alignment.log
                exit
            fi
        fi
        test -s signals.json
        tar -cf - signals.json
    ' analyze "$mode" > "$out/reports.tar"
(cd "$out" && tar -xkf reports.tar && rm reports.tar)
test -s "$out/signals.json"
if [ "$mode" = all ] && [ ! -s "$out/quality.json" ]; then
    echo "Signal measurements only. Open samples/$out/signals.json." >&2
    exit 1
fi
