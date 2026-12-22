#!/bin/sh
# Paths must be absolute. See RELEASE.md for the exact commits and prerequisites.
set -eu
: "${core:?FrameAlign checkout}" "${filter:?FFmpeg bridge checkout}" "${ph:?PHAlign tests checkout}" "${rog:?RogueDetect checkout}" "${gallery:?Gallery checkout}"
: "${cli:?FrameAlign program}" "${ff:?Patched FFmpeg}" "${rd:?FFmpeg with roguedetect}"
export PYTHONDONTWRITEBYTECODE=1
python3 tools/suite.py
python3 tests/suite/bounds.py "$ff"
sh tests/suite/metrics.sh
python3 -c 'import numpy; assert __debug__'
for project in "$core" "$filter"; do
    if [ "$project" = "$core" ]; then
        # Release checks for field timing, cadence, quiet scenes and audio.
        cargo test --manifest-path "$project/Cargo.toml" --locked --offline --lib -- \
            regional::field_order:: regional::half_rate::tests::exact_subsampling \
            regional::bracket:: regional::quiet:: regional::transition:: regional::sound_support:: audio::tests::
    else
        cargo test --manifest-path "$project/Cargo.toml" --locked --offline
    fi
    cargo clippy --manifest-path "$project/Cargo.toml" --locked --offline --all-targets -- -D warnings
done
python3 "$ph/crate-test/check.py" "$core" "$filter" "$ff"
python3 "$filter/test_bridge.py" "$ff" "$cli" --enhanced --context
PYTHONPATH="$filter" python3 tests/suite/file_recovery.py "$ff" "$cli"
python3 "$filter/test_audioalign.py" "$cli" "$ff" --vmaf
python3 "$filter/test_scene_overview.py" "$cli" "$ff"
python3 "$filter/test_sadd.py" "$ff"
python3 "$filter/test_formats.py" "$ff"
python3 "$rog/test_native.py" --ffmpeg "$rd"
python3 "$rog/test_edges.py" "$rd"
python3 "$rog/test_formats.py" "$rd"
python3 "$rog/test_sequences.py" "$rd"
python3 "$rog/test_align_events.py"
make -C "$gallery" validate
