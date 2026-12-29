# Release a Perception Studio update

Start here to plan, resume or verify an update. [Development](CONTRIBUTING.md) · [Live roadmap](https://ensomnia.net/lab/roadmap/) · [Run the release checks](tools/RELEASE-SYNC.md) · [Distribution status](STORE-READINESS.md)

One owner coordinates a release across repositories. A contributor or an AI assistant can prepare the evidence. Only an authorized publisher changes a distribution channel. Keep a private copy of the [handoff](#handoff) and update it as each channel changes.

## Every version change

Open a [handoff](#handoff) for every version, including patches. Use one release owner and distribute independent checks in parallel. Group compatible fixes that are ready together. Keep each change in a focused commit. Run shared release checks, package the combined tree and update distribution once per published version. Reuse test results only when the inputs are identical. Ship urgent fixes separately or leave a failing change out of the batch. The Apple review schedule applies to the apps.

1. For a stable patch, run `python3 -IB tools/bump_player.py` in a clean checkout. For a minor release, set the intended suite and player version together. Review the diff, write the actual changes in RELEASE-NOTES.md and update the guides.
2. Run `python3 -IB tools/bump_player.py --check` and the [package checks](#check-the-candidate). A stale player, source link, package, image or release note blocks that package. Retain historical links and working rollback downloads.
3. [Publish the suite](#coordinate-the-suite). Read back the tagged ZIP, manifest, Compose file, checksums and both container architectures. Update the Homebrew snapshot on every version. Verify each Cargo archive against its source pin. Publish a new crate when the crate changes. Verify unchanged dependencies at their own immutable tags.
4. [Verify the web release](#publish-the-site), including the player, TapeDeck, Tools, home, Downloads, roadmap, Features, support, manuals links and platform guides. Test Windows and Android browser routes. Keep links to the last verified download until a replacement is available, then switch the links and recheck them.
5. [Review each app](#check-each-app). Record the direct Mac installer, each TestFlight platform and each store separately. Carry tested changes into the next Apple candidate. Keep publishing independent packages while a store decision is pending.
6. Record each channel’s actual version, evidence and next action. An unchanged component needs a verified pin and reason. A pending channel needs an owner and a retry condition. Never report the full rollout complete with missing or pending rows.

Documentation corrections alone require link, layout and support checks. Avoid rebuilding identical binaries for a prose correction.

## Stable app updates

Aim for one minor Apple candidate each week, such as 1.5.0 after the 1.4.x series. Use the third number for frequent tested batches, such as 1.4.1 and 1.4.2. Keep each batch within 24 active engineering hours including tests, documentation and release verification. Sum concurrent work once per contributor. Track unattended waits and Apple review separately. Split larger goals before starting and ship only independently usable changes.

- Publish verified web fixes with the actual revision. Track platform-specific fixes separately until tested there. Keep the current public installer and store links until their replacements are available.
- Select completed batches for the weekly candidate. Freeze early enough for the 48-hour minimum and final sessions. Keep later work separate. If a platform misses a check, hold that platform for the next opportunity.
- Record the submission separately from approval and public availability. Preserve existing review conversations. Do not start another submission just to meet a calendar date.
- During distribution, check the [release roadmap](ROADMAP.md#planned-point-updates), website, downloads, support and package receipts together. Distinguish the suite tag from unchanged component versions.

Keep source and web patches independent of store releases. Group features into [minor app milestones](ROADMAP.md#in-progress-and-next). Use app patch versions for fixes. Run `python3 -B tools/bump_player.py` once per visible web batch and verify the generated badge and tools page. Set the Apple marketing version separately in `desktop/ios/Studio.xcconfig` and increment its build number for each upload. For an urgent repair, isolate the change on the affected release line, reproduce the fault, verify the fix and repeat the quick checks and relevant high-risk tests before promotion.

- [ ] **Freeze the candidate.** Record the exact commit, embedded player revision, build number and artifact hashes. A changed binary gets a fresh build number and a new test run.
- [ ] **Compare with the last stable build.** Use the same devices, fixtures and settings. Run the quick checks below, then exercise high-risk changes in recording, playback, saved tapes and scoring. Set acceptable timing, score, memory and completion time differences before testing. Require exact frame counts and pair identities on deterministic fixtures. Compare the measurements with the baseline. Record differences and any untested paths.
- [ ] **Decide whether to release.** Block promotion for a crash, hang, data loss, privacy failure, wrong deck, misleading score or broken upgrade. Identify the rollback owner and verify recovery with the previous release and a copy of the test library. Retest each fix on the exact replacement candidate.

### Time and evidence for each milestone

- [ ] Set the scope and a time budget per work area. Write down the expected outcome, fixtures, responsible tester and one observable release condition for each change. Keep unfinished experiments off by default.
- [ ] Track active engineering time, stability testing and store review separately. Observe each frozen minor release candidate for at least 48 hours of elapsed time. Run two or more test sessions on every affected platform, including a cold launch near the end of the window. Record device, OS, actions, crashes, hangs and any failures. A timer alone never qualifies a build.
- [ ] Record pass, hold or out of scope per platform. Any change to a candidate restarts the affected checks. Roll back a failed web deployment with the verified prior package. For a store incident, pause a phased release if available and prepare a corrected build. Do not assume an installed app can be downgraded.
- [ ] After publication verify a clean install and an upgrade. Log actual time against the estimate and use it to size the next milestone.

## Resume safely

Use `fix/` or `feature/` for working branches. Reserve `release/X.Y` for a numbered maintenance line, such as `release/1.4`. Container tests also run on pushes to other `release/` branches, but only `main` and numbered maintenance branches can publish images. Check the run’s branch and commit before retrying a failed job.

1. Read the most recent handoff. Inspect the open PRs, current branch, outstanding workflows and latest public version for each affected repository. Run `git status --short --branch` and `git log -1 --oneline`. Check the live roadmap before editing a staged copy.
2. Compare the recorded commit, build ID and digest with the actual object. If the last step was an upload, query its status before retrying. Check for an existing release, tag, store build, registry version or pending review. Continue from the first unverified step.
3. Work in a clean topic branch or separate worktree. Keep unrelated work and existing recordings intact. Link dependent PRs, agree on who updates shared site paths and merge verified changes to `main`. Use a separate linked backport only when an older release line needs it.
4. Record actual authorizations privately. Never include private footage, internal comparisons, account details, credentials, signing files, private review messages or raw diagnostic archives in public changes. Use generated or cleared examples.

## Check the candidate

- [ ] Pin full revisions and check [suite.json](suite.json), [release notes](RELEASE-NOTES.md), [changelog](CHANGELOG.md), [roadmap](ROADMAP.md) and package metadata against the intended scope.
- [ ] Run the [focused and release tests](CONTRIBUTING.md#verify-the-release) on the final merged tree. Record runner, tool versions, fixtures and actual skips. Check both PR and merge runs, including each architecture. Inspect failed steps and alerts before retrying.
- [ ] Run Test Tapes → Quick test card. Verify 23 pairs, inspect a gap, move the wipe, test keyboard and touch, switch tabs and reopen the report. Check a camera take, REC, playback and a supported full-file score separately. Save, close and reopen a tape with its scores and ratings.
- [ ] For REC, verify A → B, B → A and both same-deck replacements. Decline the prompt, stop mid-encode and force an output failure. Check both original tapes and the report survive. Retry and verify the saved pictures, audio and automatic analysis.
- [ ] When changing matching, compare original indices and clocks against known truth. Include cuts near window boundaries, unequal endings, repeats, unrelated input, loss and rate changes in both directions. Report missed, false and ambiguous pairs separately. Measure peak memory and first output for increasing durations. Keep experiments opt-in until validated.
- [ ] Check cancel/retry, error feedback, memory after repeated jobs, permissions, data export, private sharing, dependency notices and restored storage in an isolated test library. Exercise supported browser engines at desktop and phone widths. Record browser and simulator results separately. Mark hardware behavior unverified unless observed.
- [ ] Preserve the previous verified site, binaries, checksums and a tested data backup. Assign a rollback owner before replacing public entry points.

Quick checks from the VideoBench root

```sh
git diff --check
python3 -B tools/verify.py
python3 -B tools/test_deploy_zip.py
python3 -IB tools/bump_player.py --check
python3 -B tools/test_bump_player.py
(cd tools && python3 -B -m unittest test_suite_members test_release_sync test_suite_assets)
node tests/privacy.mjs
node tests/ui/presentation-race.cjs
```

With the [UI dependencies](CONTRIBUTING.md#verify-the-release), also run [`node tests/ui/record-routing.cjs`](tests/ui/record-routing.cjs), `node tests/ui/compact.cjs`, `node tests/ui/deck-guide.cjs` and `node tests/ui/vmaf-queue.cjs`. Check `VIDEOBENCH_WEBKIT=1 node tests/ui/compact.cjs` against WebKit.

## Coordinate the suite

1. Prepare the component revisions first. Use the project guides for [FrameAlign](https://github.com/groovybits/framealign/blob/main/RELEASING.md), [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/blob/main/RELEASING.md) and [TapeDeck](https://github.com/groovybits/tapedeck/blob/main/RELEASING.md). Rebuild matching WebAssembly and notices from those pins. Verify in VideoBench before tagging. Work on a possible upstream filter has its own review process.
2. Confirm the maintenance line `release/X.Y` and reviewed commit in each changed source project. For stable suites starting with 1.4.0, [resolve each component tag](tools/suite_members.py) from its own version and check it against the manifest SHA. VideoBench uses the suite tag. Earlier suites and prereleases retain their coordinated tags. Never move a published tag.
3. Confirm each new component release first. Wait for the VideoBench image built from the exact release commit. Push the VideoBench suite tag last to start [publication](.github/workflows/suite.yml). Verify `python3 -B tools/suite.py --remote`, the GitHub release and [all four files](tools/RELEASE-SYNC.md#check-the-source-downloads). For a stable release, advance [the publication marker](.github/published-suite) through review only for projects publishing new tags. Verify existing release links for unchanged components.
4. Check the public GHCR manifest, Linux amd64 and arm64 digests, pinned Compose image, one and two workers, offline HLS and transport output, loopback SRT/UDP/RTP, Docker and Podman. Keep local-only images explicitly labeled. Record immutable digests alongside tags.
5. Publish only the intended new Cargo versions after dry runs and package tests. Verify the registry index and downloaded archive against the reviewed checksum. Follow the [Homebrew guide](https://github.com/groovybits/homebrew-ensomnia/blob/main/RELEASING.md) to generate and test the tap from the published suite. Check the installed commands and a real sample in a clean environment. Preserve existing user installations.
6. Run the [read-only release audit](tools/RELEASE-SYNC.md#read-back-the-result) for channels it covers. Document mixed revisions separately. The audit cannot establish App Store availability or verify a public DMG.

## Check each app

- [ ] **Mac website download.** Follow [Developer ID and DMG packaging](tools/DEVELOPER-ID.md). Verify both architectures, sign the app, obtain its notary ticket, staple and validate. Build and sign the DMG, obtain its own ticket, staple and verify again. Mount read-only, verify the enclosed app, test a fresh install and upgrade, then hash the final image. Publish the DMG and checksum together. Verify a new download from a different browser. Keep intermediate ZIPs private.
- [ ] **Mac App Store draft.** Run the [StoreMac archive and repeated saved-tape checks](desktop/ios/STORE-MAC.md#run-the-checks) independently of the DMG. Check file access, recording, saving and reopening on a clean Mac without external tools. Record unsupported features and keep the draft separate from the direct download.
- [ ] **Mac installer preflight.** Keep the staging directory private. Use `umask 022` in a subshell for archive, export and upload so the signature and embedded profile are readable after installation. Check the signed package with `pkgutil --check-signature`. Expand a copy with `pkgutil --expand-full`, inspect the payload modes with `lsbom -p fm` on the package Bom, then verify the app signature, both architectures and sandbox entitlements. Rebuild on a failure. Never edit the signed payload.
- [ ] **iPhone and iPad.** Check [archive and simulator steps](desktop/ios/README.md#release-archive), bundle, version, unique build number, entitlements, privacy, permissions and supported families. Verify an authorized signed archive, upload receipt, processing and actual TestFlight group access. Run generated clips in the iPhone and iPad simulators. Check the fallback when Apple Intelligence is unavailable and label simulated replies. Project checks require no physical phone or tablet. Track any specific Apple review request separately. An internal-only build cannot serve as a public candidate.
- [ ] **App Review.** [Apple allows one app version in review per platform](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/overview-of-submitting-for-review/). Confirm **Testing** and the intended internal group for each TestFlight build separately. Check that the build chosen for public review is eligible for distribution. Before replacing an earlier submission, verify the approved replacement decision, preserve the prior review history and complete the candidate checks. Check the exact submitted build, review messages, listing, screenshots, support and privacy URLs, rights, export answers, countries, price and release setting. Keep reviewer contact details private. Verify approval, release and public download separately.
- [ ] **Store links.** Confirm the public Apple page identifies the correct product, publisher, country and version. Test the link logged out. Verify actual device eligibility before advertising the iPad app on Apple silicon. The full desktop DMG is separate. Until public, link to [store status](https://ensomnia.net/lab/downloads/#apple-store). Keep Android and Windows instructions on the web app route.
- [ ] **Support.** Check [Downloads](https://ensomnia.net/lab/downloads/), README links, device matrix, manuals and PDF, support, privacy, credits, release history, issue templates and discussions. Provide a camera example and a generated signal. Mark older screenshots and limits by version.

## Publish the site

1. Stage from the latest live copy and the checked commit. [Build the static player](RELEASE.md#publishing-the-static-player) when applicable. Check the badge, release links, asset hashes, workers, WebAssembly, alias paths, security policy, metadata, sitemap, preview cards, download names and digest files. Verify each patch against its suite and confirm all advertised downloads before switching links.
2. Compare staged and live inventories. Stop on unexpected drift. Prepare a scoped forward package and a matching rollback package. Preserve manuals, unrelated paths and old asset URLs. Publish dependencies before pages referencing them.
3. Read the public files back, including directory aliases, compressed and uncompressed responses. Compare decoded bytes and SHA-256. Verify first run, install, REC and Report in a fresh browser. Revisit the usual URL in a browser that cached the previous release, without clearing storage, bypassing cache or adding a query string. Confirm the HTML, version badge, scripts and workers match the new release. Correct stale responses before announcing it. Check the live roadmap and distribution labels in a phone viewport.
4. Record the outcome by channel. If the site fails, restore the previous verified entry points for affected paths only and repeat the checks. Do not erase data or rewrite published artifacts. For immutable failures, hold the affected link and prepare a corrected version. For a store issue, preserve the case and follow the publisher's release decision.

## Handoff

Copy these tables into the private release log. For each version, including patches, record the engineering budget once per work area and track each platform separately. Count shared work once. Record testing and review in elapsed time.

| Version and platform | Owner and scope | Planned / actual work days | Frozen build and test dates (UTC) | Evidence and decision | Review wait |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

Fill only relevant rows and give a reason for every skipped check. Keep notes short enough for the next session to resume without private chat history.

| Channel | Owner, version and full source pin | State and last check in UTC | Proof, link or digest | Blocker and next action |
| --- | --- | --- | --- | --- |
| Budget, actual days and test window | | | | |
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
