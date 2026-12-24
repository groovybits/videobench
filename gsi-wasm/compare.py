# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run the frozen note selection benchmark against local ARM64 ONNX exports."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import subprocess
from time import perf_counter

os.environ["TOKENIZERS_PARALLELISM"] = "false"

import numpy as np
import onnxruntime as rt
import tokenizers


PINS = {
    "Tiny.onnx": "7497b40504d425ef6482693039690106dca4f1f8d88fb5c4aedd63e73ed6ef68",
    "L2.onnx": "09fb2faaa61c554136314e6e4476f330638a5b157f1f7715cfe7aa319164b212",
    "L6.onnx": "3573b6b9593cb2f75987a31815d409ca3dd8808629118fd20451bb1a5d90cec7",
}
TOKENIZER = "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66"
CASES = "c29f706a94c9b828ffde134535cd84c866b523986f8a566cc9a05cc9495ea2f2"


def verified(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Wrong SHA-256 for {path.name}")
    return data


def benchmark(directory, name, cases, serial):
    model = verified(directory / name, PINS[name])
    tokenizer = tokenizers.Tokenizer.from_str(verified(directory / "tokenizer.json", TOKENIZER).decode())
    tokenizer.enable_truncation(max_length=96)
    tokenizer.enable_padding()
    opts = rt.SessionOptions()
    opts.intra_op_num_threads = opts.inter_op_num_threads = 1
    opts.execution_mode = rt.ExecutionMode.ORT_SEQUENTIAL
    session = rt.InferenceSession(model, opts, providers=["CPUExecutionProvider"])

    def predict(pairs):
        encoded = tokenizer.encode_batch(pairs)
        fields = {"input_ids": "ids", "attention_mask": "attention_mask", "token_type_ids": "type_ids"}
        inputs = {key: np.array([getattr(x, attr) for x in encoded], dtype=np.int64)
                  for key, attr in fields.items()}
        return session.run(["logits"], inputs)[0][:, 0]

    def score(item):
        pairs = [(item["question"], text) for text in item["passages"]]
        if serial:
            return np.concatenate([predict([pair]) for pair in pairs])
        return predict(pairs)

    # Same first query, warm-up, timer boundaries and percentile rule as transport-bench.mjs.
    score(cases[0])
    for item in cases:
        score(item)
    times = []
    choices = {}
    for _ in range(3):
        for item in cases:
            start = perf_counter()
            logits = score(item)
            times.append(1000 * (perf_counter() - start))
            if logits.shape != (5,) or not np.isfinite(logits).all():
                raise ValueError(f"Invalid scores for {item['id']}")
            selected = item["keys"][int(np.argmax(logits))]
            if choices.setdefault(item["id"], selected) != selected:
                raise ValueError(f"Non-repeatable ranking for {item['id']}")

    misses = [{"id": c["id"], "expected": c["expected"], "selected": choices[c["id"]]}
              for c in cases if choices[c["id"]] != c["expected"]]
    times.sort()

    def percentile(fraction):
        return round(times[math.ceil(len(times) * fraction) - 1], 3)

    return {
        "model": name, "sha256": PINS[name], "modelBytes": len(model),
        "correct": len(cases) - len(misses), "total": len(cases), "misses": misses,
        "timingMs": {"warmQueries": len(times), "passagesPerQuery": 5,
                     "p50": percentile(.50), "p95": percentile(.95)},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory containing the four pinned inputs")
    parser.add_argument("--serial", action="store_true", help="Run one passage at a time")
    args = parser.parse_args()
    script = Path(__file__).with_name("transport-bench.mjs")
    raw = subprocess.check_output(["node", str(script), "--cases"]).rstrip(b"\r\n")
    if hashlib.sha256(raw).hexdigest() != CASES:
        raise ValueError("Expected the original transport-v1 fixtures")
    cases = json.loads(raw)
    print(json.dumps({
        "benchmark": "transport-v1", "casesSha256": CASES,
        "runtime": rt.__version__, "tokenizers": tokenizers.__version__, "numpy": np.__version__,
        "backend": "CPUExecutionProvider", "architecture": platform.machine(),
        "threads": 1, "batchSize": 1 if args.serial else 5,
        "results": [benchmark(args.directory, name, cases, args.serial) for name in PINS],
    }, indent=2))


if __name__ == "__main__":
    main()
