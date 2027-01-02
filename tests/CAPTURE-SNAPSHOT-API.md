# Capture snapshot handoff

For an experimental browser-storage take, construct `createCapture(report, {devices, Recorder, storage: {reviewSnapshot: true}})`, then call `preview(...)` and `record(true)`. The existing storage options can also be supplied. The opt-in defaults to off.

While that exact capture instance is actively recording to storage, `await capture.snapshot({signal})` requests an independent MP4 Blob containing the acknowledged initial prefix, or `null` if no prefix is available yet. The prefix is bounded by the storage implementation (up to eight acknowledged chunks and 8 MiB); it is not a rolling window or a promise of a specific duration. Release references and any object URLs when finished. The request does not stop or replace the preview stream. Only one request may be pending per capture.

An unavailable or concurrent request rejects. An aborted signal, Stop, cancellation, recorder error, or replacement of the take cancels an outstanding request with `AbortError`. A storage failure or timeout can also reject. A result is valid only for the active take; callers should discard it when their own view is no longer current. The API does not select or save the result.

Verification: `node --test tests/capture-snapshot-wiring.test.mjs tests/capture-store-caller.test.mjs tests/capture-store-snapshot.test.mjs` uses mock storage receipts and generated media. The new capture wiring still needs testing in actual desktop Chrome and WebKit; the lead has separately verified the underlying storage snapshot in those browsers.
