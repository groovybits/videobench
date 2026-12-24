#!/bin/sh
# Opt-in local inference for Perception Studio. No Compose or host Ollama required.
set -eu

fail() { printf '%s\n' "$*" >&2; exit 1; }
usage="Usage: $0 [podman|docker]"
[ "$#" -le 1 ] || fail "$usage"
case "${1:-}" in
    docker|podman) engine=$1 ;;
    '') if command -v podman >/dev/null; then engine=podman; else engine=docker; fi ;;
    *) fail "$usage" ;;
esac
command -v curl >/dev/null || fail "Install curl to check the loopback port."
"$engine" info >/dev/null || fail "Start Podman or Docker, then run $usage"

name=perception-studio-model
volume=$name-data
network=$name-net
label=net.ensomnia.perception-studio.model
model=qwen2.5:0.5b
url=http://127.0.0.1:11434
compose=$(dirname "$0")/../compose.model.yaml
image=$(awk '$1 == "image:" { print $2; exit }' "$compose")
case "$image" in docker.io/alpine/ollama@sha256:*) ;; *) fail "Missing CPU image pin in $compose." ;; esac

# Never perform a pull through the host API. Only exec inside our labeled container.
state=absent
if "$engine" container inspect "$name" >/dev/null 2>&1; then
    owner=$("$engine" container inspect --format "{{index .Config.Labels \"$label\"}}" "$name")
    [ "$owner" = 1 ] || fail "Container $name is already in use. Left it unchanged."
    current=$("$engine" container inspect --format '{{.Config.Image}}' "$name")
    [ "${current##*@}" = "${image##*@}" ] || fail "Container $name uses a different image. Left it unchanged."
    state=$("$engine" container inspect --format '{{.State.Running}}' "$name")
fi
if [ "$state" != true ]; then
    if curl -q --noproxy '*' -s --max-time 2 -o /dev/null "$url/"; then
        fail "Port 11434 is busy. Use your existing Ollama in Perception Studio or free the port first."
    fi
    if [ "$state" = absent ]; then
        ensure_resource() {
            if "$engine" "$1" inspect "$2" >/dev/null 2>&1; then
                owner=$("$engine" "$1" inspect --format "{{index .Labels \"$label\"}}" "$2")
                [ "$owner" = 1 ] || fail "The $1 $2 is already in use. Left it unchanged."
            else
                "$engine" "$1" create --label "$label=1" "$2" >/dev/null
            fi
        }
        ensure_resource volume "$volume"
        ensure_resource network "$network"
        "$engine" run -d --name "$name" --label "$label=1" --network "$network" \
            --publish 127.0.0.1:11434:11434 --volume "$volume:/root/.ollama" \
            --env OLLAMA_NO_CLOUD=1 --env OLLAMA_NUM_PARALLEL=1 --env OLLAMA_KEEP_ALIVE=1m \
            --read-only --tmpfs /tmp:rw,nosuid,nodev,noexec,size=128m \
            --cap-drop ALL --security-opt no-new-privileges --pids-limit 192 "$image" >/dev/null
    else
        "$engine" start "$name" >/dev/null
    fi
fi

ollama() { "$engine" exec "$name" ollama "$@"; }
tries=30
until curl -q --noproxy '*' -fs --max-time 2 -o /dev/null "$url/api/tags"; do
    tries=$((tries-1))
    [ "$tries" -gt 0 ] || fail "Ollama did not start. Check $engine logs $name."
    sleep 1
done
if ! ollama show "$model" >/dev/null 2>&1; then
    echo "Downloading $model (398 MB) from the Ollama registry into $volume."
    ollama pull "$model"
    ollama show "$model" >/dev/null
fi
echo "Ready at $url with $model. Stop with $engine stop $name."
