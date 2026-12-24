# Perception Studio for iPhone and iPad

This development target runs the shared VideoBench player in a native WebKit view. Open a recording or use **TapeDeck → Test tapes → Run reel**. In the second tab, **LLM AI 🧠**, the app selects Apple Intelligence when available. Use **Models** to check readiness or change the source. Choose a writing style, ask a question and tap **Send**. Leave the question blank for a summary. Enable **Auto-summary** to include a model interpretation in the main report for this session. The measured overview appears even without a model.

The app supports iOS 18 and later. On-device writing requires a build with Foundation Models, iOS 26 or later and an available Apple Intelligence model. The bridge takes a short question, an optional preset style and a summary of measured facts. It returns plain text. The player checks reported numbers against the evidence and falls back to measured results when an answer is unavailable or fails validation. Check the interpretation against the measurements. The app excludes clips, filenames and custom tape labels from its evidence. Leave personal details out of your question. TinyBERT searches notes. It cannot generate answers. Neither model changes scores.

## Build

Open `desktop/ios/PerceptionStudio.xcodeproj` in Xcode 26 and select an installed iOS simulator. For an unsigned build from the repository root, run

```sh
xcodebuild -project desktop/ios/PerceptionStudio.xcodeproj \
  -target PerceptionStudio -configuration Debug -sdk iphonesimulator \
  CODE_SIGNING_ALLOWED=NO build
```

The Xcode build phase uses the Mac staging helper to verify and package the current player, models and code notices directly from the repository. If a retired asset remains in a prior build, use **Clean Build Folder** and rebuild. There is no copy of the player to maintain in this folder.

## Focused checks

```sh
desktop/ios/check.sh
node desktop/ios/phone-model.cjs
```

The first command validates the project syntax, stages the player, checks the shared manifest and type-checks the Swift sources. It reports a Mac Catalyst fallback when the iPhoneOS SDK is missing. The second uses Playwright with WebKit installed and a loopback server. It tests the phone-only message interface with simulated replies, including free-form questions, optional automatic summaries, cancellation and rejection of unsupported numbers in a synthetic MPEG-TS scan. These checks do not establish a signed iOS build or on-device Apple inference.

## 0.5 iOS feasibility

* **Use the browser today.** Tap **Analyzers → LLM AI 🧠 → Install model** for TinyBERT, compare clips, then open **LLM AI 🧠 → Find notes → Plan an experiment**. The browser can rank measured findings and prepare an editable trial. You decide whether to run it. Automated tests exercised the real model in phone-sized WebKit and Chromium, including cancellation, retry, and WebAssembly fallback after simulated GPU loss.
* **Build the native app with Xcode 26** for Apple Intelligence integration. Install the iOS SDK and a simulator, run the unsigned build above and check that the app opens the bundled demo. The available build environment passed Swift type-checking through Mac Catalyst. WebKit tests used simulated Apple replies. An iOS build, native Apple inference and signed installation remain unverified.

## Current boundary

The shared [static server](../macos/Sources/StaticServer.swift) binds to loopback and serves bundled resources under a new random address for each session. The [on-device Apple model bridge](../macos/Sources/NativeNoteModel.swift) is shared with the Mac. The phone uses the web media path. It has no Mac file grants, native FFmpeg jobs, receiver or Ollama discovery. Links to public documentation open separately on request. Browser storage is scoped to the session origin, so do not rely on tapes or model selections surviving a relaunch. Native export, persistent tape storage, signing and App Store distribution remain separate work.
