#!/bin/sh
# Offline tests. Shell functions replace the engine and curl, including on hosts with Ollama.
set -eu
cd "$(dirname "$0")/.."
helper=./tools/start-local-model.sh

simulate() {
    state=$1
    shift
    scenario=$state sh -c '
        curl() {
            printf "curl %s\n" "$*" >&3
            case "$*" in
                *http://127.0.0.1:11434/api/tags) return 0 ;;
                *http://127.0.0.1:11434/) [ "$scenario" = busy ] ;;
                *) exit 99 ;;
            esac
        }
        docker() { printf "Docker selected\n" >&3; podman "$@"; }
        podman() {
            printf "%s\n" "$*" >&3
            case "$*" in
                info) ;;
                "container inspect --format "*Running*) [ "$scenario" = stopped ] && echo false || echo true ;;
                "container inspect --format "*Config.Image*) [ "$scenario" = stale ] && echo stale || echo "$image" ;;
                "container inspect --format "*) [ "$scenario" = foreign ] && echo other || echo 1 ;;
                "container inspect "*) case "$scenario" in running|stopped|foreign|stale) ;; *) return 1 ;; esac ;;
                "volume inspect "*) [ "$scenario" = foreign-volume ] || return 1; echo other ;;
                "network inspect "*) return 1 ;;
                "volume create "*|"network create "*|"run "*|"start "*) ;;
                "exec perception-studio-model ollama show "*)
                    [ "$scenario" != fresh ] || [ "${downloaded:-0}" = 1 ] ;;
                "exec perception-studio-model ollama pull "*) downloaded=1 ;;
                *) exit 99 ;;
            esac
        }
        . "$0"
    ' "$helper" "$@" 3>&1
}

models='qwen2.5:0.5b qwen3:1.7b qwen3:4b qwen3:8b gemma3:1b gemma3:4b gemma3:12b'
for option in --list --help; do
    choices=$(simulate fresh "$option")
    if echo "$choices" | grep -Eq '^(info|curl |exec |run )'; then exit 1; fi
    for tag in $models; do
        printf '%s\n' "$choices" | awk -v tag="$tag" '$1 == tag && $2 > 0 && $3 ~ /^[MG]B$/ && NF > 3 {n++} END {exit n != 1}'
    done
done
custom='other:latest research-lab/model_v2:Q4_K_M hf.co/my-team/Example-2.5-GGUF:Q4_K_M'
for bad in 'qwen3:CLOUD' 'qwen3:4b-cloud' 'qwen3:remote' 'hf.co/team/x:1-REMOTE' \
    '--version' '-bad:latest' 'remote/model' 'qwen3:*' 'qwen3:4b --other' '' 'file.gguf' \
    'custom' 'foo:' 'bad/tag:-option' 'a//b:tag' 'r/../x:1' 'localhost/x:1' '127.0.0.1/x:1' \
    'http://example.com/tag:bad' 'remote:1234/tag:bad' 'hf.co/something:tag' 'a.b/c:tag' \
    'x:y;true' 'x:$(true)' 'foo/bar:tag:bad' 'org/name:1
org/name:2' "$(printf '%0161d:tag' 1)"; do
    if result=$(simulate fresh docker "$bad" 2>&1); then exit 1; fi
    if echo "$result" | grep -Eq '^(info|curl |exec |run )'; then exit 1; fi
done
if simulate fresh podman qwen3:4b extra >/dev/null 2>&1; then exit 1; fi
default=$(simulate fresh)
echo "$default" | grep -q '^exec perception-studio-model ollama pull qwen2.5:0.5b$'
if echo "$default" | grep -q 'Docker selected'; then exit 1; fi
auto=$(simulate fresh gemma3:1b)
echo "$auto" | grep -q '^exec perception-studio-model ollama pull gemma3:1b$'
if simulate fresh --serve gemma3:1b >/dev/null 2>&1; then exit 1; fi

for engine in podman docker; do
    for scenario in fresh running stopped; do
        service=$(simulate "$scenario" "$engine" --serve)
        echo "$service" | grep -Fq "Ready at http://127.0.0.1:11434. Open local VideoBench → Models → Download."
        echo "$service" | grep -Fq 'http://127.0.0.1:11434/api/tags'
        if echo "$service" | grep -Eq '^(exec |Downloading )'; then exit 1; fi
    done
    fresh=$(simulate fresh "$engine")
    for option in '127.0.0.1:11434:11434' '--volume perception-studio-model-data:/root/.ollama' \
        '--network perception-studio-model-net' 'OLLAMA_NO_CLOUD=1' '--read-only' \
        '--cap-drop ALL' '--security-opt no-new-privileges' 'docker.io/alpine/ollama@sha256:' \
        'exec perception-studio-model ollama pull qwen2.5:0.5b' 'Ready at http://127.0.0.1:11434'; do
        printf '%s\n' "$fresh" | grep -Fq -- "$option"
    done
    for tag in $models $custom; do
        download=$(simulate fresh "$engine" "$tag")
        [ "$(echo "$download" | grep 'ollama pull ')" = "exec perception-studio-model ollama pull $tag" ]
        [ "$(echo "$download" | grep -Fxc "exec perception-studio-model ollama show $tag")" -eq 2 ]
        echo "$download" | grep -Fq "Ready at http://127.0.0.1:11434 with $tag. Stop with $engine stop"
        cached=$(simulate running "$engine" "$tag")
        echo "$cached" | grep -Fxq "exec perception-studio-model ollama show $tag"
        if echo "$cached" | grep -Eq '^(run |start )|ollama pull'; then exit 1; fi
    done
    for scenario in running stopped; do
        result=$(simulate "$scenario" "$engine")
        if echo "$result" | grep -Eq '^(run |volume create|network create)|ollama pull'; then exit 1; fi
        if [ "$scenario" = stopped ]; then echo "$result" | grep -q '^start perception-studio-model$'; fi
    done
    for scenario in busy foreign foreign-volume stale; do
        if result=$(simulate "$scenario" "$engine" 2>&1); then exit 1; fi
        if echo "$result" | grep -Eq '^(run |start |exec |volume create|network create)'; then exit 1; fi
    done
done
if grep -Eq 'OLLAMA_ORIGINS|--privileged|--replace|network_mode: host' "$helper" compose.model.yaml; then exit 1; fi
echo "PASS serve-only startup, seven presets, custom local tags, offline help, cached restart and conflict handling for Podman and Docker."
