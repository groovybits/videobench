# GroovyVideoBench on the app stores

**Deferred until after stable 0.2.0.** Finish the shared product, branding, bug fixes and stability work first. Revisit the priority of the Mac App Store, iPhone, iPad and Android alongside the other post-release projects. No store build, submission or approval is a release requirement. No submission date has been set.

The current Mac preview uses a local signature. Phone and tablet users can use the web player. The direct Mac build and responsive web player continue to receive fixes. The following checklist is for use only if store work is resumed.

**Distribution options.** GroovyVideoBench is free. [Google Play](https://support.google.com/googleplay/android-developer/answer/6334373?hl=en) cannot convert an app offered free into a paid download under the same package name. Consider optional paid features separately if needed. Before submitting, check each actual build for redistributable media and models, codec rights, [LGPL obligations](https://opensource.org/license/lgpl-2.1), matching source and a practical way to replace covered libraries where required. Verify store terms and billing rules for the chosen channel. Preserve a working local comparison without an account or cloud service.

## Publisher decisions

1. **Choose the publisher.** Check for existing accounts first. Apple lists an individual or sole proprietor under their legal name. An eligible organization can enroll under its legal entity name with a D‑U‑N‑S number and signing authority. Google Play also checks identity and generally requires a D‑U‑N‑S number for organizations. Review the public contact details before enrolling. See [Apple enrollment](https://developer.apple.com/help/account/membership/program-enrollment/) and [Google’s account requirements](https://support.google.com/googleplay/android-developer/answer/13628312?hl=en).
2. **Confirm accounts and costs.** Apple requires two-factor authentication. The [Apple Developer Program](https://developer.apple.com/programs/) costs US$99 a year and covers all three Apple devices. [Play Console](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) charges US$25 once for a new account. The account holder handles identity verification, agreements and payment.
3. **Choose the Apple listing before creating records.** We recommend one listing for iPhone, iPad and Mac. An iOS target can support both mobile devices. A separate Mac target shares the bundle ID for [universal purchase](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-platforms/). Separate records cannot be merged. Once two platforms are approved for universal purchase, a single platform cannot be removed from the record.
4. **Plan the Android test early.** New personal accounts require [verification on a real Android device](https://support.google.com/googleplay/android-developer/answer/14316361?hl=en). Personal accounts created after November 13, 2023 need at least 12 testers continuously opted into a [closed test](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en) for the 14 days before applying for production access. Collect feedback and document fixes. Allow time for Google to review the application.

## What engineering will build and check

- **First working comparison.** Ship the shared player and matcher together. Give each platform native file selection and report export. Use the built-in sample offline, then open two local clips, adjust their starts, compare them, switch audio, inspect a gap, export a report and reopen the saved comparison. Make storage use and deletion clear. Retain local processing by default.
- **Apple builds.** Use the [required Xcode and SDK versions](https://developer.apple.com/support/upcoming-requirements/requirement-20260428a/) and sign the Apple targets. Sandbox the Mac App Store build. It must work without Homebrew, an external Python interpreter or a separate FFmpeg installation. Keep the external encoding tool in the independent desktop distribution until a self-contained equivalent is ready. Test through TestFlight. Follow [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) 2.2, 2.4.5, 2.5.2 and 4.2.
- **Android build.** Use a [system picker](https://support.google.com/googleplay/android-developer/answer/16935362?hl=en) for selected clips. Build an [Android App Bundle](https://developer.android.com/guide/app-bundle), configure [Play App Signing](https://developer.android.com/studio/publish/upload-bundle), check the [target API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) and verify [16 KB page support](https://developer.android.com/guide/practices/page-sizes) for native libraries. Start with internal testing, then use closed testing.
- **Review the distribution.** Inventory dependencies, notices, source and relinking obligations for each build. Review [FFmpeg licensing](https://ffmpeg.org/legal.html) before bundling encoders. Verify local processing, remote stream requests and third-party SDK behavior against the in-app and public privacy policy. Complete [Apple App Privacy](https://developer.apple.com/app-store/app-privacy-details/), [export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/) and [Google Play disclosures](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en).
- **Before a store submission.** Use automated checks for permissions, interruptions, low storage, upgrade and recovery where supported. Record platform limits. Prepare screenshots, support and privacy URLs, age ratings and reviewer instructions using public test clips. Recheck current store requirements before submission.

## How to tell when a version is available

For each platform, record the exact suite revision, app version and build number. Track test access, submission and approval separately. Only add a public download link after verifying that the store lists the intended release.

| Platform | Test channel | Current status |
| --- | --- | --- |
| Mac | TestFlight | Local ad hoc build only. Store build deferred. |
| iPhone | TestFlight | Browser available. Native target deferred. |
| iPad | TestFlight | Browser available. Native target deferred. |
| Android | Google Play testing | Browser available. Native target deferred. |

[Release roadmap](ROADMAP.md) · [Release checks](RELEASE.md) · [Labs](https://ensomnia.net/lab/roadmap/)
