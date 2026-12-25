# Perceptual Studio · Operator manual

[Ensomnia Labs](https://ensomnia.net/lab/) · [Manuals](https://ensomnia.net/lab/manuals/)

## Your first comparison

Start with the built-in reel. It demonstrates a known missing sample before you try material whose history you do not know.

### 1   Check the player

Open VideoBench. Choose Test Signals, Quick test card, then Run reel. Open Scopes. The example should produce 23 matched pairs. At pair 10, A reads 1.250 seconds and B reads 1.125 seconds. Open Gaps and step back to inspect the unscored sample.

### 2   Load the recording

Put your original in A. Load a candidate in B, or select Encode, Balanced and Encode to B on a compatible clip. Save an existing comparison before replacing B. For a single recording use Inspect. Record the source name and the range you intend to review.

### 3   Pick the checks

Open Analyzers. Select picture, timing, audio and transport checks as appropriate. Use Analyze if automatic analysis is off. Choose Compare for related clips. Drag the wipe, step a picture and change the monitored deck to hear each version.

### 4   Read the evidence

Open Report. Inspect the largest picture difference and surrounding pairs. Compare both presentation times, match distance and gaps. Use the waveform for levels and the vectorscope for color. A large difference at a cut deserves a check on either side.

### 5   Save before switching

Keep the selected pair, graph and recipe with the review in TapeDeck. Export a report separately. Reopen the same pair and check its clocks before starting another test. If the quick card result differs, record the player version and repeat on the built-in reel.

[Open VideoBench](https://ensomnia.net/lab/videobench/)
[Quick test](https://github.com/groovybits/videobench/blob/suite-v0.7.0/README.md)
[Analyzers](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ANALYZERS.md)
[Signals](https://github.com/groovybits/videobench/blob/suite-v0.7.0/SIGNALS.md)

## Picture quality and sound

FrameAlign identifies corresponding pictures. The quality instrument then measures those pairs. A different pair list can change the result.

### Understand the map

Both decks have their own frame numbers. Confirmed matches remain in order. A likely match is a review aid. Inspect unpaired positions and nearby cuts. Incomplete capture, repeats and ambiguous scenes can all create gaps. Never assign a zero score to a gap.

### Choose the measurement

Use VMAF on compatible completed files. Check the scoring profile, model, color tags, working format, scaling and number of pairs. Keep an HLG diagnostic separate from SDR results. With no pairs, record no score. Open Worst pair to review the underlying pictures.

### Compare two runs fairly

The browser uses small picture samples and an 8-bit working path for scoring. Native tools can examine additional regions and retain higher precision. Replay the same ordered picture IDs to isolate scoring differences. Check both file digests and deck order.

### Investigate sound

Choose a playable soundtrack on each side. Inspect levels and listen before and after a gap. A steady offset differs from drift that grows over time. If the sound lacks distinct shared events, report sync as unresolved. A silent mux preview may still carry exportable AAC.

### Keep opinions separate

Use Ratings for a personal score or a blind comparison. Collect file replies for group averages. Keep these judgments alongside the objective readings. Optional writers can summarize a finding. Verify every claim before sharing and choose any external service explicitly.

[VMAF profiles](https://github.com/groovybits/videobench/blob/suite-v0.7.0/NATIVE-VMAF.md)
[Browser matcher](https://github.com/groovybits/videobench/blob/suite-v0.7.0/matcher/README.md)
[Picture quality](https://github.com/groovybits/videobench/blob/suite-v0.7.0/PICTURE-QUALITY.md)
[Privacy](https://github.com/groovybits/videobench/blob/suite-v0.7.0/SECURITY.md)

## Programs, exports and saved work

A source multiplex, a playable copy and a measurement report answer different questions. Retain each one for later inspection.

### Choose a program

Open MPEG-TS and scan A or B. Select a program, video PID and available audio. Check continuity and PCR spacing around the picture time. Preserve the original transport recording. A remux cannot reconstruct every packet in the source.

### Plan an experiment

Choose a short range with motion and a quiet interval. Under Encode, pick a preset. Check Advanced settings for supported broadcast and streaming controls. Change one value such as bitrate. Record what the chosen encoder accepts and what the output actually contains.

### Choose where to save

Browser users can choose TapeDeck, Save tape and My tapes in the same profile. Mac users can choose Save local tape and Save Copies. Keep the entire folder with Tape.json. For two encodes choose Save both encodes. The Rust library is a separate store.

### Reopen both versions

Open the complete folder or select all export files. Check the source, program, range and tracks. Compare saved reviews. Switch between versions and check that the selected graph, score and recipe change with the tape. Keep the original files outside browser storage.

### Share only the intended evidence

Export CSV for a table or JSON for later review. The Labs sharing page makes a chart and draft from CSV. Review the measurements and any media link separately. An interactive link to an exact restricted frame remains a roadmap goal.

[Experiments](https://github.com/groovybits/videobench/blob/suite-v0.7.0/EXPERIMENTS.md)
[Encoding](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ENCODER-PLAN.md)
[Saved reviews](https://github.com/groovybits/videobench/blob/suite-v0.7.0/tools/QUEUE-TAPE.md)
[Sharing](https://ensomnia.net/lab/share/)
