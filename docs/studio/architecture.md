# Perceptual Studio architecture and roadmap

> **Archive · Suite 0.7** · For Perception Studio 1.0, start with the [operator guide](manual.md), [current installation steps](../../INSTALL.md) or [release roadmap](../../ROADMAP.md).

[Website](https://ensomnia.net/lab/) · [Manuals](https://ensomnia.net/lab/manuals/)

## Platform map

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/README.md)


### Perceptual Studio

Inside the studio, VideoBench brings the recordings together. FrameAlign finds the same moment in each one.
Light, sound, context.
A creator can compare two encodes today. The roadmap extends
that work to broadcast and streaming from one approved cut.

### VideoBench   /   Workspace

Load two decks, make a copy, compare pictures and sound,
inspect packets and review the findings.

### FrameAlign   /   Core technology

Map the reference to the candidate. Keep confirmed pairs,
uncertain pictures and gaps distinct.

### TapeDeck   /   Library

Keep the media and settings with the review so the next
session can return to the same picture.

### 0.7.0

Replay saved work

### 0.8.0

Capture and deliver

### 0.9.0

Rehearse playout

### 1.0.0

Prove recovery
Ensomnia Labs   /   Architecture and roadmap    •    Pages 2–6 cover the tools. Pages 7–12 trace the release goals and proposed work.

## Feature guide

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ANALYZERS.md)


### Inside VideoBench

Use a single recording for inspection or load a reference and a candidate for a matched comparison.

### Decks and test signals

Open files or saved tapes in A and B.
Scrub, step or drag the wipe divider.
Choose which deck to hear independently.
Try the gap and audio delay examples.
On Mac, use both tuners to monitor live
sources and retain completed samples.

### Picture and timing

Choose analyzers and inspect a difference.
Follow the cursor through both clocks,
waveform, vectorscope and zoomable graphs.
Check cadence, crop, scaling and color.
For offline VMAF, retain model, working
size, pair coverage and file identity.

### Audio and transport

Review levels, waveforms, offset and drift.
A sync estimate needs shared sound.
Inspect program tables, PID traffic, clock
spacing and continuity errors.
A browser multiplex preview can be silent
even if the export carries compatible AAC.

### Encoding experiments

Make a local H.264 MP4 in deck B. Test
bitrate and size on the same excerpt.
Use native jobs for one to six variants.
Compare requested and observed settings.
Keep the original recording for a different
program selection or another packet scan.

### Ratings and reports

Rate a copy or compare encodes blind.
Collect file replies and group averages.
Save CSV, JSON or a printable report.
Reopen a selected pair and its metric.
Use the sharing page for a clock chart,
draft caption or optional metrics link.

### Optional assistance

Search notes with TinyBERT. Inspect
clusters of packet errors. Use a built-in
writer, Apple Writing Tools where available,
or a paired Ollama model.
External review requires opt-in. Check any
explanation against measured evidence.
Feature availability varies by platform and media format. See ensomnia.net/lab/features/ and the source guides ANALYZERS.md and SIGNALS.md.

## System overview

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/suite.json)


### VideoBench and FrameAlign

VideoBench runs the comparison. FrameAlign identifies corresponding pictures. TapeDeck saves the experiment for review.

### 01    MEDIA


### 02    PLAYER


### 03    ANALYSIS


### 04    REVIEW


### A   /   Reference

Master recording
or selected program

### B   /   Candidate

Existing copy or a new
encode made from A

### Transport stream

Original MPEG-TS file
or a sample captured
from a live feed

### VideoBench

Two decks and a wipe viewer
share a playback cursor.
Choose a program, set the
range and monitor A or B.
Browser
JavaScript and Web Workers
Mac
Swift hosts the same player
in a WebKit window.
Optional encode jobs can
produce a new B for review.

### FrameAlign

Match decoded pictures.
Return ordered A/B pairs
and mark gaps on either side.

### Audio and sync

Inspect levels, timing offsets
and drift independently.

### Packet analysis

Inspect PIDs, continuity and
PCR spacing in the original
transport stream.

### Picture quality

Inspect paired pictures.
Run VMAF on completed
files and check coverage.

### Review and report

Follow a finding in the
viewer, scopes and graphs.
Save CSV or JSON, or print
the comparison report.
Optional local models help
rank or explain findings.

### TapeDeck

Save media, cues, recipes and results on the browser shelf or in a Mac tape folder.
Source snapshot   /   VideoBench 0.7.0  ·  743ec1ba   /   Suite 0.7.0   /   Arrows show the main flow of data. Each analysis can run separately.

## Picture matching

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/matcher/README.md)


### How FrameAlign chooses a pair

