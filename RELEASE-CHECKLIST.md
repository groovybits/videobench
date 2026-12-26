# Release a Perception Studio update

Start here to plan, resume or verify an update. [Development](CONTRIBUTING.md) · [Live roadmap](https://ensomnia.net/lab/roadmap/) · [Run the release checks](tools/RELEASE-SYNC.md) · [Distribution status](STORE-READINESS.md)

One owner coordinates a release across repositories. A contributor or an AI assistant can prepare the evidence. Only an authorized publisher changes a distribution channel. Keep a private copy of the [handoff](#handoff) and update it as each channel changes.

## Pick the scope

| Change | Publish and verify | Keep unchanged |
| --- | --- | --- |
| Documentation | Review links, examples and affected pages on narrow and wide screens. Check for parallel edits to manuals. | Binaries, packages and release tags |
| Web player or visible site update | Group related changes, advance the displayed web patch once, include the eight-character source revision and verify the deployed pages. | Suite pins, released apps and package versions unless rebuilt |
| Native update | Record the embedded player revision and increment the platform build number. Verify each target independently. | Other channels until tested and intentionally promoted |
| Coordinated beta, release candidate or stable suite | Check every row below. Record the reason for each unchanged channel. | Prior releases, their tags and existing user storage |

The web player, signed desktop app, TestFlight build and public store listing can have different versions. Always show the version a user will receive. A passing build alone establishes no public availability.

## Resume safely

1. Read the most recent handoff. Inspect the open PRs, current branch, outstanding workflows and latest public version for each affected repository. Run `git status --short --branch` and `git log -1 --oneline`. Check the live roadmap before editing a staged copy.
2. Compare the recorded commit, build ID and digest with the actual object. If the last step was an upload, query its status before retrying. Check for an existing release, tag, store build, registry version or pending review. Continue from the first unverified step.
3. Work in a clean topic branch or separate worktree. Keep unrelated work and existing recordings intact. Link dependent PRs, agree on who updates shared site paths and merge verified changes to `main`. Use a separate linked backport only when an older release line needs it.
4. Record actual authorizations privately. Never include private footage, internal comparisons, account details, credentials, signing files, private review messages or raw diagnostic archives in public changes. Use generated or cleared examples.

## Check the candidate

- [ ] Pin full revisions and check [suite.json](suite.json), [release notes](RELEASE-NOTES.md), [changelog](CHANGELOG.md), [roadmap](ROADMAP.md) and package metadata against the intended scope.
- [ ] Run the [focused and release tests](CONTRIBUTING.md#verify-the-release) on the final merged tree. Record runner, tool versions, fixtures and actual skips. Check both PR and merge runs, including each architecture. Inspect failed steps and alerts before retrying.
- [ ] Run Test Signals → Quick test card. Verify 23 pairs, inspect a gap, move the wipe, test keyboard and touch, switch tabs and reopen the report. Check a camera take, REC, playback and a supported full-file score separately. Save, close and reopen a tape with its scores and ratings.
- [ ] When changing matching, compare original indices and clocks against known truth. Include cuts near window boundaries, unequal endings, repeats, unrelated input, loss and rate changes in both directions. Report missed, false and ambiguous pairs separately. Measure peak memory and first output for increasing durations. Keep experiments opt-in until validated.
- [ ] Check cancel/retry, error feedback, memory after repeated jobs, permissions, data export, private sharing, dependency notices and restored storage in an isolated test library. Exercise supported browser engines, small screens and physical targets. Distinguish simulations from hardware checks.
- [ ] Preserve the previous verified site, binaries, checksums and a tested data backup. Assign a rollback owner before replacing public entry points.

Quick checks from the VideoBench root

```sh
git diff --check
python3 -B tools/verify.py
python3 -B tools/test_deploy_zip.py
(cd tools && python3 -B -m unittest test_suite_members test_release_sync test_suite_assets)
node tests/privacy.mjs
node tests/ui/presentation-race.cjs
```

With the [UI dependencies](CONTRIBUTING.md#verify-the-release), also run `node tests/ui/compact.cjs`, `node tests/ui/deck-guide.cjs` and `node tests/ui/vmaf-queue.cjs`. Check `VIDEOBENCH_WEBKIT=1 node tests/ui/compact.cjs` against WebKit.

## Coordinate the suite

1. Prepare the component revisions first. Use the project guides for [FrameAlign](https://github.com/groovybits/framealign/blob/main/RELEASING.md), [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/blob/main/RELEASING.md) and [TapeDeck](https://github.com/groovybits/tapedeck/blob/main/RELEASING.md). Rebuild matching WebAssembly and notices from those pins. Verify in VideoBench before tagging. Work on a possible upstream filter has its own review process.
2. Create or confirm the maintenance line `release/X.Y` at the reviewed point in each source project. For example, suite 1.1.0 uses `release/1.1` and `suite-v1.1.0`. Check each tag resolves to the intended full commit. Never retarget a published tag. Select a new version for a replacement.
3. Confirm all source and package checks, the player image for the exact VideoBench commit and the [suite workflow](.github/workflows/suite.yml) prerequisites. Publish the component tags before the VideoBench tag. The latter starts suite publication. Check `python3 -B tools/suite.py --remote`, the VideoBench GitHub release and its four [downloaded assets](tools/RELEASE-SYNC.md#check-the-source-downloads). For a stable release only, advance [the published marker](.github/published-suite) on each of the four default branches through review. The [release notes workflow](.github/workflows/release-notes.yml) checks existing tags and publishes component pages. Verify all four pages and their links. Skip the marker for prereleases.
4. Check the public GHCR manifest, Linux amd64 and arm64 digests, pinned Compose image, one and two workers, offline HLS and transport output, loopback SRT/UDP/RTP, Docker and Podman. Keep local-only images explicitly labeled. Record immutable digests alongside tags.
5. Publish only the intended new Cargo versions after dry runs and package tests. Verify the registry index and downloaded archive against the reviewed checksum. Follow the [Homebrew guide](https://github.com/groovybits/homebrew-ensomnia/blob/main/RELEASING.md) to generate and test the tap from the published suite. Check the installed commands and a real sample in a clean environment. Preserve existing user installations.
6. Run the [read-only release audit](tools/RELEASE-SYNC.md#read-back-the-result) for channels it covers. Document mixed revisions separately. The audit cannot establish App Store availability or verify a public DMG.

## Check each app

- [ ] **Mac website download.** Follow [Developer ID and DMG packaging](tools/DEVELOPER-ID.md). Verify both architectures, sign the app, obtain its notary ticket, staple and validate. Build and sign the DMG, obtain its own ticket, staple and verify again. Mount read-only, verify the enclosed app, test a fresh install and upgrade, then hash the final image. Publish the DMG and checksum together. Verify a new download from a different browser. Keep intermediate ZIPs private.
- [ ] **iPhone and iPad.** Check [archive and simulator steps](desktop/ios/README.md#release-archive), bundle, version, unique build number, entitlements, privacy, permissions and supported families. Verify an authorized signed archive, upload receipt, processing and actual TestFlight group access. Test on current physical devices, including Apple Intelligence and its unavailable state. An internal-only build cannot serve as a public candidate.
- [ ] **App Review.** Check the exact submitted build, review messages, listing, screenshots, support and privacy URLs, rights, export answers, countries, price and release setting. Keep reviewer contact details private. Preserve an open information request when awaiting a reply. Do not replace a submission or close a thread as a routine retry. Verify approval, release and public download separately.
- [ ] **Store links.** Confirm the public Apple page identifies the correct product, publisher, country and version. Test the link logged out. Verify actual device eligibility before advertising the iPad app on Apple silicon. The full desktop DMG is separate. Until public, link to [store status](https://ensomnia.net/lab/#apple-store). Keep Android and Windows instructions on the web app route.
- [ ] **Support.** Check [Downloads](https://ensomnia.net/lab/#downloads), README links, device matrix, manuals and PDF, support, privacy, credits, release history, issue templates and discussions. Provide a camera example and a generated signal. Mark older screenshots and limits by version.

## Publish the site

1. Stage from the latest live copy and the checked commit. [Build the static player](RELEASE.md#publishing-the-static-player) when applicable. Check the badge, release links, asset hashes, workers, WebAssembly, alias paths, security policy, metadata, sitemap, preview cards, download names and digest files. Keep the suite release separate from newer web patches.
2. Compare staged and live inventories. Stop on unexpected drift. Prepare a scoped forward package and a matching rollback package. Preserve manuals, unrelated paths and old asset URLs. Publish dependencies before pages referencing them.
3. Read the public files back, including directory aliases, compressed and uncompressed responses. Compare decoded bytes and SHA-256. Open a new browser session and verify the first-run, install, record and report paths. Check the live roadmap and distribution labels in a phone viewport.
4. Record the outcome by channel. If the site fails, restore the previous verified entry points for affected paths only and repeat the checks. Do not erase data or rewrite published artifacts. For immutable failures, hold the affected link and prepare a corrected version. For a store issue, preserve the case and follow the publisher's release decision.

## Handoff

Copy this table into the private release log. Fill only relevant rows and give a reason for every skipped check. Keep notes short enough for the next session to resume without private chat history.

| Channel | Owner, version and full source pin | State and last check in UTC | Proof, link or digest | Blocker and next action |
| --- | --- | --- | --- | --- |
| PRs and CI | | | | |
| Four tags, GitHub releases and notes | | | | |
| Container and Compose | | | | |
| Cargo and Homebrew | | | | |
| Mac app and public DMG | | | | |
| iPhone, iPad and TestFlight | | | | |
| App Review and public stores | | | | |
| Website and web app | | | | |
| Guides, support and rollback | | | | |

Use a specific state such as **built locally**, **checks passed**, **merged**, **uploaded**, **testing**, **awaiting review**, **blocked**, **published** or **verified live**. Include the last successful step, outstanding approvals, next safe command and fallback. Keep the log private. Publish only reviewed release notes and public links.
