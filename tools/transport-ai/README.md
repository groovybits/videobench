# Review transport error patterns

This optional Rust command describes where recorded MPEG-TS errors cluster.
It reads one numeric record from standard input and prints one JSON result.
It never takes a media path, opens a recording or downloads model weights.
It uses the same 75 learned parameters as the [browser classifier](../../lab/videobench/transport-ai.js).

## Build and try it

From this directory, use a recent stable Rust toolchain. Cargo fetches build
dependencies on the first build. Add --offline when the dependencies are cached.

~~~sh
cargo test --locked
cargo build --locked --release
python3 -c 'import json; print(json.dumps(dict(packets=96000,errors=[0]*27+[4]*3+[0]*66)))' | ./target/release/transport-ai cpu
~~~

The example should return localized with 12 events. For the optional Mac GPU
build, run the following.

~~~sh
cargo build --locked --release --features metal
python3 -c 'import json; print(json.dumps(dict(packets=96000,errors=[0]*27+[4]*3+[0]*66)))' | ./target/release/transport-ai metal
~~~

The default build needs only a CPU. The optional cuda feature requires a
compatible NVIDIA driver and CUDA build tools. CUDA has not been verified
here. For inference, auto tries enabled Metal, then enabled CUDA, then CPU.
Calling cpu, metal or cuda explicitly requires that backend. Check the backend
field to see what actually ran.

## Input and interpretation

Provide only packets and errors in a single JSON object of at most 2,048
bytes. The packet count must be 960 through 1,427,848 complete 188-byte
packets. The errors array contains exactly 96 integer counts from 0 through
the packet count. Use the [packet meter](../../lab/videobench/transport-picture.js)
windows in order. Each covers an equal fraction of the recording by packet
position. Counts include continuity, transport, table CRC and malformed
packet events. Multiple events may affect one packet.

Zero events yields clear. One to three yields insufficient. Both skip
inference. Otherwise the three classes are localized, recurrent and
distributed. A maximum softmax score below 0.80 yields uncertain. Logits
and probabilities follow that class order. All scores are uncalibrated.
Use them to decide which part of the packet graph to inspect. They cannot
establish lost packets, network conditions, timing or root cause.

## Reproduce the model

The two-layer classifier uses five inputs, eight ReLU units and three
outputs. Its inputs summarize event count, occupied windows, span, the
largest window share and the strongest four-window share. It trained on
1,920 generated examples with seed 1301. The four generated fixtures check
numerical agreement and an ambiguous pattern. They establish no accuracy
estimate for real recordings.

The checked-in model is embedded at build time. To regenerate it, run
**python3 train.py** with NumPy 2.5.2 in a scratch copy of this directory.
The script rewrites model.json and fixtures.json. Floating-point rounding
can vary across numerical libraries. Review changes against the browser
weights and run both the Rust tests and the browser transport-ai test
before updating either implementation.