The matcher compares picture content in sequence. A missing or ambiguous match can shift the frame numbers on the two decks.

### 01   Decode

Prepare both picture series
in display order. Keep the
index for each side.

### 02   Fingerprint

Reduce each picture to a
small signature using image
hashes and luma detail.

### 03   Track

Check candidate matches in
both directions. Keep pairs
in order and reject conflicts.

### 04   Return the map

Record paired indices and
distance. Leave unresolved
pictures unpaired.

### EXAMPLE    /    ONE UNPAIRED REFERENCE PICTURE


### A   Master


### B   Encode


### A0


### A1


### A2


### A3


### A4


### A5


### B0


### B1


### B2


### B3


### B4


### Gap


### Why B2 goes with A3

In this example, B lacks the picture at A2.
Matching by index would compare A2 with B2
and misalign the rest of the clip.
The map keeps five pairs. A2 gets no score.
A real gap alone cannot prove a dropped frame.

### Browser   /   WebAssembly

A worker passes three 32 × 32 planes per picture to the Rust matcher.
It can retry a qualifying gap using the same thumbnails. A picture
missed during capture is absent from the matcher’s input.

### Native   /   CLI and FFmpeg

Optional regional recovery reads extra YUV picture data to check
local detail, including areas above overlays. Compare the actual pair
lists before interpreting differences between quality scores.
Implementation   /   matcher/web.rs  ·  align.rs  ·  regional.rs  ·  NATIVE-VMAF.md     /     The example uses zero-based indices and illustrative data.

## Build and deployment

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/INSTALL.md)


### From source repositories to running tools

The suite manifest pins the components. The player has its own maintenance version and a recorded source revision for its browser matcher.

### SOURCE   /   GROOVYBITS


### BUILD


### RUNTIME


### VideoBench

videobench  ·  743ec1ba
matcher  ·  566e44d1

### Web player and workers

matcher/build.sh compiles Rust to WebAssembly.
Ship JS, CSS, decoder.wasm and vmaf.wasm.

### Browser

Serve over HTTPS or localhost. WebCodecs
or local FFmpeg decodes supported files.

### Mac desktop

videobench  ·  desktop/macos
Build 23.0

### Swift, AppKit and WebKit

python3 desktop/macos/build.py packages
the shared player and native integrations.

### VideoBench.app

Native file access, capture and folder tapes.
Matched VMAF uses native analysis tools.

### FrameAlign

framealign  ·  566e44d1
Rust crate 0.7.0

### Rust library and executable

Cargo builds the library and CLI. The native
bridge exposes Rust matching to FFmpeg.

### Native analysis

The CLI writes a pair map. Native scoring
uses FFmpeg and libvmaf for matched pairs.

### FFmpeg PHAlign

ffmpeg-phalign  ·  4bcbfe05
Rust crate 0.7.0

### Patched FFmpeg

build-bridge.sh links the Rust matcher. The
Rust graph helper alone cannot run filters.

### Filter graph

framealign uses Rust. phalign uses C.
audioalign and avalign handle sync.

### TapeDeck

tapedeck  ·  4938e629
suite.json key   /   gallery

### Separate Rust CLI

Cargo builds the library tool. Import files or
worker exports, then verify saved media.

### Private media library

Optional MinIO or S3 backup. Browser and
Mac stores stay separate from the CLI.
Verification   /   Check suite.json pins, run matcher parity tests, compare CLI and filter maps on identical inputs, then test browser and Mac tape round trips.

## Optional workflows

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/tools/VARIANT-QUEUE.md)


### From a live feed to a repeatable encode test

These tools run separately from ordinary browser playback. The example follows one recorded program through two encoder settings.

### 01    CAPTURE AND PREPARE A MASTER


### Live source

UDP or RTP for arrival timing.
Other sample inputs include
SRT, HLS and RTSP.

### Capture job

Record a bounded sample.
Keep the original TS and any
receiver timing report.

### Inspect the multiplex

Choose a service and video
PID. Inspect packet errors
before extracting the video.

### Prepare deck A

Remux selected video to a
self-contained MP4 master.
Keep the TS for later checks.

### 02    ENCODE AND COMPARE ON ONE HOST


### Master and recipe

Use the same master for
each job. Change one setting,
such as target bitrate.

### Local queue

Python and SQLite store one
job per variant. Workers claim
jobs on the same machine.

### FFmpeg workers

Encode both variants and
inspect each output. Keep
the recipe with the files.

### Reopen in VideoBench

Compare A against each B.
Check pair coverage before
comparing VMAF scores.

### 03    OPTIONAL REVIEW AND STORAGE


### Timing evidence

