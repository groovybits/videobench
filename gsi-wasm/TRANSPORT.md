# LLM AI 🧠 · Picking a report note

**All three models picked the intended note for 23 of 24 questions (95.8%).** Neither larger model improved the result, so this experiment supports keeping TinyBERT. The test measures how well a ranker directs readers to an existing finding. It cannot tell us whether a transport measurement, frame match or diagnosis is correct.

## What we tested

Each synthetic English question has five candidate notes in rotating order. The highest score wins. The 24 questions cover MPEG-TS continuity, PCR timing, incomplete packets, A/V timing, preview alignment, VMAF, score coverage and saved streaming segments. The benchmark uses no recordings or network traffic.

One Apple M1 Max run produced the following times per question, including tokenization and all five passages.

| Model and CPU runtime | Model bytes | Correct | Median | 95th percentile |
| --- | ---: | ---: | ---: | ---: |
| Bundled TinyBERT · WebAssembly | 5,964,368 | 23/24 | 7.64 ms | 9.10 ms |
| TinyBERT · ONNX | 4,518,071 | 23/24 | 1.83 ms | 2.38 ms |
| MiniLM L2 · ONNX | 15,794,398 | 23/24 | 7.85 ms | 9.06 ms |
| MiniLM L6 · ONNX | 23,200,716 | 23/24 | 21.52 ms | 27.72 ms |

Every model missed question 12, “Where is the A/V offset between the two feeds measured?” TinyBERT and MiniLM L2 directed the reader to VMAF coverage. MiniLM L6 chose the incomplete packet note.

Changing just the opening sentence of the audio note to “Audio sync, timing and A/V offset.” put TinyBERT at 24/24 on these development questions. We chose that wording after seeing the miss. On eight separately drafted examples both wordings scored 6/8. The two remaining misses concerned a soundtrack ahead of the picture and the final partial packet. A broader test would be needed to estimate performance on new questions.

## Reproduce the bundled run

From the checkout root, use Node 22.12 or later. The reference run used Node 24.24.0. All three commands run offline.

```sh
node gsi-wasm/transport-bench.mjs
node gsi-wasm/transport-bench.mjs --cases
node gsi-wasm/transport-bench.mjs --audio-label
```

The first command prints timings, per-topic counts and each selection. The second prints the frozen inputs, including answer keys. The ranker receives only questions and passages. The third runs the wording experiment and reports the eight additional examples separately. The script pins the original passages independently of later interface edits and checks the SHA-256 of the inputs and bundled model files.

## Reproduce the optional ONNX comparison

Use a separate Python 3.12 environment with NumPy 2.3.5, ONNX Runtime 1.23.2 and tokenizers 0.22.2. The pinned [TinyBERT](https://huggingface.co/cross-encoder/ms-marco-TinyBERT-L2-v2/tree/81d1926f67cb8eee2c2be17ca9f793c7c3bd20cc), [MiniLM L2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L2-v2/tree/1b5cd67b15209f24824c50370e0397743aa9b787) and [MiniLM L6](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/tree/233902d25c440f23af6f7d6e94d2946bac0bee0a) sources identify the models as Apache-2.0. The comparison uses their ARM64 int8 exports. The following setup downloads about 44 MB to a temporary directory outside the checkout.

```sh
inputs=$(mktemp -d)
hub=https://huggingface.co/cross-encoder
tiny=$hub/ms-marco-TinyBERT-L2-v2/resolve/81d1926f67cb8eee2c2be17ca9f793c7c3bd20cc
l2=$hub/ms-marco-MiniLM-L2-v2/resolve/1b5cd67b15209f24824c50370e0397743aa9b787
l6=$hub/ms-marco-MiniLM-L6-v2/resolve/233902d25c440f23af6f7d6e94d2946bac0bee0a
file=onnx/model_qint8_arm64.onnx
curl -fLsS "$tiny/$file" -o "$inputs/Tiny.onnx"
curl -fLsS "$l2/$file" -o "$inputs/L2.onnx"
curl -fLsS "$l6/$file" -o "$inputs/L6.onnx"
curl -fLsS "$l2/tokenizer.json" -o "$inputs/tokenizer.json"
```

Run the comparison offline. The script checks all four files against pinned SHA-256 digests and obtains the same 24 questions directly from the Node script.

```sh
python3 -B gsi-wasm/compare.py "$inputs"
python3 -B gsi-wasm/compare.py "$inputs" --serial
```

Both runtimes discard an initial query and a full warm-up pass. Three timed passes produce 72 latencies for 24 unique questions. Both scripts check that the winning note stays consistent. The WebAssembly version processes each passage separately. The table uses one ONNX CPU thread and a batch of five. Serial ONNX runs picked the same winners. Runtime, batching and quantization differ, so the timing difference cannot be attributed to model size alone. Phone and GPU performance remain unmeasured here.

The bundled model includes its vocabulary and uses a separate 7,710-byte WebAssembly module. ONNX sizes exclude the shared 711,396-byte tokenizer and native runtime. These comparison models require their own inference backend.
