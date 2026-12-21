#!/bin/sh
set -eu
: "${ff:?Patched FFmpeg}" "${cli:?FrameAlign CLI}" "${filter:?FFmpeg bridge checkout}"
export PYTHONDONTWRITEBYTECODE=1
scratch=$(mktemp -d "${TMPDIR:-/tmp}/ensomnia-metrics.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
python3 "$filter/vmaf_demo.py" "$scratch/edit" --ffmpeg "$ff" --cli "$cli"
python3 "$filter/test_trace_vmaf.py" "$cli" "$ff" "$scratch/trace"
python3 "$filter/test_framealign.py" "$ff" "$cli" "$scratch/quality" --vmaf
