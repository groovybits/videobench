# VideoBench tape window

The [TapeDeck archive](https://ensomnia.net/hls-video-gallery/bench.html#shelf) uses the shared player. **Tapes** opens a shelf in the current bench. **New window** opens another player with the corresponding tape highlighted. **Load** restores the selection after confirmation if the bench is occupied. Each window has its own transport.

1. Choose a local master or an encode, load both decks, or choose a public pair.
2. Set the cues and analysis length. Run Compare to include a pair map with the saved tape.
3. Open **Tapes**, name the tape and choose **Save tape**. When a working set is present, check the sources and encodes listed below the controls. Saving includes those files and the active report. Remove unused entries first. The tape includes the full active files even for short analysis windows.
4. Select **Report** to download the saved preview samples, warnings and measured pairs. Loading the files starts a fresh session. Delete a tape from **My tapes** to remove its media and report together.

Storage is opt-in, origin-wide IndexedDB on this browser profile. Anyone using the same profile could see it. Clearing browser data or storage pressure may remove the files. Keep originals. There is no account sync, public upload or sharing of local tapes. Direct MP4 or WebM downloads need explicit **Record clip** confirmation before saving. HLS previews and the synthetic built-in demo cannot be saved this way. New window links contain an opaque local identifier and require the same browser profile.

## Build and test

For the hosted sample shelf, stage the [original demo catalog](https://github.com/groovybits/hls-video-gallery/tree/5d5502bcd3da72421af2b5e81b6f07f78334ed3d/tools/tape-archive) first. The [native TapeDeck library](https://github.com/groovybits/tapedeck) has its own server and viewer. Use the exact VideoBench checkout that supplies the site's /lab/ assets. From this folder run the following with Playwright and Chromium installed.

```sh
python3 build.py /path/to/staged/hls-video-gallery
node check.cjs /path/to/staged/hls-video-gallery
```

The builder reads the normal player markup and module, adjusts asset paths, and appends the optional tape controls. It leaves the ordinary player, its storage policy and the Mac bundle untouched. The test intercepts all requests. It checks that files are requested only after selection and that restoring a tape needs no new media request. It simulates a quota failure while writing the media and checks that no metadata survives the failed save. It retries the save, opens both decks in another window and tests that an incomplete tape cannot load as a single deck. Earlier single-deck saves remain readable.

The main web bench and the gallery share a tape database in the same browser profile on the same origin. Mac uses explicit folder access through **Tapes** or the File menu. No browser data is automatically transferred to the app.

## Saved capture warnings

Two previews can both show 11 pictures for B and mean different things. Check the warning alongside the times. If the browser missed a presentation, verify the source with a native decoder before calling it an edit. A clean preview alone cannot prove that the file is intact.

In development, the shelf, load message and downloaded JSON keep the preview warnings. New reports also include both decks’ sample times in microseconds, including unpaired pictures, and selected browser capture counters. Older reports keep their original flags. Loading a tape leaves the old measurements on the shelf so they stay separate from a new comparison.

After building as above, use an H.264-capable Chromium browser. Set `CHROME` to the browser executable if needed. The generated tests require FFmpeg with libx264 and FFprobe on PATH.

```sh
node warnings.cjs /path/to/staged/hls-video-gallery
VIDEOBENCH_DELAY_PAINT=1 node check.cjs /path/to/staged/hls-video-gallery
```

The first command generates two 10 fps clips, checks source timestamps with FFprobe and compares saved results with the live CSV. Deck A has 12 pictures. The test changes only B at 0.5 seconds.

| Condition on B | Retained B pictures | Pairs | Saved notice |
| --- | ---: | ---: | --- |
| Browser callback withheld on both attempts | 11 | 11 | Possible missed presentation |
| Callback withheld once, then delivered on retry | 12 | 12 | No capture warning |
| Source genuinely lacks the picture | 11 | 11 | No capture warning |
| Playback paused during capture | 6 | 6 | Partial preview |

The second command stalls the page once for 280 ms during the **Current** excerpt, forwarding the browser’s callbacks unchanged. In one desktop Chrome run B retained 28 of the usual 30 samples. The saved warning still identified two missed presentations after reload. The count depends on scheduling. This check requires a loss to exercise the warning path. It measures the preview under load, not the file’s quality.

## Reopen the active files

A browser can label an MP4 as QuickTime or generic binary data. The player reads the container header and may create a playback copy with a corrected media type. That copy has no filename. Older saves of this kind showed `undefined` and the shelf refused to load them.

The development shelf saves the original selected files, including only the active B encode. On older tapes with complete but unnamed video data it checks the header before replacing either deck. It uses names such as **Recovered A.mp4** for playback and leaves the stored tape unchanged. The original filename cannot be reconstructed from that copy. Missing media or an unreadable header in a recovered copy leaves the current decks in place.

Run this check from the same staged setup as above.

```sh
node reopen.cjs /path/to/staged/hls-video-gallery
```

The test assigns two different media types to the public **Current** files, picks the second of two encodes and saves a comparison. It verifies both filenames, media types, byte counts and SHA-256 digests, then reloads the page, restores independent start times and runs a fresh comparison. It also exercises playback of an older tape and refuses two incomplete or invalid restores. This is a desktop Chrome page reload. Closing the browser, switching profiles and relaunching the Mac app are separate checks.

## Direct controls in the tape window

The tape window serves player modules from the Labs player directory, including the encoder loaded on first use. To check the staged copy, use the complete gallery fixtures with their poster images and a folder containing the generated AVC reference from [the direct control test](../../tests/ui/direct.cjs).

```sh
node tools/tape-window/direct.cjs "$gallery" "$clips"
```

This opens **Encode**, chooses the reference, makes B and then runs **Run VMAF** on the completed files. It checks that the scoring module stays unloaded until requested.
