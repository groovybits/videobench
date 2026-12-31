# Candle file verification

The Models screen streams one 256 KiB slice at a time for Save and Reopen.
It verifies exact lengths and whole-file SHA-256 digests of both immutable
blobs. It never loads model tensors or parses a tokenizer. The separate Ask
worker still verifies the pair before answering. A successful save does
not establish inference capability or control the browser's storage memory.

From this folder run `python3 build.py` with Python 3.11+, Rust 1.100.1,
its wasm32-unknown-unknown target and the locked crates already cached.
The build is offline. Every dependency matches tools/transport-ai/Cargo.lock.
The generated worker embeds the dependency MIT notices. The Wasm instance
uses private memory with a maximum of 24 pages. This cap applies only to
the verifier. Update the generated worker digest in tools/verify.py
after a reviewed rebuild. From the repository root run
`node --test tests/ui/candle-check.mjs tests/ui/candle-local-pair.mjs`.
