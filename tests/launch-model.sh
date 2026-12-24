#!/bin/sh
# Offline tests. Shell functions replace the engine and curl, including on hosts with Ollama.
set -eu
cd "$(dirname "$0")/.."
helper=./tools/start-local-model.sh

simulate() {
    scenario=$1 sh -c '
        curl() {
            case "$*" in
                *http://127.0.0.1:11434/api/tags) return 0 ;;
                *http://127.0.0.1:11434/) [ "$scenario" = busy ] ;;
                *) exit 99 ;;
            esac
        }
        docker() { podman "$@"; }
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
                "exec perception-studio-model ollama show qwen2.5:0.5b")
                    [ "$scenario" != fresh ] || [ "${downloaded:-0}" = 1 ] ;;
                "exec perception-studio-model ollama pull qwen2.5:0.5b") downloaded=1 ;;
                *) exit 99 ;;
            esac
        }
        . "$0"
    ' "$helper" "$2" 3>&1
}

for engine in podman docker; do
    fresh=$(simulate fresh "$engine")
    for option in '127.0.0.1:11434:11434' '--volume perception-studio-model-data:/root/.ollama' \
        '--network perception-studio-model-net' 'OLLAMA_NO_CLOUD=1' '--read-only' \
        '--cap-drop ALL' '--security-opt no-new-privileges' 'docker.io/alpine/ollama@sha256:' \
        'exec perception-studio-model ollama pull qwen2.5:0.5b' 'Ready at http://127.0.0.1:11434'; do
        printf '%s\n' "$fresh" | grep -Fq -- "$option"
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
echo "PASS local model setup, cached restart and conflict handling for Podman and Docker."