Packet arrival intervals describe the receiver.
PCR spacing describes the stream clock.
Keep those measurements separate.

### Assisted review

Local ranking or a paired Ollama model can
highlight findings. Check explanations against
the original pictures and measurements.

### Replay and backup

Export the worker results to TapeDeck. Keep
the master, variants and cues together. Verify
the library before an optional backup.
Source guide   /   INSTALL.md  ·  tools/transport-iat  ·  tools/VARIANT-QUEUE.md  ·  tools/PAIRED-NOTES.md  ·  tools/QUEUE-TAPE.md

## 0.7.0   /   Saved work

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/tools/QUEUE-TAPE.md)


### What survives a restart?

The 0.7.0 workflow starts with one master and two encodes. A reviewer should be able to reopen either result in a fresh library.

### 01   Identify the cut

Retain the source, selected program and
audio and video PIDs. Record each revision,
file digest, time range and recipe.
For delivery, distinguish the title, episode,
approved cut and each rendition. Keep
outlet decisions with the correct version.

### 02   Restore the review

Return to a frame and metric. Recover both
clocks, gaps, picture data, packet graphs,
sound levels, drift and personal ratings.
Label excerpt and full-file scores separately.
A missing preview can coexist with a saved
full-file measurement.

### 03   Repeat the encode

Select a preset and review advanced
options. Identify the local or worker encoder
and its supported formats.
Run the same recipe through the interface,
CLI or queue where supported. Verify the
file against the requested settings.

### 04   Recover the library

Interrupt one of two local workers. Resume
and import both completed variants into
an empty test library. Check media identity.
Preserve source links and outlet decisions
in separate exports. Verify each after the
restore before trusting the result.

### 05   Check correspondence

After 0.7.0, target every expected pair on
fixed maps with zero wrong pairs and no
loss of previously correct pairs. Test Rust
and FFmpeg in both input orders.
Count likely, missed and duplicate pairs
separately. Preserve edits and true gaps.

### 06   Check the release

Use one suite manifest to check pinned
source, Rust crates, Homebrew, containers,
web downloads and the Mac app.
A successful restore proves a workflow.
Frame accuracy needs independent maps.
The fixed-map goal remains a target.
Tagged baseline   /   suite-v0.7.0    •    Read the release checklist in RELEASE.md and the restoration steps in tools/QUEUE-TAPE.md.

## 0.8.0   /   Planned

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ENCODER-PLAN.md)


### Capture and delivery targets

Some controls already exist. The 0.8.0 goal is to check the complete path on each supported build and explain every conversion.

### Capture on either deck

Offer front and rear phone cameras,
webcams, screen, window and tab capture.
Select microphone or system audio where
available. Ask for permission at use.
Handle denial and device changes. Release
tracks on stop and save a local sample.

### Time and picture

Select program, track, trim and time base.
Check variable and rational rates, timecode,
field order, crop, aspect and scaling to 4K.
Preserve or describe changes to chroma,
bit depth, range, primaries, transfer and
HDR metadata. Track repeats and drops.

### Encoder settings

Detect software and hardware capabilities.
Check MPEG-2, AVC, HEVC, ProRes, AV1
and VP9 where supported.
Validate quality, bitrate, GOP, B-frames,
lookahead, buffer, latency and keyframes.
Reject incompatible settings before work.

### Audio and ancillary data

Choose language, role, sample rate, layout,
delay and loudness. Copy or convert AAC,
AC-3, E-AC-3, Opus or PCM as supported.
Track captions, subtitles, tags, chapters,
SCTE-35 cues, SEI and service identifiers.
Show which data the output loses.

### Files and streams

Target MP4, MOV, MXF, Matroska, WebM
and transport streams. Build adaptive HLS
with TS or fragmented MP4 segments.
Validate DASH and CMAF where available.
Keep services distinct across SPTS, MPTS
and HLS conversions in both directions.

### Read back the result

Probe the output. Decode to the final frame.
Check timestamps, A/V sync, boundaries,
selected program and caption alignment.
Switch HLS renditions while monitoring TS.
Recover outputs independently. Compare
completed recordings with offline VMAF.
Planned coverage   /   ENCODER-PLAN.md    •    The selected codec, container, device and installed build determine available controls.

## 0.9.0   /   Private rehearsal

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ROADMAP.md)


### One approved cut, independent outputs

Example schedule in station local time. The license excludes one online segment. The broadcast can continue while the stream substitutes a slate.

### Private library

Masters and draft cuts
stay outside delivery.

### Approved revision

Bind renditions, tracks,
captions and artwork.

### Schedule and rights

Check region, viewer,
outlet and time zone.

### As-run evidence

Compare recordings with
the planned event log.

