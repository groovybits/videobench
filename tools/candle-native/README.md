# Native Candle preview

This opt-in CPU runner accepts one question and one transport summary per process. Use a trusted, already-local Qwen2.5 Instruct GGUF with its matching tokenizer JSON. Start with 1.5B, then test the 0.5B pair separately. The runner has no download step, persistent model service or media controls. Model files stay outside the checkout.

## Build and check

Run from tools/candle-native with Rust 1.91.1 or a compatible toolchain. Set CARGO_TARGET_DIR to an isolated build directory. Cargo needs the locked public crates available before an offline build.

```sh
cargo build --release --locked --offline -j 3
python3 -IB check.py "$CARGO_TARGET_DIR/release/videobench-candle"
```

The controls use a deliberately invalid file to exercise interruption during loading, malformed questions and unexpected command fields. They do not establish working inference.

## Calling from Models

After the operator explicitly enables local inference, pass the selected local filenames as separate arguments, pipe one JSON line to stdin and read JSON lines from stdout. For a generated example with 297 packets, two continuity errors and three transport error flags, set MODEL and TOKENIZER to the local pair and run

```sh
printf '%s\n' '{"question":"What should I check next on this transport stream?","measurements":{"packets":297,"continuity_errors":2,"transport_errors":3}}' |
  "$CARGO_TARGET_DIR/release/videobench-candle" --model "$MODEL" --tokenizer "$TOKENIZER"
```

Models should retain the original scan as authoritative and display a completed suggestion as plain text only. Never run the response or use it to change measurements. The first line reports `started`. A `decoding` line follows the first generated token. The final line reports `complete` with a separate `suggestion` or `cancelled` with a reason. All lines retain the original numeric measurements. Set a host timeout and discard incomplete results on timeout or nonzero exit.

Keep stdin open in the host. Immediately send and flush `{"event":"encoding"}` or `{"event":"capture"}` when that operation starts. Manual stop uses `{"event":"cancel"}`. The single-use process exits without waiting for the inference thread. Give media operations priority, discard stale replies and never wait for the model before starting capture or encoding. This runner does not observe media operations by itself.

## Test a local pair

For each reviewed pair, run the generated question once to completion and twice with simulated host events after the first token.

```sh
python3 -IB check.py "$CARGO_TARGET_DIR/release/videobench-candle" "$MODEL" "$TOKENIZER"
```

The test checks 297/2/3 on every response and requires separate cancellations for encoding and capture. Inspect the printed suggestion for a concrete next check and reject invented findings. These events test the runner protocol. Verify the real application starts and stops separately before enabling this in a product.
