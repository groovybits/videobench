# Tape workflows for Perception Studio

**Proposed workflow** — Give each program one labeled TapeDeck tape containing its source, every finished encode, cue points and reviews. Load any version on either deck. Ejecting a tape frees the deck and leaves the library intact.

**Available on the web in 1.8.6.** [Keep versions on a tape](PLAYER.md#keep-and-compare-your-work) and save it with the active comparison. The working set belongs to the current tab. The saved copy belongs to this browser profile. A completed direct download can become a source with permission. Continuous recording and an archive shared across devices remain future work.

## Work a shift or make a clip

| Task | Station operator | Creator |
| --- | --- | --- |
| Record | Tune a feed on A. Confirm the program, audio and captions. Monitor another feed or cue a tape on B. | Record a camera take on B or import a local file. Keep the previous take on A. |
| Encode | Make a station copy and a review copy from the recorded master. | Make detailed and phone copies. Try another bitrate without losing earlier versions. |
| Review | Cue both decks at a break. Check speech, graphics, captions and timing. | Compare motion, fine text, orientation and sound on the intended device. |
| Hand over | Leave the approved version, outlet, in and out points, duration, issues and fallback tape for the next shift. | Save a preferred version per destination. Export only selected files and notes. |

## Proposed controls

1. **Monitor.** Open Tuner or Load a URL on either deck. Confirm the source, services, free space and capture limit. Ask before connecting or capturing. Keep microphone and shared audio optional.
2. **Record.** Offer manual start and stop, a timer or the last buffered interval where supported. Show elapsed and retained time separately. Keep retries separate, mark gaps and recover partial takes. Verify the closed file before encoding. Label samples and previews clearly.
3. **Encode.** Choose A → B or B → A from the original or an earlier encode. Preserve the master. Confirm replacement of an occupied deck. Keep both selections on failure or cancellation. Add every finished copy to recent variations.
4. **Pick a target.** Start with **Fine detail** for graphics or fast motion, **Balanced** for general viewing or **Smaller file** for limited bandwidth. For station delivery, check the outlet’s exact format, bitrate, audio and caption requirements. Warn about unsupported settings and lost services before encoding.
5. **Check quality offline.** Keep VMAF off while any input or output is live. For eligible completed files, save the compared versions, range, model, coverage and missing readings. Review playback. Keep **Preferred** separate from **Needs review**, **Approved** and **Hold**. A score never grants approval.
6. **Save and reopen.** Index the shared library by program, date, outlet and status. Save tape ID, revision, source and parent IDs, file digests, program selection, timestamps, settings, both decks and cues. Preserve concurrent revisions. Removing a working variation leaves originals and prior saves intact.
7. **Check release rights.** Tie approval to the exact file, reviewer, outlet and permitted dates. Hold changed, missing or expired material. Require permission before transferring media. Exclude credentials and private URLs from exports.

## Current limits and proposed checks

| Platform | Current boundary | Check with generated material |
| --- | --- | --- |
| Web | Short camera and screen clips stop near 256 MiB. [Storage options](PLAYER.md#compare-a-camera-recording) depend on the browser, available quota and disk space. URL samples are limited to four seconds and 20 MiB. Storage belongs to one profile. | Deny capture, suspend a tab and simulate low space. Confirm both decks survive. Reopen offline. |
| Standalone Mac | UDP and RTP retain up to 32 MiB. Timed capture runs 1–30 seconds within limits. HLS, RTSP and SRT retain up to 30 seconds and 32 MiB. | Receive two local feeds. Stop one, interrupt the other and verify each saved interval. |
| iPhone, iPad and Mac Catalyst | Import saved recordings. The optional Apple encoder accepts up to 120 seconds, 3,600 pictures and 256 MiB. | On physical devices, encode both ways, cancel, reopen and repeat. Check rotation, sound, battery and storage. |
| Local workers | One host queues one to six variants per recipe. | Interrupt a batch. Verify completed copies and their parents. Reject a changed file. |

**First milestone** — Save a source and three encodes, including a second-generation copy. Reopen with two variations cued. Return either deck to the original. Recover a removed copy from an earlier save.

**Future playout** — Play locally for review. The 4.0 concept adds private cueing and taking one deck to air while the other records. Rehearse source loss and standby privately. Scheduled or continuous transmission and 5.0 channel distribution need separate authorization, rights checks and recovery drills. Opening a tape must never start transmission.

## Exercise the web controls

Run the browser checks from the repository root with generated files. These checks disable automatic analysis before loading clips. Repeat the browser checks with the environment variable `VIDEOBENCH_WEBKIT=1` for the mobile WebKit layout.

```sh
node tests/ui/tape-set-store.mjs
for check in tape-set tape-set-ts tape-set-url tape-set-legacy tape-set-capacity tape-set-layout
do
  node "tests/ui/$check.cjs" || exit 1
done
```

Check parent labels and saved selections, program restoration, download consent, older tapes, full tape cancellation, keyboard navigation and small screens. Browser simulation cannot establish camera access on physical devices.
