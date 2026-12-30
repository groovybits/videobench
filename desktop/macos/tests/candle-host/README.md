# Standalone Mac Candle boundary

The optional native runner is separate from the browser worker. The Mac registers `window.webkit.messageHandlers.videoBenchCandle` only in a player window with the bundled executable present. Only the top-level local player document can use it. The URL can include a fragment. Tools, other pages and frames are excluded.

## Models contract

Use `await window.webkit.messageHandlers.videoBenchCandle.postMessage(request)`. Keep the measured answer visible before, during and after a request. Hide the native choice if the handler is absent.

| Request | Response |
| --- | --- |
| `{op:"select"}` after explicit opt-in | Two native pickers for GGUF and tokenizer JSON. Success returns `{status:"selected",model:"qwen-15"}` or model `qwen-05`. File locations stay native. Selecting again revokes the previous pair. |
| `{op:"ask",id,tape,revision,question,measurements}` | `{status,id,measurements,suggestion?}`. Only `complete` includes a suggestion. Treat it as plain text only. |
| `{op:"cancel",id,reason}` | `{status:"cancelled",id}`. A stale ID cannot stop a newer question. Use `encoding`, `capture` or `cancel`. |
| `{op:"clear"}` | Stops the request, revokes the selection and returns `{status:"cleared"}`. Send when disabling local checks. |

A generated example request for Tape B follows.

```js
const request = {
    op: "ask", id: "b-1", tape: "b", revision: 1,
    question: "What should I check next on this transport stream?",
    measurements: {packets: 297, continuity_errors: 2, transport_errors: 3}
};
```

Use a unique nonempty string ID up to 128 UTF-8 bytes, tape a or b, a nonnegative integer revision and a nonempty question up to 1024 UTF-8 bytes. Resolve the operator's wording in the player. Only the three counts and the fixed next-check question reach the runner. Use a new revision whenever the scan or take changes. Cancel before starting web-only ENC or capture, switching decks or changing the revision. Ignore stale replies even if the ID matches. Never apply model output to measurements or media operations. Retain the original reading on busy, unavailable, cancelled, invalid or rejected calls.

The Mac observes native encoder, recording, tuner and deck changes. Navigation, a terminated web process and window disposal revoke selection. A window owns one session. A new ask cancels the previous one.

## Availability and tests

The app needs a local executable at `Contents/Helpers/videobench-candle` with valid signatures and the same signing team as the app. No helper or model is packaged by this change. The adapter accepts reviewed [1.5B](https://github.com/groovybits/videobench/pull/251#issuecomment-8230878467) and [0.5B](https://github.com/groovybits/videobench/blob/09af1b4a466da538e991cc279aeb6114b4cf21c3/lab/videobench/candle-web.js#L7-L12) Q4_K_M pairs and checks size and SHA-256 at selection and before launch. The [runner](https://github.com/groovybits/videobench/pull/251) has a 90-second host deadline and an 8 KiB output limit. Suggestions are limited to one line and 768 UTF-8 bytes.

Run `sh desktop/macos/tests/candle-host/check.sh` from the root. Only the controlled test enables CANDLE_HOST_TEST with its substitute process and generated pair. It covers message handling, media priority, counter integrity, text limits and discarded replies. Signed packaging, picker interaction and Models UI require a separate app check.
