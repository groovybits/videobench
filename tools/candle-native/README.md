# Native Candle preview

This opt-in CPU runner accepts one question per process, together with either a transport summary or selected measurements from a report. Use a trusted, already-local Qwen2.5 Instruct GGUF with its matching tokenizer JSON. Start with 1.5B, then test the 0.5B pair separately. The runner has no download step, persistent model service or media controls. Model files stay outside the checkout.

## Build and check

Run from tools/candle-native with Rust 1.91.1 or a compatible toolchain. Set CARGO_TARGET_DIR to an isolated build directory. Cargo needs the locked public crates available before an offline build.

```sh
cargo test --locked --offline -j 2
cargo build --release --locked --offline -j 2
python3 -IB check.py "$CARGO_TARGET_DIR/release/videobench-candle"
```

The controls use a deliberately invalid file to exercise interruption during loading, malformed questions and unexpected command fields. They do not establish working inference.

## Calling from Models

After the operator explicitly enables local inference, pass the selected local filenames as separate arguments, pipe one JSON line to stdin and read JSON lines from stdout. For a generated example with 297 packets, two continuity errors and three transport error flags, set MODEL and TOKENIZER to the local pair and run

```sh
printf '%s\n' '{"question":"What should I check next on this transport stream?","measurements":{"packets":297,"continuity_errors":2,"transport_errors":3}}' |
  "$CARGO_TARGET_DIR/release/videobench-candle" --model "$MODEL" --tokenizer "$TOKENIZER"
```

Models should retain the original scan as authoritative and display a completed suggestion as plain text only. Never run the response or use it to change measurements. The first line reports `started`. A `decoding` line follows the first generated token. The final line reports `complete` with a separate `suggestion` or `cancelled` with a reason. All transport responses retain the original numeric measurements. Set a host timeout and discard incomplete results on timeout or nonzero exit.

Keep stdin open in the host. Immediately send and flush `{"event":"encoding"}` or `{"event":"capture"}` when that operation starts. Manual stop uses `{"event":"cancel"}`. The single-use process exits without waiting for the inference thread. Give media operations priority, discard stale replies and never wait for the model before starting capture or encoding. This runner does not observe media operations by itself.

## Ask about the current report

Send exactly three strings. Use the operator’s actual question and a scope such as the selected deck. Build the rows from measured fields. Exclude names of files, paths, media, logs and history. Keep the measured report visible even when the helper cannot answer.

```json
{"question":"What is the audio level?","scope":"Playback B (selected audio)","facts":"Audio level: -23.5 LUFS\nSample rate: 48000 Hz\nPeak: unavailable"}
```

- A question accepts up to 512 ASCII bytes. Use letters, digits, spaces and simple punctuation such as `?!%,-_()'`. The runner refuses command syntax, reserved command words, paths, links, markup and multiline questions.
- Scope and each label accept up to 80 ASCII bytes. Letters, digits, spaces and `_()-%` are allowed. Each label, scope and question needs at least one letter.
- Facts accept up to 2,048 bytes with 1 to 24 LF-separated `Label: value` rows. Keep labels unique ignoring case and surrounding spaces. Use `unavailable` or a signed decimal with an optional space and [supported unit](src/report.rs). For example, `Sample rate: 48000 Hz` and `Audio level: -23.5 LUFS` are valid. Unknown keys or mixed request formats are rejected.

For a direct question such as “How many packets were scanned?” the runner checks every row, then prompts the model with just the requested reading. The reply must confirm that row. For example, a bare 297 can produce `Packets: 297` only when the selected row says 297. A different number or an unrelated audio level for an unavailable peak fails the request. The runner restores the measured label and unit before applying the usual text checks. A question without a tape name requires a unique match across tapes. Ambiguous aliases fail. Direct “what is”, “what was”, “how many” and “how much” requests need a matching row for every named field. If the operator names a tape, a reading on another tape cannot supply that value. Use an open prompt like “Summarize the measurements” for general guidance. This covers a limited set of direct English questions and labels. Other questions still use the full report and require human review.

For report questions the runner sends only `status` for `started` and `decoding`. Completion adds only a short, plain-text `suggestion`. Cancellation adds only the `reason`. Keep the same preemption and stale-response checks as for transport scans. The text is a model suggestion, never a replacement for the readings. On failure, show the readings alone.

## Test a local pair

For each reviewed pair, run the generated question once to completion and twice with simulated host events after the first token.

```sh
python3 -IB check.py "$CARGO_TARGET_DIR/release/videobench-candle" "$MODEL" "$TOKENIZER"
```

The test checks 297/2/3 on transport responses and requires separate cancellations for encoding and capture. It also checks seven direct answers on two generated reports, including the unavailable peak, both packet question lengths and the separate error counts. Evaluate 1.5B first and repeat with 0.5B. Inspect the printed suggestion for a concrete next check and reject invented findings. These events test the runner protocol. Verify the real application starts and stops separately before enabling this in a product.
