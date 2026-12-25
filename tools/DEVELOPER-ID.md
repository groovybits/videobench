# Prepare a VideoBench Mac release

Use `developer-id.py` on a trusted Mac with the Apple command-line tools and Python 3.12 or newer. Run it from a private working directory as the signing user. It never installs or publishes the application.

Keep the locally signed ZIP private. The input must be the universal ZIP from the reviewed merge, after the local build, loopback smoke test and [package checks](../INSTALL.md#build-the-mac-app) have passed. Preserve `source-pin` and `smoke-pass` beside the input ZIP. Use the reviewed ZIP digest from the build record. A new digest calculated from an untrusted download cannot establish its origin.

## Check locally

Set `PLAYER_SHA` to the full 40-character merge commit and `DIGEST` to the reviewed 64-character SHA-256 of the local package. Use a private working directory outside version control and sync folders. Set `TOOLS` to the absolute path of this checkout’s tools directory and `LOCAL_ZIP` to the verified locally built ZIP. Run

```sh
python3 -IBu "$TOOLS/developer-id.py" --detect
python3 -IBu "$TOOLS/developer-id.py" --dry-run "$LOCAL_ZIP" \
  --commit "$PLAYER_SHA" --sha256 "$DIGEST"
```

Omitting the mode also selects a dry run. Detection reads only the available tools and a count of valid Developer ID Application identities. The dry run checks the source ZIP, receipts when present, version stamp, player inventory, architectures, original signatures, executable layout and entitlements in temporary storage. It removes the temporary copy. Only detection and submission look for identities. It does not check notarization credentials.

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

In the checked folder run `shasum -a 256 -c VideoBench-macOS.zip.sha256`. Separately test a normal quarantined download and first launch on a clean Mac, then an upgrade with saved tapes. Check both Apple silicon and Intel, the minimum macOS, native file selection, receiver loading and representative comparison and export workflows. A local signature check alone cannot establish those results.


## Publish from one place

Attach the checked ZIP and its separate checksum file to the corresponding GitHub release. Keep the existing suite SHA256SUMS intact. Run [release sync](RELEASE-SYNC.md) with the downloaded package and expected team. Link the exact verified asset on [Downloads](https://ensomnia.net/lab/#downloads) with its build, supported macOS, size and SHA-256. Keep the source ZIP separately labeled. A local build and a successful dry run do not establish notarization.
