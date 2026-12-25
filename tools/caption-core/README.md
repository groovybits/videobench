# Browser caption decoder

[The worker reader](../../lab/videobench/caption-reader.js) passes presentation-ordered caption words to the transport reader’s [608 decoder](../../transport/cea608.rs), [DTVCC packet assembler](../../transport/dtvcc.rs) and [708 decoder](../../transport/cea708.rs). The bridge compiles those modules from the same checkout. It has no Cargo, C library or host import dependency.

## Rebuild and check

The checked-in WASM was built with Rust 1.100.1 and its wasm32-unknown-unknown standard library. Run from the repository root. Set TARGET_SYSROOT if the target library lives in a separate sysroot.

```sh
tmp=$(mktemp -d)
sh tools/caption-core/build.sh "$tmp/caption-core.wasm"
cmp "$tmp/caption-core.wasm" lab/videobench/caption-core.wasm
rustc --edition=2021 --test tools/caption-core/core.rs -o "$tmp/decoder-tests"
"$tmp/decoder-tests"
node tests/caption-reader.mjs
```

To replace the shipped module, run `sh tools/caption-core/build.sh` without a destination. Update `captionHash` in the reader to the new SHA-256, then rerun the tests. The worker verifies this hash before compiling the module. Each video PID gets its own instance with memory limited to 32 MiB.

## Timing and limits

Supply the selected MPEG-2, AVC or HEVC video PES payloads in transport order and their unwrapped 90 kHz presentation times. A timestamp applies to all GA94 words anchored to that PES. Use one picture per timestamp for picture-level timing. AVC and HEVC need Annex B SEI with registered ATSC user data. MPEG-2 needs GA94 user data. A visible digital change uses the time of packet completion. The reader approximates 708 window anchors on a 42-column grid. Rows start at 1 and columns at 0. See [608 coverage](../../transport/CAPTIONS.md) and [708 coverage](../../transport/DIGITAL.md) for unsupported service commands and effects.

The scanner keeps one carrier up to 64 KiB and at most 256 SEI messages per NAL. Larger carriers are skipped. Each uninterrupted segment accepts at most 131,072 caption timestamps and 256 valid words per timestamp. The full read allows 1,048,576 words, 4 MiB of native change records, 32,768 cues and 131,072 styled runs. Exceeding those limits stops the read. A transport interruption resets both decoders. A digital packet loss can leave a screen unavailable until a new window definition. An empty result alone cannot establish that the stream had no captions.

Call `finish()` to obtain service tracks, or `close()` on cancellation. Both release the instance. Recording bytes and decoded words stay local.
