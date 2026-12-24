# LLM AI 🧠 local passage ranker

The browser uses [MS MARCO TinyBERT-L2-v2](https://huggingface.co/cross-encoder/ms-marco-TinyBERT-L2-v2/tree/81d1926f67cb8eee2c2be17ca9f793c7c3bd20cc) to score how closely each short English passage matches a question. The caller supplies existing report categories. The model has no access to the media and performs no measurements. Higher raw scores indicate greater relevance within one question. They cannot establish severity, confidence or a diagnosis. Keep the underlying report available, including when a question yields a poor match.

The model and vocabulary use Apache License 2.0. [GSI-NOTICE.txt](../lab/videobench/engine/GSI-NOTICE.txt) includes the license, attribution, modifications and artifact hashes. The inference code follows the VideoBench engine license (LGPL-2.1-or-later).

## Run or check the bundled copy

Use Node 22.12 or later from the repository root. The checks require no network, packages, browser or GPU.

```sh
node gsi-wasm/check.mjs
```

The check compares the worker and notice pins to the shipped bytes, tests sample scores and the 96-token boundary, rejects malformed inputs and compares CPU output with an asynchronous JavaScript implementation of the accelerator interface. The JavaScript check exercises the interface independently of actual WebGPU hardware.

## Reproduce the three generated files

Use Python 3.12 or later with NumPy 2.x and [WASI SDK 27.0](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-27) (Clang 20.1.8 and wasm-ld). The reference build used Python 3.14.7, NumPy 2.5.2 and wasi-sdk-27.0-arm64-macos.tar.gz with SHA-256 `055c3dc2766772c38e71a05d353e35c322c7b2c6458a36a26a836f9808a550f8`. Only the compiler and linker are needed from the SDK.

Set `WASI_SDK_PATH` to the unpacked SDK directory and `GSI_INPUTS` to a scratch directory outside the repository. Save these inputs there. The build checks all four SHA-256 pins before writing output.

- `model.safetensors`, `config.json` and `vocab.txt` from the pinned model revision above. Use the actual weights, since a Git LFS pointer cannot be used for inference.
- The [Apache 2.0 plain-text license](https://www.apache.org/licenses/LICENSE-2.0.txt) saved as `Apache-2.0.txt`, with its original line endings.

Run these offline checks from the repository root.

```sh
python3 -B gsi-wasm/build.py "$GSI_INPUTS" --check
node gsi-wasm/check.mjs
python3 -B gsi-wasm/reference.py "$GSI_INPUTS"
```

Omit `--check` to regenerate `gsi-v1.bin`, `gsi.wasm` and `GSI-NOTICE.txt` in `lab/videobench/engine/`. The compiler can also be selected using `--cc`. For intentional binary changes, review the model dimensions, header version, pins, lengths and browser cache key together. Distribute the corresponding source and notices with a release.

The NumPy check runs a separate WordPiece tokenizer and BERT implementation on the upstream tensors. It compares all 17 raw logits against a reference with the same per-row quantization and checks the first-ranked passage against the original float32 model. The test allows an absolute numeric error of 0.0002 for the equivalent quantized model. It reports quantization drift separately. The test examples are engineering checks, with limited coverage of real-world report wording.

## Inference and resource bounds

```js
import {createRanker} from './lab/videobench/engine/gsi-inference.js';

const rank = await createRanker(modelBytes, wasmBytes);
const scores = await rank('Why is the sound late?', [
    'Audio sync and timing. Check for a delay or audio drift.',
    'Inspect packet continuity in the transport stream.'
]);
```

The caller verifies SHA-256 before supplying the buffers. The adapter also checks model version, lengths, CRC32 and vocabulary. It performs no downloads or storage operations. Each call accepts one to seven passages in order and returns one finite number per passage.

- Input handling inspects the first 4,096 UTF-16 code units of each string. It lowercases English text, strips accents, separates punctuation and uses greedy WordPiece matching. The input layout is `[CLS] question [SEP] passage [SEP]`. The longer side is shortened first to fit 96 tokens total.
- The 5,964,368-byte model starts with the four ASCII bytes `GSI1` and three little-endian uint32 fields for weight bytes, vocabulary bytes and CRC32 of the entire payload. The payload contains the `Model` structure from `gsi.c` followed by UTF-8 vocabulary lines. Token embeddings use one signed byte per component and a float32 scale per row. Other learned values retain float32 precision. Only the first 96 position vectors are needed.
- The 7,710-byte module uses WebAssembly SIMD, no host imports and exactly 7 MiB of linear memory per instance. Browser buffers, the vocabulary map, GPU resources and any additional instances consume separate memory. Pairs run sequentially without padding. Each of the two layers has two attention heads, a hidden width of 128 and an intermediate width of 512.
- An optional third argument supplies an async function `accelerator(input, weights, bias)`. Inputs and results are row-major Float32Arrays with one row per token. The weight layout is `[output width, input width]`. Bias length gives the output width. Treat cached parameter views as immutable. Each layer invokes the hook for four projections (128→384 combined query/key/value, 128→128, 128→512, 512→128). The module handles attention, nonlinearities, normalization, pooling and classification. An accelerator failure rejects the call so the worker can retry the entire request on CPU.