### Broadcast


### 20:00    START


### Station premiere


### 20:30    RESTRICTION


### Licensed segment


### 21:00    RELEASE


### Live return


### Live stream


### Adaptive HLS


### Replacement slate


### Resume program


### On demand


### Hold until release


### Check catch-up rights


### Open eligible episode


### Rehearsal checks

Exercise preroll, station breaks, spots, repeats, corrections and expiry. Fail a primary feed, worker or disk, then restart the scheduler.
Verify the standby feed, captions, alarm times and recorded cuts. Check the unaffected destination and look for duplicate events.
Roadmap scenario   /   Isolated destinations only. The 1.0.0 test adds sustained load, origin access checks and an independent restore.

## Sharing   /   Roadmap

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ROADMAP.md)


### What can a recipient see?

A chart can travel without the footage. Exact picture replay needs permission for the specific media revision.

### Available   /   CSV

Read a matched-pair CSV locally. Export a timing chart and an editable draft.
A metrics link carries numbers and warnings. A media link has separate access rules.

### 0.7.0   /   Save

Keep the excerpt, frame IDs, clocks, recipe, model, working size and gaps.
Identify the revisions and distinguish the excerpt from a whole-file result.

### 0.8.0   /   Render

Plan a labeled wipe, split view or alternating clip. Preview portrait, square or landscape.
Check captions, loudness, credit and crop. Export locally and review the draft.

### 0.9.0   /   Rehearse

Preview the audience and test expiry, cancellation and revocation on a private link.
Inspect a metrics-only copy for media, private notes, locations, keys and file hashes.

### 1.0.0   /   Verify

Open the same pair in an isolated viewer. Test restricted media and missing pictures.
A new encode must never silently replace the linked revision. Downloads can persist.
Use the original measured inputs to calculate scores. A social platform can recompress a clip. Publishing always requires an explicit decision.

## 1.0.0   /   Acceptance

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/RELEASE.md)


### What would make the studio ready?

These are acceptance tests. Record the configuration, duration, load and observed outcomes before making a production claim.

### A creator finishes unaided

Start with a clean installation. Ask a new
user to import a recording, compare a copy,
export a publish-ready version and reopen
the work without coaching.
Check keyboard access, legibility, labels,
failure messages and permission prompts.

### An operator runs a station

Run primary and standby sources under
sustained load. Exercise UDP, multicast,
RTP, SRT, HLS and RTSP as applicable.
Log measured packet arrivals, PCR, drift,
outages, failovers and recovery time.
Investigate each unexplained loss.

### One path survives failure

Interrupt a destination while both outputs
run. Restart the scheduler and restore the
library. Verify continuity on the other path.
Compare the recording with as-run events.
Require no duplicate events or unauthorized
segments after recovery.

### Access follows the grant

Verify viewer, region, time and outlet at
the origin and again on playback renewal.
Separate viewing from editing, export and
scheduling. Keep credentials private.
Check storage integrity, isolation, resource
limits and independent backups.

### Installations agree

Test fresh install, upgrade and rollback.
Run the fixed regression against all four
pinned projects. Verify tags, crates, both
Linux image architectures and Homebrew.
Inspect Mac, web and download packages.
Document the tested operating limits.

### People can reproduce it

Check all four illustrated READMEs and
quick starts. Confirm wikis, issue forms,
operator instructions, contributor guides
and the shared discussion forum.
Credit upstream work independently. Keep
the default workflow local and free.
Acceptance record   /   Capture expected and actual results, evidence location, owner, unresolved issues and the decision to pass or hold.

## After 1.0.0   /   Proposals

[Source guide](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ROADMAP.md)


### What comes after the readiness tests?

These ideas need a separate decision after 1.0.0. They carry no launch date, hosting commitment or pricing promise.

### A viewer service

Let two viewers see different catalogs under their grants.
Test invitations, groups, watchlists, resume and a guide.
Check release windows, cached playlists, subtitle files
and direct links after a grant expires.

### Distribution choices

Evaluate private CDN delivery, hosting costs and regional needs.
Consider Apple and Android stores, invitations or subscriptions.

### Optional infrastructure

Assess S3 storage, EC2 encoder pools and independent backups.
Measure energy, storage and recovery over long monitoring runs.

### Editorial and analysis tools

Explore non-destructive edits, clip identification and scene markers.
Review model choices, on-device support and private vision analysis.

### Constraints that carry forward

Keep original recordings intact. Keep unpublished cuts private.
Let the operator control every export and external destination.
Source   /   ensomnia.net/lab/roadmap/    •    github.com/groovybits/videobench    •    Artwork from the Ensomnia Labs website.
