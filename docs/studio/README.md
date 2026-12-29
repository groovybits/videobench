# Perception Studio manuals

[Read online](https://ensomnia.net/lab/manuals/) · [Open VideoBench](https://ensomnia.net/lab/videobench/) · [Get help](https://ensomnia.net/lab/support/)

## Current operator guide

[Desktop layout](../monitor-decks.png) · [Phone layout](../monitor-phone.png) · [H.264 options](../encode-options.png) · [Current builds](../../ROADMAP.md#available-now) · [Encoding and delivery](../../ROADMAP.md#encoding-and-delivery) · [Four workflows for 3.0](../../ROADMAP.md#four-workflows-for-30)

For today’s controls, start with the [player reference](../../PLAYER.md) and [delivery editor](../../ENCODER-PLAN.md#delivery-editor). Select **ENC** on the source deck. Check the destination and the selected sound before replacing a take.

### Illustrated guide for version 1.0

Use the [illustrated guide](manual.md) or [four-page PDF](site/manual.pdf) to find an unpaired picture, follow a cursor across graphs, record a copy and keep a comparison. The examples use the 1.0 player. [Installation](../../INSTALL.md) covers the hosted player, Mac app, mobile options and local tools.

The [release roadmap](../../ROADMAP.md) tracks what ships. For details, see the [player reference](../../PLAYER.md), [picture quality](../../PICTURE-QUALITY.md), [recording controls](../../ENCODER-PLAN.md) and [report sharing](../../SHARING.md).

## Technical archive for suite 0.7

The earlier edition used the name Perceptual Studio. These diagrams, source references and proposals describe the [0.7.0 snapshot](https://github.com/groovybits/videobench/blob/suite-v0.7.0/suite.json). The links to specific lines intentionally keep their original tags.

- [Earlier operator manual](site/operator-0.7.pdf) · [Markdown at the original revision](https://github.com/groovybits/videobench/blob/3338a1c69809f2e133c5d98350bbb0da4fd604c3/docs/studio/manual.md)
- [Engineering drawings](engineering/) · [draw.io](site/Perceptual-Studio-Engineering.drawio) · [PDF](site/Perceptual-Studio-Engineering.pdf) — Follow the signal paths, language boundaries and planned interfaces across 14 sheets.
- [Function maps](calls/) · [draw.io](site/Perceptual-Studio-Calls.drawio) · [PDF](site/Perceptual-Studio-Calls.pdf) · [Index](calls/index.md) — Follow the calls, returns and record layouts across all three projects.
- [Architecture and roadmap](architecture.md) · [PDF](site/architecture.pdf) — Trace the browser and native builds, then follow the delivery and station plans through 1.0.0.
- [Engineering runbooks](runbooks.md) · [PDF](site/runbooks.pdf) — Check an installation, diagnose gaps, recover workers, restore a library and plan a private rehearsal.
- [Platform presentation](presentation.md) · [PDF](site/presentation.pdf) — Introduce the studio with a worked example and a walkthrough of the release goals.
- [Brand guide](brand.md) · [PDF](site/brand.pdf) — Use the Labs mark, website colors, typography and product names consistently.

## Publishing from Git

Keep [the online guide](site/index.html) in sync with the [Markdown](manual.md). Refresh the example images with the [first-run walkthrough](../../tests/ui/first-run.cjs) using the `GUIDE_SHOTS` output folder. To export the guide, print the HTML in Chromium with the included Letter print styles, headers and footers off and backgrounds on. Check the clickable links and the four-page count. Preserve the archive and [editable drawings](site/Perceptual-Studio.drawio). Update the corresponding PDFs and inspect every page before merging. Keep the published deliverables in this directory together with their source text. The PDF page footers and slide links lead to the relevant tagged guides. Illustrations and icon come from the [Labs website](https://ensomnia.net/lab/). Instrument captures come from the [VideoBench examples](../).

Run the following command at the repository root with the approved commit checked out. It copies only committed distribution files and preserves their names under `lab/manuals/`.

```sh
git archive --format=zip --prefix=lab/manuals/ -o studio-manuals.zip HEAD:docs/studio/site
```

Extract the archive under the website document root. Check the index and compare each served download with the Git object before linking the directory from navigation. To roll back, repeat with the previous documentation commit. Preserve unrelated player assets and release tags.
