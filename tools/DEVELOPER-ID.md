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

### Optional native Candle helper

Use the same clean checkout and commit guard for this variant. Prepare the [locked Rust dependencies](candle-native/README.md)
for both Mac targets with Rust 1.100.1. If the Intel standard library uses a separate sysroot, set `RUST_SYSROOT_X86_64`.
Keep the helper, Swift adapter, dependency lock and third-party notices together. Review their pins in
`tools/candle_materials.py` whenever any input changes. No model or tokenizer belongs in either archive.

Replace the three build commands above with the following steps. First run
`python3 desktop/macos/build.py --with-candle` and `python3 desktop/macos/scripts/test-server.py`.
Review the printed universal ad hoc helper digest and set `CANDLE_SHA` to that digest. Use the matching
source ZIP with its `videobench/` root as `SOURCE_ZIP`. Then package the app and verify the pair.

```sh
python3 desktop/macos/scripts/package-app.py --candle-sha256 "${CANDLE_SHA:?}"
python3 -IB tools/candle_materials.py --source-zip "${SOURCE_ZIP:?}" \
  --app-zip desktop/macos/build/VideoBench-macOS.zip --candle-sha256 "$CANDLE_SHA"
```

For this variant append `--candle-sha256 "$CANDLE_SHA"` to the app or ZIP dry run and any authorized
signing command. The flag pins the input helper. Signing changes its bytes. The signed helper and host
must share the reviewed team. Test the signed app with a separately selected local model before release.
Check Models, a measured answer, an optional explanation and cancellation when encoding or recording starts.

### Save the verified input

Only after all three commands succeed, record the full source revision and the SHA-256 printed by `package-app.py` in the private release log. Set `DIGEST` from that reviewed record and `RELEASE_DIR` to an existing private directory outside the checkout and sync folders. From the same repository root, copy the verified ZIP and create both receipts together in a fresh folder.

```sh
(
  set -eu
  umask 077
  : "${RELEASE_DIR:?}" "${PLAYER_SHA:?}" "${DIGEST:?}"
  test "$(git rev-parse HEAD)" = "$PLAYER_SHA"
  dest=$(mktemp -d "$RELEASE_DIR/mac-input.XXXXXXXX")
  package=VideoBench-macOS.zip
  cp "desktop/macos/build/$package" "$dest/$package"
  cd "$dest"
  printf '%s  %s\n' "$DIGEST" "$package" | shasum -a 256 -c -
  printf '%s\n' "$PLAYER_SHA" > source-pin
  printf '%s\n' "$PLAYER_SHA" "$DIGEST" > smoke-pass
  printf 'Verified input %s/%s\n' "$PWD" "$package"
)
```

Use the printed absolute path as `LOCAL_ZIP`. If verification stops, keep the prior verified folder and investigate the difference. Never relabel an existing archive with a newer commit. The public disk image will have its own checksum after stapling.

## Check locally

To inspect an existing, locally signed build without opening or replacing it, set `PLAYER_SHA` to the full commit used for that build. Run the following from the repository root or pass the absolute script path from a private folder. This command checks a temporary copy and removes it on exit. The app must carry the stamped player revision. Only the reviewed ZIP can enter the signing step.

```sh
python3 -IBu tools/developer-id.py --dry-run \
  --app /Applications/VideoBench.app --commit "$PLAYER_SHA"
```

The app, receiver and SRT library each need both Apple silicon and Intel code. The check inspects the linked libraries in both slices and rejects dependencies on the builder's Homebrew installation. The [Mac feature requirements](../desktop/macos/README.md) still apply. Test optional workflows with Homebrew FFmpeg, FFprobe, Python, FrameAlign, FFmpeg PHAlign and the libvmaf model installed. The dry run leaves these external tools alone.

From a private working directory, set `TOOLS` to the absolute path of the checkout’s tools directory. Use the source pin, reviewed digest and verified input above.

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

Keep the checked application ZIP and checksum private. In the checked folder, run `shasum -a 256 -c VideoBench-macOS.zip.sha256`. Inspect the notary log for warnings. Keep submissions and receipts outside the website and Git. The signed app and its disk image each need verification.

