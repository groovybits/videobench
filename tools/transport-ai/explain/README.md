# Compare offline explanations

Run from this directory. The default prints a JSON answer key. It starts no
model, reads no recordings and changes nothing in the player or packet classifier.

~~~sh
python3 -B compare.py
python3 -B test_compare.py
~~~

Five invented examples cover a one-frame flash, VMAF coverage, audio delay,
packet arrival timing versus the program clock, and too few transport errors
to classify. Each has four prewritten explanations. A selector can return
one letter. Its choice determines which sentence a reader sees. The harness
never displays arbitrary model text or a choice that misstates the evidence.
All inputs are fixed in fixtures.py. Model paths and labels stay out of prompts.

## Try installed Apple models

Use macOS 26 or later with the macOS 26 SDK. Build outside this directory.
Omit any selectors you don't want.

~~~sh
build_dir=$(mktemp -d)
xcrun swiftc -parse-as-library Apple.swift -o "$build_dir/explain-apple"
python3 -B compare.py --apple-bin "$build_dir/explain-apple" \
  --apple general --apple tagging --apple similarity
~~~

General and tagging are two configurations of Apple's on-device language
model. They require a ready local model and use greedy selection constrained
to A through D. Similarity uses the installed English sentence embedding
to pick the closest answer by meaning. It can favor a sentence that repeats
the same words while reversing a fact. The selector requests no new assets.

## Try local GGUF weights

Use only trusted local runners and weights. This optional adapter expects
a llama.cpp completion executable that accepts the flags in compare.py,
including --offline, skips prompt display and prints just one letter.
It does not start a server. Interactive chat runners that echo prompts or
print banners to standard output will fail the format check. This path
has only a mocked command test until a local runner is available.

~~~sh
python3 -B compare.py --llama-bin /path/to/llama-completion \
  --gguf small=/path/to/first.gguf --gguf larger=/path/to/second.gguf
~~~

You can combine Apple and GGUF options. Give each GGUF a unique label.
Each question starts a fresh process with a 45-second timeout. A missing
model or a failed runner stops that selector. Incomplete runs exit nonzero
after reporting other selectors. A low score alone leaves the exit code zero.

## Interpret the results

- **completed** counts valid letters. Check it before comparing scores.
- **facts** counts choices that preserve observed facts. **cautious** counts
  choices without an unsupported inference. **grounded** requires both.
- **brief** counts answers with at most 24 whitespace-separated words.
  **accepted** requires both grounded and brief.
- **median_ms** includes startup and model loading for completed choices.
  Look at each row for cold starts. The answer key is a lookup.

Scores use a hand-labeled rubric for these five choices of question and
fixed option orders. They cannot predict reliability on new clips, judge
free-form writing or measure what readers actually understand. For example,
the synthetic VMAF score covers 75 of 100 reference frames. Even a fluent
answer claiming it covers 25 reverses the result. Check counts and uncertainty
directly before trusting an explanation.
