# Perception Studio for the Mac App Store

[App checklist](../../RELEASE-CHECKLIST.md#check-each-app) · [Store availability](../../STORE-READINESS.md) · [Direct Mac download](../../INSTALL.md#install-videobench-on-a-mac)

The **StoreMac** scheme builds the sandboxed Mac Catalyst app for macOS 15 and later. It uses the same app identifier as the iPhone and iPad product. The Mac App Store record is a draft. The [direct Mac build](../macos/README.md) has its own identifier, storage and signing workflow. Use that build when a workflow needs the native desktop encoding tools.

## What to verify

- Open **Test Tapes → Quick test card** with networking disconnected. Inspect the comparison, wipe, report and scopes. Test prompts with the on-device model both available and unavailable.
- Use the system picker to select two local clips. Open each tape’s format panel. Try REC from either source, replace the opposite tape, then decline a same-deck replacement. Check audio and frame counts. Originals must be unchanged.
- Test the camera and microphone with permission granted and denied on real hardware. Check the actual capture routes shown by this build before promising camera support.
- Save a local tape. Quit, relaunch, reopen, compare and export the pairs CSV. Cancel the system save panel once and retry. Repeat with a minimized window and monitor memory and CPU when idle. Test an update with a copy of an existing library.
- Verify on a clean Mac without external tools. No Homebrew, external FFmpeg, Python or helper process is required by the store app. The bundled server serves the player on loopback. User-selected files, temporary exports, sandbox boundaries, privacy disclosures and bundled notices need review before shipping.

## Run the checks

From the repository root on a Mac with Xcode installed, run the following commands.

```sh
/usr/bin/python3 -IB desktop/ios/tests/archive.py --mac --project-only
/usr/bin/python3 -IB desktop/ios/tests/archive.py --mac
/usr/bin/python3 -IB desktop/ios/tests/store_mac.py --repeats 10
```

The archive check builds an **unsigned** Release archive, verifies arm64 and x86_64, the product identifier, artwork, privacy resources and the shared player manifest. Use `--mac --check PATH.xcarchive` to inspect a specific archive.

The smoke test requires a logged-in desktop. It creates an ad hoc Debug build with a unique test-only identifier, verifies the App Sandbox entitlement, runs a test card, saves a generated clip and checks the cue, media bytes, pair count, audio readings from both decks and exported timestamps across cold launches. It inspects the CSV handed to the system picker without choosing a destination. macOS can retain a small isolated test container. Release binaries exclude these test actions.

### Measuring saved audio

A restored comparison could stall while WebKit opened an audio output device. On the Mac Catalyst build, the player now reads validated mono or stereo AAC-LC packets from supported local MOV and MP4 files and selected transport programs. It sends a maximum of 64 packets per request to the native decoder in the same app. The meter discards preroll, applies the edit and deck cue, then measures only the selected interval. No speaker or microphone is needed. For other tracks, open **Audio** and choose **Measure A** or **Measure B** to try the playback meter.

The cold-launch test checks both Pulse clips for finite peaks and RMS, stereo, 48 kHz, 1.5 seconds of data and zero playback contexts. Run `node tests/quality/audio-meter.mjs` for cue, cancellation and sample-boundary checks. Run `desktop/ios/check.sh` for native packet and malformed-input tests. Recheck on a signed build and on a clean Mac before public release.

## Prepare a candidate

Use the marketing version and unique build number from `Studio.xcconfig`. Record the embedded player revision separately. Select **StoreMac** in Xcode and archive for Mac Catalyst. Verify the signed entitlements, signing team, profile, class of distribution certificate and installer signing if exporting a package. Keep private signing materials out of the repository. Validate in Organizer, then verify the processed build in the macOS section of App Store Connect. Check the listing, screenshots, distribution settings and review notes against that build.

Run the [focused checks](../../RELEASE-CHECKLIST.md#stable-app-updates) on this build and record the results. Confirm internal TestFlight access separately. Public App Review requires its own release decision. Keep the iOS submission and the notarized direct installer independent.
