# Prepare a VideoBench Mac release

Use `developer-id.py` on a trusted Mac with the Apple command-line tools and Python 3.12 or newer. Run the ZIP checks and any approved submission from a private working directory as the signing user. It never installs or publishes the application.

Keep the locally signed ZIP private. The input must be the universal ZIP from the reviewed merge, after the local build, loopback smoke test and [package checks](../INSTALL.md#build-the-mac-app) have passed. Preserve `source-pin` and `smoke-pass` beside the input ZIP. Use the reviewed ZIP digest from the build record. A new digest calculated from an untrusted download cannot establish its origin.

## Prepare the release Mac

From the repository root, check the selected distribution tools without opening the Keychain, signing an app or submitting a package.

```sh
python3 -IB tools/developer-id.py --check-tools
```

For a distribution candidate only, start with a clean checkout of the reviewed merge. Set `PLAYER_SHA` to its full 40-character commit. After preparing the [Mac build prerequisites](../desktop/macos/README.md#build-from-a-checkout-or-source-archive), run these steps together. The build stamps the player with the short revision and packaging checks that stamp again.

```sh
(
  set -eu
  test "$(git rev-parse HEAD)" = "$PLAYER_SHA"
  changes="$(git status --porcelain)"
  test -z "$changes"
  export VIDEOBENCH_REVISION="$PLAYER_SHA"
  python3 desktop/macos/build.py
  python3 desktop/macos/scripts/test-server.py
  python3 desktop/macos/scripts/package-app.py
)
```

## Check locally

To inspect an existing, locally signed build without opening or replacing it, set `PLAYER_SHA` to the full commit used for that build. Run the following from the repository root or pass the absolute script path from a private folder. This command checks a temporary copy and removes it on exit. The app must carry the stamped player revision. Only the reviewed ZIP can enter the signing step.

```sh
python3 -IBu tools/developer-id.py --dry-run \
  --app /Applications/VideoBench.app --commit "$PLAYER_SHA"
```

The app, receiver and SRT library each need both Apple silicon and Intel code. The check inspects the linked libraries in both slices and rejects dependencies on the builder's Homebrew installation. The [Mac feature requirements](../desktop/macos/README.md) still apply. Test optional workflows with Homebrew FFmpeg, FFprobe, Python, FrameAlign, FFmpeg PHAlign and the libvmaf model installed. The dry run leaves these external tools alone.

Set `DIGEST` to the reviewed 64-character SHA-256 of the local package. Use a private working directory outside version control and sync folders. Set `TOOLS` to the absolute path of this checkout’s tools directory and `LOCAL_ZIP` to the verified locally built ZIP. Run

```sh
python3 -IBu "$TOOLS/developer-id.py" --dry-run "$LOCAL_ZIP" \
  --commit "$PLAYER_SHA" --sha256 "$DIGEST"
```

Omitting the mode also selects a dry run. The dry run checks the source ZIP, receipts when present, version stamp, player inventory, architectures, original signatures, executable layout and entitlements in temporary storage. It removes the temporary copy. To check the number of valid Developer ID Application identities separately, run `python3 -IB "$TOOLS/developer-id.py" --detect` in the signing account. Only detection and submission look for identities. Tool checks and dry runs leave notarization credentials untested.

## Sign and submit only after approval

This step contacts Apple's timestamp service and uploads a signed archive to Apple's notary service. Obtain approval for those operations first. Use an existing **Developer ID Application** identity with its private key available to the signing user, and an existing notarytool Keychain profile for the same team. The script neither provisions nor modifies these. Never provide passwords, API keys, exported private keys or Keychain contents.

Select the public certificate fingerprint from `security find-identity -v -p codesigning`. In the next command `IDENTITY_SHA1` is that fingerprint and `NOTARY_PROFILE` is only the existing profile label. Neither is a password.

```sh
python3 -IBu "$TOOLS/developer-id.py" --sign-and-submit "$LOCAL_ZIP" \
  --commit "$PLAYER_SHA" --sha256 "$DIGEST" \
  --identity-sha1 "$IDENTITY_SHA1" --notary-profile "$NOTARY_PROFILE"
```

The script signs a disposable copy of the library, receiver and enclosing app in that order, with Hardened Runtime and secure timestamps. It checks each architecture and uses deep verification only for the completed bundle. It stops if the executable inventory or entitlements change. Review any new nested code or capabilities before adapting these checks. See [Apple’s distribution signing guide](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac).

The first ZIP is temporary. After acceptance, the script retrieves the notary log, staples and validates the ticket on the app, then creates a new ZIP. It re-extracts the final ZIP and checks file contents, permissions, signatures, architectures, the ticket and Gatekeeper policy. See [Apple’s notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) and [packaging guidance](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution).

## Review the result

Only `VideoBench-macOS.zip` and `VideoBench-macOS.zip.sha256` inside the new `notary-…/checked/` folder are release candidates. Use the final ZIP's size and checksum. Keep `receipt.json`, `response.json` and `notary-log.json` private. Review the log for warnings even on acceptance. If any step fails, inspect the private receipts before retrying. Never use the local input or the submission ZIP as a substitute.

In the checked folder run `shasum -a 256 -c VideoBench-macOS.zip.sha256`. Separately test a normal quarantined download and first launch on a clean Mac, then an upgrade with saved tapes. Check both Apple silicon and Intel, the minimum macOS, native file selection, camera and microphone permission prompts, receiver loading and representative comparison and export workflows. A local signature check alone cannot establish those results.


## Publish from one place

Attach the checked ZIP and its separate checksum file to the corresponding GitHub release. Keep the existing suite SHA256SUMS intact. Run [release sync](RELEASE-SYNC.md) with the downloaded package and expected team. Link the exact verified asset on [Downloads](https://ensomnia.net/lab/#downloads) with its build, supported macOS, size and SHA-256. Keep the source ZIP separately labeled. A local build and a successful dry run do not establish notarization.
