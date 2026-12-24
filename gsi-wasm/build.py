# SPDX-License-Identifier: LGPL-2.1-or-later
"""Build the LLM AI 🧠 TinyBERT package and freestanding SIMD module offline."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import zlib

import numpy as np

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parent / "lab/videobench/engine"
REV = "81d1926f67cb8eee2c2be17ca9f793c7c3bd20cc"
SOURCE = f"https://huggingface.co/cross-encoder/ms-marco-TinyBERT-L2-v2/tree/{REV}"
PINS = {
    "model.safetensors": "a0e7364ddf91ff7028f1102e1b91ac7a72e3db4061241bd84efe45c72c9af03a",
    "vocab.txt": "07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3",
    "config.json": "2144195e107cd7ea61556478e7add12986ebfbc3085f924fc0b90c2410604879",
    "Apache-2.0.txt": "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verified(directory, name):
    data = (directory / name).read_bytes()
    if digest(data) != PINS[name]:
        raise ValueError(f"Wrong SHA-256 for {name}")
    return data


def read_weights(directory):
    # Only parse the pinned F32 tensors. Ignore the redundant I64 position IDs.
    verified(directory, "config.json")
    blob = verified(directory, "model.safetensors")
    size, = struct.unpack_from("<Q", blob)
    header = json.loads(blob[8:8+size])
    return {name: np.frombuffer(blob, dtype="<f4", offset=8+size+item["data_offsets"][0],
                                count=int(np.prod(item["shape"]))).reshape(item["shape"])
            for name, item in header.items() if item.get("dtype") == "F32"}


def quantize(words):
    scale = np.abs(words).max(axis=1) / np.float32(127)
    scale[scale == 0] = 1
    codes = np.rint(words / scale[:, None]).clip(-127, 127).astype(np.int8)
    return codes, scale.astype("<f4")


def pack(directory):
    tensors = read_weights(directory)
    vocab = verified(directory, "vocab.txt")
    codes, scales = quantize(tensors.pop("bert.embeddings.word_embeddings.weight"))
    chunks = [codes.tobytes(), scales.tobytes()]

    def append(name, rows=None):
        chunks.append(tensors.pop(name)[:rows].tobytes())

    def affine(name):
        append(name + ".weight")
        append(name + ".bias")

    append("bert.embeddings.position_embeddings.weight", 96)
    append("bert.embeddings.token_type_embeddings.weight")
    affine("bert.embeddings.LayerNorm")
    for index in range(2):
        prefix = f"bert.encoder.layer.{index}."
        # One fused [Q;K;V] projection, then one concatenated bias.
        for kind in ("weight", "bias"):
            for part in ("query", "key", "value"):
                append(f"{prefix}attention.self.{part}.{kind}")
        for name in ("attention.output.dense", "attention.output.LayerNorm",
                     "intermediate.dense", "output.dense", "output.LayerNorm"):
            affine(prefix + name)
    affine("bert.pooler.dense")
    affine("classifier")
    body = b"".join(chunks)
    if tensors or len(body) != 5732844:
        raise ValueError("Unexpected weight layout")
    payload = body + vocab
    return struct.pack("<4sIII", b"GSI1", len(body), len(vocab), zlib.crc32(payload)) + payload


def compile_module(cc):
    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "gsi.wasm"
        subprocess.run([cc, "--target=wasm32", "-std=c11", "-Wall", "-Wextra", "-Werror",
                        "-O3", "-ffp-contract=off", "-msimd128", "-nostdlib", "-ffreestanding",
                        "-Wl,--no-entry,--strip-all,--export-memory,--initial-memory=7340032,--max-memory=7340032",
                        "-o", target, HERE / "gsi.c"], check=True)
        return target.read_bytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory of pinned upstream inputs")
    sdk = os.environ.get("WASI_SDK_PATH")
    compiler = Path(sdk) / "bin/clang" if sdk else os.environ.get("CC", "clang")
    parser.add_argument("--cc", default=compiler, help="Clang with wasm-ld")
    parser.add_argument("--check", action="store_true", help="Compare in memory without writing")
    args = parser.parse_args()
    model = pack(args.source)
    wasm = compile_module(args.cc)
    license_text = verified(args.source, "Apache-2.0.txt")
    notice = f"""VideoBench LLM AI 🧠 v1 | optional English relevance model
Source: cross-encoder/ms-marco-TinyBERT-L2-v2
{SOURCE}
Pretrained on MS MARCO passage ranking. Distributed under Apache License 2.0.
Upstream model.safetensors SHA-256: {PINS['model.safetensors']}
Upstream vocab.txt SHA-256: {PINS['vocab.txt']}

Changes by VideoBench: gsi-v1.bin repacks the weights with signed 8-bit token
embeddings and one float scale per row, retains the first 96 positions, joins
the query/key/value projections and embeds the unchanged WordPiece vocabulary.
Other learned parameters remain float32. No additional training was performed.
gsi.wasm is a standalone inference implementation. Source and rebuild steps
are at https://github.com/groovybits/videobench/tree/main/gsi-wasm.

gsi-v1.bin SHA-256: {digest(model)}
gsi.wasm SHA-256: {digest(wasm)}

""".encode("utf8") + license_text
    for name, data in (("gsi-v1.bin", model), ("gsi.wasm", wasm), ("GSI-NOTICE.txt", notice)):
        target = ENGINE / name
        if args.check:
            if target.read_bytes() != data:
                raise SystemExit(f"Reproducibility check failed for {name}")
        else:
            target.write_bytes(data)
            target.chmod(0o644)
        print(name, len(data), digest(data))


if __name__ == "__main__":
    main()
