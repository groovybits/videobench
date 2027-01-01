# Perception Studio distribution and store readiness

[Release checklist](RELEASE-CHECKLIST.md#check-each-app) · [Official download routes](https://ensomnia.net/lab/downloads/)

Check the [web player](https://ensomnia.net/lab/videobench/) for 2.0.0+b1b9da70. The [standalone Mac app](https://ensomnia.net/lab/downloads/#mac-download) is 2.0.0 (40.0). See [Apple availability](https://ensomnia.net/lab/downloads/#apple-store) for public store links.

## How to tell when a version is available

| Platform | Public access | Version and release status |
| --- | --- | --- |
| iPhone and iPad | [Web player](https://ensomnia.net/lab/videobench/) | [TestFlight](INSTALL.md#get-the-iphone-or-ipad-app) requires an invitation and iOS or iPadOS 18 or later. See the [2.0.0 beta instructions](desktop/ios/README.md#install-testflight-200-73). |
| Mac desktop | [Direct download](INSTALL.md#install-videobench-on-a-mac) | Signed and notarized VideoBench 2.0.0, build 40.0, revision `555c1532`. Supports Intel and Apple silicon on macOS 14 or later. |
| Mac App Store | No public download yet | [Mac TestFlight](INSTALL.md#test-the-mac-app-with-testflight) requires an internal invitation and macOS 15 or later. The public listing is a draft. [Mac release checks](desktop/ios/STORE-MAC.md) |
| Mobile app on Mac | [App Store status](https://ensomnia.net/lab/downloads/#apple-store) | Planned with the mobile release for Apple silicon and macOS 15 or later. The desktop DMG has its own release schedule and extra tools. |
| Android and Windows | [Install the web app or add a shortcut](INSTALL.md#install-the-web-app) | Use Chrome on Android or Windows, or Edge on Windows. |

On 1 January 2027, TestFlight showed **Testing** for **Perception Studio 2.0.0 (73)** on iPhone and iPad and separately on Mac Catalyst. Access requires an internal invitation.

Invited testers can open **TestFlight → Perception Studio** and choose **Install** or **Update**. Check the build number before following the test notes. Track test access, submission, approval and public release separately. Before publishing a store link, open the public listing and confirm the product name, platform, version and availability in the intended territory. Keep the [download page](https://ensomnia.net/lab/downloads/) and [support guide](SUPPORT.md) in sync.

## iPhone and iPad follow-up

[Simulator checks](desktop/ios/README.md#simulator-smoke-test) reopen a saved tape, restore its cue and reach the CSV share sheet. These checks exclude the system file picker and completed exports to other apps. Record browser results separately.

* Verify recording with the keyboard open after editing a bitrate. The [hosted player](https://ensomnia.net/lab/videobench/) includes a fix after build 51. For that build, dismiss the keyboard first.
* Check that measured results remain usable when writing is unavailable. Report on-device writing separately only when confirmed on eligible hardware with iOS or iPadOS 26 or later.
* Recheck the submitted build, screenshots, reviewer instructions, privacy disclosures and export information before changing territories or data handling.

## Publisher decisions

For a new distribution channel, verify publisher identity, contact details, account access, agreements and fees directly with [Apple](https://developer.apple.com/help/account/membership/program-enrollment/) or [Google](https://support.google.com/googleplay/android-developer/answer/13628312?hl=en). Before adding a Mac listing, review [Apple’s platform options](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-platforms/). Before an Android launch, check [device verification](https://support.google.com/googleplay/android-developer/answer/14316361?hl=en), [testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en) and [pricing options](https://support.google.com/googleplay/android-developer/answer/6334373?hl=en).

## Checks for future builds

- **First working comparison.** Ship the shared player and matcher together. Give each platform native file selection and report export. Use the built-in sample offline, then open two local clips, adjust their starts, compare them, switch audio, inspect a gap, export a report and reopen the saved comparison. Make storage use and deletion clear. Retain local processing by default.
- **Mac App Store candidate.** Test a sandboxed build that works without Homebrew, an external Python interpreter or a separate FFmpeg installation. Keep the external encoding tool in the independent desktop distribution until a self-contained equivalent is ready. Test through TestFlight. Follow [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) 2.2, 2.4.5, 2.5.2 and 4.2.
- **Future Android build.** Use a [system picker](https://support.google.com/googleplay/android-developer/answer/16935362?hl=en) for selected clips. Build an [Android App Bundle](https://developer.android.com/guide/app-bundle), configure [Play App Signing](https://developer.android.com/studio/publish/upload-bundle), check the [target API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) and verify [16 KB page support](https://developer.android.com/guide/practices/page-sizes) for native libraries. Start with internal testing, then use closed testing.
- **Review the distribution.** Inventory dependencies, notices, source and relinking obligations for each build. Review [FFmpeg licensing](https://ffmpeg.org/legal.html) before bundling encoders. Verify local processing, remote stream requests and third-party SDK behavior against the in-app and public privacy policy. Complete [Apple App Privacy](https://developer.apple.com/app-store/app-privacy-details/), [export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/) and [Google Play disclosures](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en).
- **Before a store submission.** Use automated checks for permissions, interruptions, low storage, upgrade and recovery where supported. Record platform limits. Prepare screenshots, support and privacy URLs, age ratings and reviewer instructions using public test clips. Recheck current store requirements before submission.

[Release roadmap](ROADMAP.md) · [Release checks](RELEASE.md) · [Labs](https://ensomnia.net/lab/roadmap/)