## Make the disk image

Use a clean staging directory containing only the verified **VideoBench.app** and an **Applications** link. Set `CHECKED` to the absolute checked folder, `VERSION` to the app version, `PLAYER_SHA` to its full source commit and `OUT` to an unused private output directory. Use the approved signing identity and a Keychain profile as above. See [Apple's packaging guide](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution).

```sh
set -eu
: "${CHECKED:?}" "${OUT:?}" "${VERSION:?}" "${PLAYER_SHA:?}" "${IDENTITY_SHA1:?}" "${NOTARY_PROFILE:?}"
mkdir "$OUT"
work=$(mktemp -d)
ditto -x -k "$CHECKED/VideoBench-macOS.zip" "$work/unpacked"
mkdir "$work/image"
ditto "$work/unpacked/VideoBench.app" "$work/image/VideoBench.app"
ln -s /Applications "$work/image/Applications"
short=$(printf '%.8s' "$PLAYER_SHA")
image="$OUT/VideoBench-macOS-$VERSION-$short.dmg"
hdiutil create -fs HFS+ -format UDZO -volname VideoBench -srcfolder "$work/image" "$image"
codesign --timestamp --sign "$IDENTITY_SHA1" "$image"
codesign --verify --strict --verbose=2 "$image"
```

With distribution authorization, submit this exact signed image once. Record its submission ID privately. On interruption, check the same ID with `xcrun notarytool info` before retrying. Use Apple's secure prompt or a Keychain profile. Keep credentials out of commands and logs.

```sh
xcrun notarytool submit "$image" --keychain-profile "$NOTARY_PROFILE" --wait
```

Continue only on **Accepted**. After stapling, verify the actual mounted payload. Use an absolute path for `OUT`. Run these checks in the same environment, in a subshell so the mount is released even if a check fails.

```sh
(
  set -eu
  xcrun stapler staple "$image"
  xcrun stapler validate "$image"
  codesign --verify --strict --verbose=2 "$image"
  spctl --assess --type open --context context:primary-signature -vv "$image"
  mount=$(mktemp -d)
  hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$image"
  trap 'hdiutil detach "$mount"' EXIT
  app="$mount/VideoBench.app"
  codesign --verify --deep --strict --verbose=2 "$app"
  xcrun stapler validate "$app"
  spctl --assess --type execute -vv "$app"
  for binary in MacOS/VideoBench Helpers/transport-iat Frameworks/libgvbavformat.dylib
  do
    arches=$(lipo -archs "$app/Contents/$binary")
    case "$arches" in
      "arm64 x86_64"|"x86_64 arm64") printf '%s  %s\n' "$binary" "$arches" ;;
      *) printf 'Unexpected architectures for %s (%s)\n' "$binary" "$arches" >&2; exit 1 ;;
    esac
  done
  test "$(readlink "$mount/Applications")" = /Applications
  cd "$OUT"
  shasum -a 256 "$(basename "$image")" > "$(basename "$image").sha256"
)
```

## Publish the Mac download

1. After the local installation and upgrade checks pass, upload the verified, versioned DMG and its checksum together. Keep the previous installer and checksum available for rollback. Leave the GitHub source ZIP and its checksums intact.
2. Download both new files in a fresh browser session. Check the DMG against the private digest, mount it read-only and repeat the signature, ticket and Gatekeeper checks.
3. Point the [Labs homepage](https://ensomnia.net/lab/) and [Downloads](https://ensomnia.net/lab/downloads/#mac-download) at the same verified DMG in one website update. Link the adjacent `.dmg.sha256` on Downloads. Show the embedded player revision, build, macOS requirements and final size. Run the [release audit](RELEASE-SYNC.md#read-back-the-result) and check both download buttons. If verification fails, restore both pages to the previous link.
4. Repeat the first launch and upgrade checks with the downloaded installer and a copy of a test library. Record any missing Intel, Apple silicon or minimum OS checks in the [release handoff](../RELEASE-CHECKLIST.md#handoff).
