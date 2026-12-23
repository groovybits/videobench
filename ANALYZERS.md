# Choose your measurements

**GroovyVideoBench · Fueled by Groovy Super Intelligence (GSI 🇺🇸)**

Open **Analyzers**. Try “check audio sync and packet errors, skip VMAF”. Choose **Suggest settings**, read the four switches, then choose **Apply** or set them yourself. This first guide recognizes keywords locally. It never sends instructions to an encoder, a social account or a remote model. Check the proposed switches before applying them.

| Switch | What it reads | When it works |
| --- | --- | --- |
| Transport stream | Original packets, program tables and clocks | On by default for TS recordings. Uncheck to cancel or skip a scan. **Scan A** and **Scan B** still work. |
| Audio and A/V drift | Available rendered soundtracks | Optional after Inspect or Compare on local files. Each track can take its playing time. Use **Audio** to cancel. Drift requires matching pictures and distinct shared sound. |
| VMAF | Matched pictures from two completed local files | Optional after Compare. The [scoring profile](NATIVE-VMAF.md) applies to the full files. No live VMAF. |
| GSI 🇺🇸 transport hints | Error counts by position in the recording | Optional. A [small model](tools/transport-ai/README.md) can flag clustered, recurring or distributed errors. It cannot diagnose the network. |

The **Report** links to the available readings. Select **What should I check?** for plain-language notes. With two or more observations, an optional installed browser language model can suggest which one to read first. Only an existing note can be selected. No language model is downloaded. The standard order remains available on every supported browser. [Compare local selectors](tools/transport-ai/explain/README.md) on generated questions.

## Inspect a recording

1. Choose **MPEG-TS**. Select a program and inspect the PAT, PMT, PCR and elementary PIDs. Select a PID to graph its share of packets. Continuity counter errors (CC) and transport error indicators (TEI) cover the recording. The displayed bitrate uses the identified uninterrupted PCR interval. Missing timestamps mean no measured rate.
2. In the Mac app, use **Choose file** to decode a compatible TS and inspect the pictures. A browser packet scan by itself has no decoded pictures. On decoded recordings go to **Picture → Filmstrip**. Each 10-second window uses a retained sample with its actual time. Empty windows are skipped. Only six thumbnails per deck are drawn at once.
3. Check the pictures surrounding a scene cue. Sampled changes can suggest a cut or a flash. A missing match alone cannot establish an edit or a commercial. The signals CSV includes the cue. These observations never change the accepted pairs.

## Capture a bounded sample

Use the native [UDP multicast and RTP sampler](tools/transport-iat/README.md) or [HLS, RTSP and SRT helper](tools/live-sample/README.md). Select the resulting recording for analysis. These are opt-in command-line tools. The hosted page cannot join a multicast group or capture an interface.

Inter-arrival time (IAT) is measured once per received datagram per flow. Socket timestamps include scheduling delays. PCR spacing tracks the coded clock inside the transport stream. Bytes read from a plain TS file do not reconstruct network timing. The [Rust capture probe](https://github.com/groovybits/rscap) is a reference for the planned capture-time adapter. No pcap listener starts with the bench.

## Reproduce the controls

Run the following from a checkout with the browser test dependencies and FFmpeg available.

```sh
node tests/packet-meter.mjs
node tests/quality/scene-review.mjs
node tests/quality/transport-ai.mjs
node tests/ui/packet-meter.cjs
node tests/ui/vmaf-after-compare.cjs
node tests/ui/analyzers.cjs
```

The browser uses WebGPU if available, with WebAssembly on the CPU as the fallback. The separate Candle tool supports CPU, optional Metal and an unverified CUDA build option. The tests use generated data. They check behavior and numerical agreement. They cannot establish real-world model accuracy or guarantee a particular device will accelerate inference.
