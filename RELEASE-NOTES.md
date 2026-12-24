# GroovyVideoBench · Beta 16

[Install the suite](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.16/INSTALL.md) or [update a container and check saved work](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.16/INSTALL.md#upgrade-the-player-and-reopen-an-experiment). The guide covers the player, Mac build, local MinIO storage, Homebrew and Cargo. Use `python3 -IB tools/suite.py --list` in the source folder to see the four component versions.

If you run the player at home, reopen the same address in the same browser profile. Switching from `127.0.0.1` to `localhost` opens a different shelf. Keep the original media and exported reports.

**Saved results** now honors Cancel when a pending Delete all has yet to commit. [Two cancellation checks](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.16/tests/ui/result-store.cjs) preserved all six saved comparisons, including when the clear request was already queued. Once deletion commits, cancelling cannot recover the records.

In a [generated upgrade and rollback](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.16/tests/ui/upgrade.cjs), Chrome reopened both saved encodes and their reports without starting another comparison. The reference and both encodes retained the same file hashes.

The release ZIP contains source. The matching engine remains unchanged. The suite includes TapeDeck 1.6.0, FrameAlign 0.3.0-beta.10 and FFmpeg PHAlign 0.2.0-beta.10. Use completed files for VMAF.

[Changes](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.16/CHANGELOG.md) · [Previous suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.15)
