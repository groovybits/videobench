#!/bin/sh
# Opt-in local inference for Perception Studio. No Compose or host Ollama required.
set -eu

fail() { printf '%s\n' "$*" >&2; exit 1; }
usage="Usage: $0 [podman|docker] [model|--serve]  or  $0 --list"
engine=
case "${1:-}" in
    docker|podman) engine=$1; shift ;;
esac
[ "$#" -le 1 ] || fail "$usage"
model=${1-qwen2.5:0.5b}
size=
# List and validate from one set of suggested local tags.
offer() {
    case "$model" in
        --help|-h|--list) printf '  %-15s %6s   %s\n' "$1" "$2" "$3" ;;
        "$1") size=$2 ;;
    esac
}
case "$model" in
    --help|-h|--list)
        printf '%s\n' "$usage"
        echo "To choose in VideoBench, run $0 --serve and open Models → Download."
        echo "This starts the local service without downloading model weights."
        echo
        echo "Local model       Disk     Suggested use"
        ;;
esac
offer qwen2.5:0.5b '398 MB' 'Quick summaries (default)'
offer qwen3:1.7b   '1.4 GB' 'Short questions about readings'
offer qwen3:4b     '2.5 GB' 'Explain quality and timing differences'
offer qwen3:8b     '5.2 GB' 'Review several findings together'
offer gemma3:1b    '806 MB' 'Short plain-language summaries'
offer gemma3:4b    '3.4 GB' 'Explain results and suggest checks'
offer gemma3:12b   '8.2 GB' 'Detailed review on a larger machine'
case "$model" in
    --help|-h|--list)
        echo
        echo "Approximate model sizes exclude the CPU container image. Larger models need more memory."
        echo "Example: $0 podman qwen3:4b"
        echo "Other local GGUF models need a tag: model:tag, namespace/model:tag or hf.co/org/name:tag."
        echo "Check disk space and the publisher before installing a custom model. Cloud aliases are disabled."
        echo "Only the selected model downloads on first use. Choose it in the local VideoBench report."
        exit 0 ;;
esac
if [ "$model" = --serve ]; then
    model=
elif [ -n "$size" ]; then
    estimate="about $size"
else
    # Custom names are explicit registry tags. Keep paths, host overrides,
    # newlines, cloud aliases and command options out of the container.
    check_tag() {
        export LC_ALL=C
        case "$model" in ''|*[!a-zA-Z0-9_.:/-]*) return 1 ;; esac
        [ "${#model}" -le 160 ] || return 1
        printf '%s\n' "$model" | grep -Eq '^((hf\.co/)?[A-Za-z0-9]+([_-][A-Za-z0-9]+)*/)?[A-Za-z0-9]+([._-][A-Za-z0-9]+)*:[A-Za-z0-9]+([._-][A-Za-z0-9]+)*$' || return 1
        ! printf '%s\n' "$model" | grep -Eiq '(^|[.:/_-])(cloud|remote|localhost)([.:/_-]|$)'
    }
    (check_tag) || fail "Use a local model:tag, namespace/model:tag or hf.co/org/name:tag. See $0 --list."
    estimate="custom model, size unknown"
fi
if [ -z "$engine" ]; then
    if command -v podman >/dev/null; then engine=podman; else engine=docker; fi
fi
command -v curl >/dev/null || fail "Install curl to check the loopback port."
"$engine" info >/dev/null || fail "Start Podman or Docker, then run $usage"

name=perception-studio-model
volume=$name-data
network=$name-net
label=net.ensomnia.perception-studio.model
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
if [ -z "$model" ]; then
    echo "Ready at $url. Open local VideoBench → Models → Download. Stop with $engine stop $name."
    exit 0
fi
if ! ollama show "$model" >/dev/null 2>&1; then
    echo "Downloading $model ($estimate) into $volume."
    ollama pull "$model"
    ollama show "$model" >/dev/null
fi
echo "Ready at $url with $model. Stop with $engine stop $name."
