# Standalone Mac Candle boundary

The optional native runner is separate from the browser worker. The Mac registers `window.webkit.messageHandlers.videoBenchCandle` only in a player window with the bundled executable present. Only the top-level local player document can use it. The URL can include a fragment. Tools, other pages and frames are excluded.

## Models contract

Use `await window.webkit.messageHandlers.videoBenchCandle.postMessage(request)`. Keep the measured answer visible before, during and after a request. Hide the native choice if the handler is absent.

| Request | Response |
| --- | --- |
| `{op:"select"}` after explicit opt-in | Two native pickers for GGUF and tokenizer JSON. Success returns `{status:"selected",model:"qwen-15"}` or model `qwen-05`. File locations stay native. Selecting again revokes the previous pair. |
| `{op:"ask",id,tape,revision,question,measurements}` | `{status,id,measurements,suggestion?}`. Only `complete` includes a suggestion. Treat it as plain text only. |
| `{op:"explain",id,tape,revision,question,scope,facts}` | `{status,id,suggestion}` on completion. Busy, cancelled and unavailable replies contain only status and ID. Malformed requests return `{status:"invalid"}`. |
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

For both request types, include a unique nonempty string ID up to 128 UTF-8 bytes, tape a or b, and a nonnegative integer revision. For `ask`, supply a nonempty question up to 1024 UTF-8 bytes. Resolve the operator's wording in the player. Only the three counts and the fixed next-check question reach the runner.

For `explain`, send a single question with a snapshot built from the current report. For example, this request asks about a missing measurement.

```js
const report = {
    op: "explain", id: "b-2", tape: "b", revision: 1,
    question: "What was the jitter?",
    scope: "Generated transport report",
    facts: "Packets: 297\nContinuity errors: 2\nTransport errors: 3\nAudio peak: -1.5 dB\nJitter: unavailable"
}
```

Only `question`, `scope` and `facts` reach the report runner. Keep file names, paths, media, links, commands, markup and previous messages out of the request. The question is one line up to 512 ASCII bytes with English letters, digits, spaces and limited punctuation. Scope and labels are up to 80 ASCII bytes each. Include a letter in each question, scope and label. Supply 1–24 LF-separated rows totaling at most 2,048 bytes. Give each metric a unique label, a colon and space, then a signed or unsigned decimal with an optional unit, or `unavailable`. Units follow a space. See [the native validator](../../Sources/CandleHost.swift) for the accepted units and characters.

Use a new revision whenever the scan or take changes. Cancel before starting web-only ENC or capture, switching decks or changing the revision. Ignore stale replies even if the ID matches. Never apply model output to measurements or media operations. Retain the original reading on busy, unavailable, cancelled, invalid or rejected calls.

The Mac observes native encoder, recording, tuner and deck changes. Navigation, a terminated web process and window disposal revoke selection. A window owns one session. A new question cancels the previous one.

## Availability and tests

The app needs a local executable at `Contents/Helpers/videobench-candle` with valid signatures and the same signing team as the app. No helper or model is packaged by this change. The adapter accepts reviewed [1.5B](https://github.com/groovybits/videobench/pull/251#issuecomment-8230878467) and [0.5B](https://github.com/groovybits/videobench/blob/09af1b4a466da538e991cc279aeb6114b4cf21c3/lab/videobench/candle-web.js#L7-L12) Q4_K_M pairs and checks size and SHA-256 at selection and before launch. The [runner](https://github.com/groovybits/videobench/pull/251) has a 90-second host deadline and an 8 KiB output limit. Suggestions are limited to one line and 768 UTF-8 bytes.

Run `sh desktop/macos/tests/candle-host/check.sh` from the root. Only the controlled test enables CANDLE_HOST_TEST with its substitute process and generated pair. It covers message handling, media priority, counter integrity, text limits and discarded replies. The [report checks](ReportChecks.swift) compare three requests on one generated report and verify exact child inputs, malformed request rejection and cancellation during decoding. The controlled process supplies fixed answers. Real model quality, signed packaging, picker interaction and Models UI require separate checks.
