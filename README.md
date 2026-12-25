# VideoBench

[Perceptual Studio manuals](https://ensomnia.net/lab/manuals/) · [Architecture, runbooks and documentation source](docs/studio/)

Compare a video with an encode or another recording. Find the same scene after a cut, see where quality changes and check whether the sound still lines up.

**[Open VideoBench](https://ensomnia.net/lab/videobench/)** · [See the instruments](https://ensomnia.net/lab/features/) · [Ask a question](https://github.com/groovybits/videobench/discussions/categories/q-a) · [Credits & contributions](https://ensomnia.net/lab/credits/)

[![The Quick test card in VideoBench. The first pair after the gap shows 1.250 seconds on A and 1.125 on B, with waveform and vectorscope on the right.](docs/quick-card.png)](https://ensomnia.net/lab/videobench/)

## Try your first comparison

1. Open **Test Signals → Quick test card → Run reel**. The example comes with the player.
2. Open **Scopes**. You should see **23 matched pairs**. On pair 10, deck A shows 1.250 seconds and B shows 1.125 seconds. B skipped one sample.
3. Check **Gaps** and step back one picture. You can see the unmatched picture on A. It has no quality score.
4. Choose **Report → Save CSV**. Open `videobench-pairs.csv` and check the 23 data rows. Between pairs 9 and 10, `a_sample` jumps from 9 to 11 while `b_sample` advances from 9 to 10.

[Follow the clocks across two graphs](PLAYER.md#follow-a-picture-across-graphs). The [keyboard walkthrough](PLAYER.md#try-a-missing-frame) uses thumbnail navigation added in VideoBench 0.9.1.

For your own test, load the original in A and the copy in B. Or use **Record → Balanced → Record A → B** on a supported clip. Local files are processed on your device. [External review and URL inputs are optional](SECURITY.md).

Open **Advanced settings · Broadcast & streaming** under **Record** for [more presets and delivery formats](ENCODER-PLAN.md#delivery-editor). If B already holds a clip, save any work you want to keep before choosing **Replace B**. Check measurements in **Report** and open **Ratings** to score a copy or compare two encodes blind.

## Choose a way to run it

For the [published 0.9.0 suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.9.0), follow the [installation guide](INSTALL.md). [Downloads](https://ensomnia.net/lab/#downloads) lists the browser player, source archive, container and command-line tools.

On macOS or Linux, use Git and Python 3.11 or newer to try the latest changes on `main`. No Python packages required.

```sh
git clone --depth 1 https://github.com/groovybits/videobench.git && ./videobench/start
```

The [launcher](start) opens [the local bench](http://127.0.0.1:8080/videobench/). If the browser stays closed, open the address printed in the terminal. Keep that terminal open while using VideoBench. Press Ctrl+C to stop. Run `./videobench/start` again to return. On Windows, download and extract the [main branch ZIP](https://github.com/groovybits/videobench/archive/refs/heads/main.zip) and run `py -3 tools/serve.py --open` inside the folder.

The [hosted player](https://ensomnia.net/lab/videobench/) needs no installation.

<details>
<summary>Optional development in GitHub Codespaces · charges may apply</summary>

Check [GitHub usage limits and costs](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces) before starting. You can run the player and share results locally for free.

[Open in GitHub Codespaces](https://codespaces.new/groovybits/videobench?quickstart=1) to edit the source and preview the browser player. Create or rebuild the codespace, then use **Ports → VideoBench (8080) → Open in Browser** if needed. Keep the port private.

</details>

## What do you want to check?

| Question | Start here |
| --- | --- |
| Where did the pictures diverge? | [Find the same scene](PLAYER.md#find-the-same-scene-in-two-recordings) after a break. Move the wipe and step through a gap. |
| Did compression cost detail? | Run offline **VMAF** on compatible files. Open [Graphs](PLAYER.md#follow-a-picture-across-graphs) and compare the score with picture activity. |
| Did the sound shift? | Try **Test Signals → Audio 200 ms late**. Inspect the waveforms and [A/V sync](SIGNALS.md). |
| What is in a broadcast feed? | [Choose a program and inspect PIDs](PLAYER.md#try-a-broadcast-recording). To measure packet arrivals, use a [Mac tuner](desktop/macos/README.md#compare-two-captures) or [local container](HOME.md#capture-a-feed). |
| Which version should I keep? | [Compare two saved reviews](tools/QUEUE-TAPE.md#compare-two-saved-reviews) or [rate two encodes blind](EXPERIMENTS.md#compare-blind), inspect the report and save the experiment in [TapeDeck](https://github.com/groovybits/tapedeck). |
| How can I share a comparison? | [Create a post](https://ensomnia.net/lab/share/) or [send a report and collect ratings](SHARING.md) using local files or a link from your own storage. |
| Can I automate this? | Use [FrameAlign](https://github.com/groovybits/framealign) for a frame map or [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign) to feed a metric. [Install both with Homebrew](https://github.com/groovybits/homebrew-ensomnia). |

## Work with us

[Report a bug](https://github.com/groovybits/videobench/issues/new/choose) · [Project wiki](https://github.com/groovybits/videobench/wiki) · [Help develop the player](CONTRIBUTING.md)

We welcome test cases built from the included signals, clearer first-run instructions and fixes for playback or analysis. Tell us what you tried and what you expected. Please keep private recordings out of public reports.

**Ensomnia Labs · Perception Studio** · [Player changes](CHANGELOG.md) · [Suite 0.9.0](RELEASE.md) · [Roadmap to 1.0](ROADMAP.md#road-to-100)

<details>
<summary>Player guide and technical references</summary>

## Choose a start for each deck

[Set independent start times and analysis length](PLAYER.md#choose-a-start-for-each-deck) or [inspect two unrelated sources](PLAYER.md#get-started).

## Rehearse a handoff

[Check timing between the primary and spare](PLAYER.md#rehearse-a-handoff) on local recordings.

## Verify the release

[Build and test the player](CONTRIBUTING.md#verify-the-release) · [Check release evidence](RELEASE.md#verification-scope) · [Read the source map](CONTRIBUTING.md#source-map)

</details>

## Notices

Copyright © 2026 Christi Kennedy. The Rust matcher and its WebAssembly adapter are LGPL-2.1-or-later. See the [license and notices](lab/videobench/engine/NOTICE.txt) and [Rust third-party notices](matcher/rust-notices/). This release preserves the existing terms. No additional license is granted here for the separate site interface, branding or artwork.
