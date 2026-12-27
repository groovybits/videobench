# Checking every release channel

[Start with the release checklist](../RELEASE-CHECKLIST.md) to choose what to verify and record the handoff.

Run [release_sync.py](release_sync.py) before announcing a coordinated release. This is a read-only audit for a trusted Mac with Python 3.11+ and Git. It reads public GitHub, Cargo and Labs endpoints, validates the Mac player files, and runs version and filter-list commands on the installed FrameAlign and custom FFmpeg. It never loads footage, reads account credentials, installs anything, creates tags, or publishes packages. Run the existing suite tests, image checks, app packaging, installation and deployment procedures separately.

## When to synchronize

At each version change, including a patch, follow the [distribution checklist](../RELEASE-CHECKLIST.md#every-version-change). Check the suite, registry and browser versions together. Refresh the Homebrew manifest even when both recipes are unchanged. Keep each unchanged component only after verifying its published tag, commit and archive. Advance each independent channel as soon as it passes. Record anything waiting for another service.

* Read back four project tags, the GitHub release and attached manifest, GHCR version and architecture digests, Compose pin and Docker/Podman startup. Track separate local analysis images as local builds.
* Verify both Cargo archives, Homebrew receipts and installed commands, the Mac app, demos, shared Labs player, TapeDeck, public roadmap, research and release notes. Check a Homebrew cask only if one is published.
* Check the [store status](../STORE-READINESS.md) separately from the direct Mac download and hosted player. Record the player revision bundled in each app. Verify TestFlight access, review status and public availability independently.

## Reuse verified native inputs

For a packaging release, the [native workflow](../.github/workflows/native-quality.yml) compares the native source trees, build scripts, test commands and dependency pins against the [successful native release run](https://github.com/groovybits/videobench/actions/runs/52152894623). It requires the original tag and exact commit. This records source equivalence to a previous run. It does not attest to a fresh build with current system packages. If the inputs or commands differ, the complete native checks apply. Explicit native releases always run those checks. A missing or invalid receipt fails verification.

## Keep one download destination

Open [Downloads](https://ensomnia.net/lab/downloads/) from the homepage. Check the web player, installation steps, Apple availability and developer tools at phone and desktop widths. Include the Downloads link in announcements. The player, direct Mac installer and suite can advance separately.

The audit checks both pages for the same versioned DMG link and a corresponding checksum link. Verify the downloaded bytes and signatures separately. On Downloads, check that the source ZIP, Compose file and VideoBench release use the new suite tag. Check the three companion release links against their own [component tags](suite_members.py). The setup links follow the current installation guide on main. Check its section links and both crate and Homebrew destinations before publishing.

* **Source only.** Keep the build instructions and the browser launch visible. Never publish a locally signed app. Label mobile availability accurately. The [1.0 pilot](../ROADMAP.md#iphone-and-ipad-pilot-at-100) is separate from store publication.
* **Mac download.** Follow [Developer ID and DMG packaging](DEVELOPER-ID.md). Publish the signed and stapled DMG and SHA-256 file together. Verify both from the public links and check the app inside the mounted image. Keep the build ZIP, notary receipts and signing material private.

## Prepare the pins

1. Smoke-test launch, comparison, export, the CLI, both filter outputs and demo aliases first. Run the automated suite against the candidate and record the environment and coverage limits. Record the reviewed 40-character VideoBench commit and intended desktop build **before** publication. Derive the other three commits from its `suite.json`. Keep the WebAssembly core and native core on the same revision. Use the package versions in `components.core` and `components.filter` rather than substituting the suite number. The two Rust crates are `framealign` and `ffmpeg-phalign`. AudioAlign and AVAlign ship within the same set. Installing the graph helper alone does not install FFmpeg.
2. Prepare both Cargo packages from clean, pinned source checkouts. Test the archives and their consumer before irreversible uploads. Each package with a changed source pin needs an unused version. An identical package from an unchanged pinned revision can be verified again. Check the individual registry entries after each upload. If one upload fails, retain the successful version and resolve the failed one without trying to republish an existing version.
3. Verify all four tags against the component versions and pinned commits and verify the release files and both registry image architectures. Build the Mac app from the exact shared UI files. Keep the previous verified binary pair and Mac app for rollback. Use the source tap to install the new pair and point the two existing user commands at the corresponding Homebrew files. Preserve the ordinary `ffmpeg` command. Follow the shared-host runbook and verify the whole Labs deployment, including the normal player demonstration and both phone layouts.

## Check the source downloads

The tag workflow runs [suite_assets.py](suite_assets.py) before promoting the container image. After publication, download the four release attachments into `SOURCE_DIR`. Use the versioned VideoBench ZIP, `suite.json`, `compose.registry.yaml` and `SHA256SUMS`. Use the full reviewed commit for `RELEASE_SHA`. Run this offline with Python 3.11+ and Git from a checkout containing that commit.

```sh
python3 -IB tools/suite_assets.py --revision "$RELEASE_SHA" "$SOURCE_DIR"
```

The check compares the attached manifest and Compose file with Git, validates the suite pins and checksums, then compares every ZIP member with the committed source tree. It checks the archive revision, file contents and executable bits without extracting or running the package. A pass covers these local files. The full audit below also compares their four digests with GitHub.

## Read back the result

From the VideoBench checkout, set `RELEASE_SHA`, `APP_BUILD` and `LABS_SHARE` to the reviewed commit, expected Mac build number and directory containing the approved site `manifest.json` and `stage/lab`. Adjust `tools/` below if the verifier is stored separately.

```sh
python3 -IB tools/release_sync.py \
  --source . --revision "$RELEASE_SHA" --desktop-build "$APP_BUILD" \
  --site-manifest "$LABS_SHARE/manifest.json" --stage "$LABS_SHARE/stage/lab" \
  --source-files "$SOURCE_DIR" --brew-prefix "$(brew --prefix)"
```

* **Versioned Labs DMG.** Check the [direct download and checksum](../INSTALL.md#install-videobench-on-a-mac) against the final stapled disk image. Verify its signature, ticket and Gatekeeper policy. Mount it read-only and repeat the checks for the app, including both architectures and the embedded revision. This audit script does not check the disk image.
* **Earlier GitHub ZIP releases only.** If verifying a historical Mac ZIP, use `--team-id` and `--release-files` as described by `python3 -IB tools/release_sync.py --help`. The public GitHub suite source ZIP is separate from the Mac installer.
* In source-only mode, the Mac check compares the installed bundle identity, build number, resource manifest and every bundled player byte. This alone does not establish distribution signing, archive origin or notarization.
* Use `--ui-revision "$HOTFIX_SHA"` solely for an approved shared player hotfix. Its suite manifest must be byte-identical to the release manifest. The site and installed desktop must both match the specified hotfix bytes in this mode. If their revisions diverge, verify each distribution against its own source and report the results separately. The release and all source tags still have to match the original pins.
* `--local-only` diagnoses installed and staged versions without network access. A green local check leaves public distribution untested. `--app`, `--bin-dir` and `--ffmpeg-version` allow an explicitly selected trusted installation. The two command aliases must resolve through PATH and Homebrew to the same files in the Cellar.

The verifier checks a published GitHub release and the digest of its attached suite manifest, all public tags required by the manifest version, both non-yanked Cargo versions and their archive checksums, embedded package identities and clean source revisions. It compares each tracked player asset against the reviewed Labs manifest and reads the live HTTPS bytes including the directory URL. The existing Labs rollout omits seven unchanged artwork files from the delivery manifest. The one shared icon is compared with its approved staged bytes as well as its live URL. Full site verification and benchmark evidence remain separate.

A nonzero exit blocks the sync claim. Exit 1 reports failed checks independently. Exit 2 means the candidate or arguments were invalid. Save evidence outside the public site. A network failure leaves publication unverified. Fix the named delivery gap, preserve issued package versions, and repeat the full check before recording the release.

## Offline regression tests

```sh
(cd tools && python3 -B -m unittest -v test_release_sync test_suite_assets)
```

The fixtures cover annotated and lightweight tag mismatches, draft releases, archive substitution, stale registry versions, yanks, dirty or mismatched Cargo revisions, bad checksums, changed web or desktop files, stale aliases, missing FFmpeg filters, and rejected signing proofs. They do not certify any deployed app.
