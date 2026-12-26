# Perceptual Studio · Engineering runbooks

> **Archive · Suite 0.7** · For Perception Studio 1.0, start with the [operator guide](manual.md), [current installation steps](../../INSTALL.md) or [release roadmap](../../ROADMAP.md).

[Ensomnia Labs](https://ensomnia.net/lab/) · [Manuals](https://ensomnia.net/lab/manuals/)

## 01   Install and check a build

Use a clean checkout of the suite tag. Preserve the previous app, library and configuration before changing any installed version.

### Prepare the environment

Start at the VideoBench repository root. Use the pinned manifest to identify compatible components. Choose the hosted player, the local container or the Mac app. The container example needs Docker Compose and an available loopback port.

### Check versions and start locally

Compare the reported revisions with suite.json. Stop on an unexpected revision.

```sh
python3 -IB tools/suite.py --list
```

```sh
docker compose -f compose.registry.yaml up -d
```
Open http://127.0.0.1:8080/ and run the Quick test card. Expect 23 matched pairs.

### Build from the tagged sources

Use the Mac guide for the two pinned archives and build prerequisites. Run the first command on macOS. Run the second from the FrameAlign checkout with Rust installed.

```sh
python3 desktop/macos/build.py
```

```sh
cargo build --locked --release
```

### Verify native integration

Check the patched executable for framealign, phalign, audioalign and avalign. Compare the CLI and Rust filter using the same prepared pictures and settings. The graph helper alone cannot register filters.

```sh
ffmpeg -hide_banner -filters
```

### Recover

If a smoke test fails, retain logs and manifests. Stop only the test stack started above. Return to the saved version and reopen a copied tape. Keep the failed build for diagnosis.

```sh
docker compose -f compose.registry.yaml down
```

[Install](https://github.com/groovybits/videobench/blob/suite-v0.7.0/INSTALL.md)
[Mac build](https://github.com/groovybits/videobench/blob/suite-v0.7.0/desktop/macos/README.md)
[Suite pins](https://github.com/groovybits/videobench/blob/suite-v0.7.0/suite.json)
[Filter build](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.7.0)

## 02   Diagnose a mismatch

Use the same short excerpt on both paths. Keep the original source files unchanged and log each tool version.

### Collect a reproducible case

Record file digests, input order, selected program, video and audio PIDs, trim points, presentation times, rates, field order and pixel format. Export the original pair map. Confirm both decoders reached the suspect interval.

### Locate the first disagreement

Compare the last confirmed pair before the discrepancy and the first distinct pictures after it. Check repeats, cuts and frame-rate conversion. Determine whether decoding skipped the picture or the matcher rejected it. Preserve the reason and confidence for each side.

### Check the paths independently

Compare Rust CLI and the FFmpeg framealign filter on equivalent pictures. Use cli_defaults=1 where appropriate. Run both orders. The C phalign filter is a separate algorithm. Use position mode only when independent evidence proves one-to-one correspondence.

### Check timing and transport

Compare picture clocks and audio events. Inspect the original multiplex for PID continuity and PCR spacing. Use a receiver log for arrival intervals. If only a file survives, mark network timing unavailable. A shared timestamp alone cannot establish cause.

### Pass or hold

Report confirmed, likely, missing, wrong and duplicate positions separately. Hold a parity claim if the confirmed IDs diverge. Retest against a fixed known map and unrelated footage. Keep private clips, file paths and raw logs out of public issue reports.

[FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.7.0)
[Matcher](https://github.com/groovybits/videobench/blob/suite-v0.7.0/matcher/README.md)
[Receiver timing](https://github.com/groovybits/videobench/blob/suite-v0.7.0/tools/transport-iat/README.md)
[Tests](https://github.com/groovybits/videobench/blob/suite-v0.7.0/RELEASE.md)

## 03   Recover an encode queue

Use one trusted host with Python, FFmpeg, FFprobe and SQLite. Keep the queue on local storage and start with a new directory.

### Initialize once

Prepare recordings/master.mp4 and recordings/sweep.json using the installation example. Check disk space, approved storage and encoder availability. Run from VideoBench.

```sh
python3 -IB tools/variant-queue.py capabilities
```

```sh
python3 -IB tools/variant-queue.py init run recordings/master.mp4 recordings/sweep.json
```

### Run two workers

Start each worker in its own terminal at the same root. Use a third to inspect progress.

```sh
python3 -IB tools/variant-queue.py worker run --name first
```

```sh
python3 -IB tools/variant-queue.py worker run --name second
```

```sh
python3 -IB tools/variant-queue.py status run --verify
```

### Recover an interruption

Read the error, stage and lease expiry. Restart a stopped worker against the same queue. Let it reclaim an expired job. For a failed or cancelled variant, substitute its actual ID below and restart a worker if both exited. Leave completed variants intact.

```sh
python3 -IB tools/variant-queue.py retry run --variant VB02
```

### Verify and export

Require verified results and one finished job per intended variant. Export to a new folder. Keep the receipt digest separately. Substitute that digest for PIN in the verification step.

```sh
python3 -IB tools/queue-tape.py export run take-01
```

```sh
python3 -IB tools/queue-tape.py verify take-01 --sha256 "$PIN"
```

### Stop condition

Stop on a changed master, inconsistent digest or missing output. Preserve the queue and logs. Reopen the verified export in TapeDeck before retiring the working copy.

[Example recipe](https://github.com/groovybits/videobench/blob/suite-v0.7.0/INSTALL.md#test-a-recorded-program-on-two-workers)
[Queue recovery](https://github.com/groovybits/videobench/blob/suite-v0.7.0/tools/VARIANT-QUEUE.md)
[Tape export](https://github.com/groovybits/videobench/blob/suite-v0.7.0/tools/QUEUE-TAPE.md)

## 04   Restore and verify a library

Use a disposable destination and a known backup. Keep the original library, export receipts and outlet decisions intact throughout the test.

### Choose the matching restore path

Reopen browser tapes in the original site profile. For Mac, copy the complete saved tape directory and open it locally. For a worker export, keep Tape.json, Queue.json, sweep.json and the media together. Retain Review.json when present.

### Check a native restore

Use the storage guide to configure a private test endpoint. The example assumes STUDIO and TAPE_ID identify the test root and saved tape, and studio/experiments is its existing backup location. Verify these values first. Use a fresh destination.

```sh
tapedeck restore "$STUDIO/restored" "$TAPE_ID" studio/experiments
```

```sh
tapedeck verify "$STUDIO/restored" "$TAPE_ID"
```

### Verify the experiment

Compare digests with the original receipt. Reopen the master and both encodes. Check program and PID, first and last frames, the selected pair, gaps, recipe, graph, ratings, audio and VMAF. An absent preview and zero scored pairs are separate states.

### Restore decisions separately

Reimport the source relationship and outlet records from independent exports. Check the exact tape ID, variant, decision and outlet. Broadcast, live, catch-up and on-demand decisions differ. A stored decision alone cannot enforce playback rights.

### Rollback

Hold delivery if any record disagrees. Keep the restored copy isolated, resume from the unchanged source and investigate. Record the failed digest or missing field privately. Never substitute a newer encode under the original identity.

[Storage](https://github.com/groovybits/tapedeck/blob/suite-v0.7.0/docs/native-storage.md)
[Program restore](https://github.com/groovybits/tapedeck/blob/suite-v0.7.0/docs/recover-program.md)
[Rights](https://github.com/groovybits/tapedeck/blob/suite-v0.7.0/docs/rights.md)
[Saved reviews](https://github.com/groovybits/tapedeck/blob/suite-v0.7.0/docs/reviews.md)

## 05   Rehearse before 1.0.0

Planned acceptance exercise for 0.8.0 through 1.0.0. Use isolated test destinations and synthetic media. These are future checks.

### Define the test before starting

Name the operator, build, load, duration, recovery target and evidence folder. Use a master with known picture IDs, a timed sound cue, captions and an ad marker. Prepare a primary and standby feed. Keep external publishing disabled.

### 0.8.0   Capture and delivery

Deny permission, switch devices and stop screen capture. Verify track release. Run a selected service to TS and adaptive HLS. Check rendition switches, audio and caption timing, SCTE-35, metadata, clocks and the return conversion. Record every loss.

### 0.9.0   Rehearse a schedule

Schedule preroll, premiere, break, slate, live return and expiry with a time zone. Restrict an online segment. Verify the broadcast continues. Lose a worker and one feed, then restart the scheduler. Compare both recordings against the expected schedule and as-run log.

### 1.0.0   Check access and recovery

Test a new viewer, renewal, a revoked grant and an old link. Check that restricted segments stay inaccessible. Restore the library and verify no duplicate events. Ask a new user to export and reopen a comparison without coaching.

### Decision record

Record actual duration, peak load, dropped service, maximum drift, recovery time, evidence owner and pass or hold. Stop on leakage, unexplained loss, broken restore or duplicate events. Restore the previous known build and repeat the failed case before sign-off.

[Roadmap](https://ensomnia.net/lab/roadmap/)
[Release checks](https://github.com/groovybits/videobench/blob/suite-v0.7.0/RELEASE.md)
[Encoding targets](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ENCODER-PLAN.md)
[Source plan](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ROADMAP.md)
