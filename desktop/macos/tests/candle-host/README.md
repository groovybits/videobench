# Standalone Mac Candle boundary

This optional adapter is separate from the browser worker. It adds no app entry point. Compile the host with the regular Mac sources. Run the controlled test from desktop/macos with `sh tests/candle-host/check.sh`. Only that test enables CANDLE_HOST_TEST and its substitute helper and file pins.

## Calling contract

1. Keep one CandleHost per window on the main actor. Call `update(take:encoding:capture:)` before asking and on every change. Use a new take identifier for each scan, deck switch or replacement. Set the activity flag before starting media work. Never wait for inference. Call `cancel()` when disabling the feature, replacing either file or closing the window.
2. Display the measured answer immediately. On explicit opt-in and a request for a follow-up check, supply two locally selected URLs and a CandleHost.Scan containing packets, continuity_errors and transport_errors. Keep the grants open until completion. Never take executable or model paths from web content.
3. Call `ask(enabled:model:tokenizer:scan:measured:completion:)`. Only the three counts and a fixed question enter the process. The callback gets the original measured string and an optional plain-text suggestion. Render it only for the current revision. Never replace a newer measurement with a cancelled request’s original text. Keep suggestions separate and never interpret them as markup, actions or numbers.

## Availability

The app needs an optional local executable at `Contents/Helpers/videobench-candle` with valid signatures and the same signing team as the app. No helper is packaged by this change. The host requires a reviewed pair of regular local files and checks byte counts and SHA-256 before launch. The initial pair uses the [reviewed 0.5B Q4_K_M record](https://github.com/groovybits/videobench/blob/09af1b4a466da538e991cc279aeb6114b4cf21c3/lab/videobench/candle-web.js#L7-L12). Other pairs require their own approved pins.

A missing helper or input, failed check, busy state, timeout, changed measurement or cancellation leaves the measured answer available. The process has a 90-second deadline and an 8 KiB output limit. Suggestions are limited to 768 UTF-8 bytes of plain text. Use the [native runner protocol](https://github.com/groovybits/videobench/pull/251). The test substitutes a local process and generated files. It does not verify signed packaging, app wiring or a trained model.
