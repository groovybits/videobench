# Draft recording prefix preview

`previewPrefix(snapshot, { signal, destination })` reads a committed Blob snapshot and writes its verified fMP4 prefix to a separate temporary File System Access file handle, returning its File. The caller must create a new destination distinct from the recording, own its cleanup, and pass an AbortSignal. The writer is never contacted. No app integration is implied.

The snapshot must remain readable throughout extraction; some storage APIs invalidate File snapshots when their source changes. Such failures propagate, and the caller must obtain another stable committed snapshot. A failed or cancelled copy aborts its writable; cancellation after close can leave a completed temporary file for caller cleanup. Do not reuse the recording as destination.

Only the draft parser's narrow fMP4 dialect is accepted. It checks structure and sample ranges, not codec integrity or browser codec support. It requires a complete initial fragment and excludes an incomplete tail. Snapshots are capped at 64 MiB, individual metadata boxes at 1 MiB, total metadata at 8 MiB, and copy buffers at 1 MiB. This is a prefix from the beginning, not a time-selected window.

Verification: `node tools/live-sample/test-preview-prefix.mjs` generates audio/video, extracts a prefix while the recording is open, grows the recording before closing it, and decodes both tracks with ffmpeg. `node tests/fragment-prefix.mjs` checks the existing parser. These tests use Node's disk-backed Blob and a file-handle adapter; browser File System Access, actual browser playback, and concurrent snapshot invalidation remain untested. Next: run a generated-media browser test in the target browser with a truly stable storage snapshot and exercise playback and cancellation during active writes.
