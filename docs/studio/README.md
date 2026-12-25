# Perceptual Studio manuals

[Read on Ensomnia Labs](https://ensomnia.net/lab/manuals/) · [Open VideoBench](https://ensomnia.net/lab/videobench/) · [Tagged manifest](https://github.com/groovybits/videobench/blob/suite-v0.7.0/suite.json)

VideoBench is the workspace in Perceptual Studio. FrameAlign matches the pictures. TapeDeck keeps the recordings and reviews. These materials describe suite 0.7.0 and mark later milestones as targets.

- [Operator manual](manual.md) · [PDF](site/manual.pdf) — Run the quick test, inspect sound and picture quality, then save and reopen a comparison.
- [Engineering drawings](engineering/) · [draw.io](site/Perceptual-Studio-Engineering.drawio) · [PDF](site/Perceptual-Studio-Engineering.pdf) — Follow the signal paths, language boundaries and planned interfaces across 14 sheets.
- [Function maps](calls/) · [draw.io](site/Perceptual-Studio-Calls.drawio) · [PDF](site/Perceptual-Studio-Calls.pdf) · [Index](calls/index.md) — Follow the calls, returns and record layouts across all three projects.
- [Architecture and roadmap](architecture.md) · [PDF](site/architecture.pdf) — Trace the browser and native builds, then follow the delivery and station plans through 1.0.0.
- [Engineering runbooks](runbooks.md) · [PDF](site/runbooks.pdf) — Check an installation, diagnose gaps, recover workers, restore a library and plan a private rehearsal.
- [Platform presentation](presentation.md) · [PDF](site/presentation.pdf) — Introduce the studio with a worked example and a walkthrough of the release goals.
- [Brand guide](brand.md) · [PDF](site/brand.pdf) — Use the Labs mark, website colors, typography and product names consistently.

## Publishing from Git

Edit the Markdown and the [draw.io source](site/Perceptual-Studio.drawio) here. Update the corresponding PDFs and inspect every page before merging. Keep the published deliverables in this directory together with their source text. The PDF page footers and slide links lead to the relevant tagged guides. Illustrations and icon come from the [Labs website](https://ensomnia.net/lab/). Instrument captures come from the [VideoBench examples](../).

Run the following command at the repository root with the approved commit checked out. It copies only committed distribution files and preserves their names under `lab/manuals/`.

```sh
git archive --format=zip --prefix=lab/manuals/ -o studio-manuals.zip HEAD:docs/studio/site
```

Extract the archive under the website document root. Check the index and compare each served download with the Git object before linking the directory from navigation. To roll back, repeat with the previous documentation commit. Preserve unrelated player assets and release tags.
