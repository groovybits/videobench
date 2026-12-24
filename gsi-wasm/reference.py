# SPDX-License-Identifier: LGPL-2.1-or-later
"""Compare the JS/Wasm ranker with an independent NumPy BERT forward pass."""
import argparse
import json
import math
from pathlib import Path
import re
import string
import subprocess
import unicodedata

import numpy as np

from build import HERE, read_weights, verified


def tokenize(text, vocab):
    # Independent WordPiece implementation for the English test corpus.
    normalized = unicodedata.normalize("NFD", text.lower())
    stripped = "".join(c for c in normalized if unicodedata.category(c) != "Mn")
    pieces = []
    for word in re.sub("([" + re.escape(string.punctuation) + "])", r" \1 ", stripped).split():
        tokens = []
        start = 0
        while start < len(word) <= 100:
            for end in range(len(word), start, -1):
                key = ("" if start == 0 else "##") + word[start:end]
                if key in vocab:
                    tokens.append(vocab[key])
                    start = end
                    break
            else:
                break
        pieces.extend(tokens if start == len(word) else [vocab["[UNK]"]])
    return pieces


def forward(tensors, vocab, question, passage, quantized):
    q, d = (tokenize(text, vocab) for text in (question, passage))
    while len(q) + len(d) > 93:
        (q if len(q) > len(d) else d).pop()
    ids = [101] + q + [102] + d + [102]
    types = [0] * (len(q) + 2) + [1] * (len(d) + 1)
    n = len(ids)

    def linear(x, name):
        return x @ tensors[name + ".weight"].T + tensors[name + ".bias"]

    def norm(x, name):
        y = x - x.mean(axis=1, keepdims=True)
        y /= np.sqrt((y*y).mean(axis=1, keepdims=True) + 1e-12)
        return y * tensors[name + ".weight"] + tensors[name + ".bias"]

    word = tensors["bert.embeddings.word_embeddings.weight"][ids]
    if quantized:
        scale = np.abs(word).max(axis=1, keepdims=True) / np.float32(127)
        scale[scale == 0] = 1
        word = np.round(word / scale) * scale
    x = norm(word + tensors["bert.embeddings.token_type_embeddings.weight"][types]
             + tensors["bert.embeddings.position_embeddings.weight"][:n], "bert.embeddings.LayerNorm")
    for i in range(2):
        name = f"bert.encoder.layer.{i}."
        query, key, value = (linear(x, name + "attention.self." + part).reshape(n, 2, 64).transpose(1, 0, 2)
                             for part in ("query", "key", "value"))
        logits = query @ key.transpose(0, 2, 1) / 8
        probs = np.exp(logits - logits.max(axis=-1, keepdims=True))
        probs /= probs.sum(axis=-1, keepdims=True)
        output = (probs @ value).transpose(1, 0, 2).reshape(n, 128)
        x = norm(x + linear(output, name + "attention.output.dense"), name + "attention.output.LayerNorm")
        middle = linear(x, name + "intermediate.dense")
        cdf = 0.5 * (1 + np.vectorize(math.erf)(middle / math.sqrt(2)))
        x = norm(x + linear(middle * cdf.astype(np.float32), name + "output.dense"), name + "output.LayerNorm")
    return float(linear(np.tanh(linear(x[0], "bert.pooler.dense")), "classifier")[0])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    weights = read_weights(args.source)
    words = verified(args.source, "vocab.txt").decode().splitlines()
    vocab = {word: i for i, word in enumerate(words)}
    cases = json.loads(subprocess.check_output(["node", HERE / "check.mjs", "--json"]))
    implementation, compression = [], []
    for question, passages, scores in cases:
        quantized = [forward(weights, vocab, question, p, True) for p in passages]
        original = [forward(weights, vocab, question, p, False) for p in passages]
        implementation.extend(abs(np.asarray(scores) - quantized))
        compression.extend(abs(np.asarray(scores) - original))
        if np.argmax(scores) != np.argmax(original):
            raise ValueError(f"Unexpected change in top-ranked passage for {question!r}")
    if not np.all(np.isfinite(implementation)) or max(implementation) > 0.0002:
        raise ValueError(f"Unexpected logit difference: {implementation}")
    print(f"PASS {len(implementation)} pairs. Max |Wasm - NumPy per-row int8| {max(implementation):.7f}.")
    print(f"Max |Wasm - original fp32| {max(compression):.7f}. All top-ranked passages agree.")


if __name__ == "__main__":
    main()
