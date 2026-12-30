# VideoBench test tapes

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install](INSTALL.md) · [Check device support](PLAYER.md#what-can-i-do-on-this-device)

## Try three checks without a recording

1. **Test Tapes → Quick test card → Run reel** should produce 23 pairs. Select **Gaps** and step back from pair 10 to see an extra picture on A.
2. Try **Pulse** at low volume. The pictures match. Watch the left and right meters switch sides between decks.
3. Run **Heavy compression**. Drag the wipe over moving detail and check the **VMAF** graph when scoring finishes. Repeat with [your own camera recording](PLAYER.md#compare-a-camera-recording).

## More web Test Tapes

The [web shelf](https://ensomnia.net/lab/videobench/#test-tapes) can add 44 on-demand exercises to the 34 built-in choices. The size next to a title describes the media. Browsing loads short descriptions and stills. Only a request for a recording loads the media. The player checks its size and SHA-256 before using it.

* **Clean transport** on A and **Audio gap with clean counters** on B illustrate why clean packet counts alone do not guarantee continuous sound. Check the audio track near the three-second mark. Start with the volume low.
* **Faults on program 202 only** isolates a continuity error on picture PID 512 and three transport error flags on audio PID 513. Compare programs 101 and 202. Use **Save .ts** for an independent check.
* **4 min 48 s with five incidents** contains 264,246 packets. The expected totals are 18 transport error flags, two continuity errors and one CRC error. They describe the file as a whole. Use the five times in the exercise to investigate individual events.
* **12 scenes with two cuts** loads a 96-second A and a 93-second B. Look near 20 s and 58 s on B. **24 to 50 fps with letterboxing** combines a rate change, picture padding and an audio delay. **Encode master** or **Encode copy** opens just the requested side in A for another encode.

Open **Source and experiment** for steps, the clean control when available, credits and changes. Descriptions give the known contents of the files. A decoder may support inspection only. Some faults require detailed analysis beyond the basic counters. The added recordings are hosted separately from the offline examples.

The Big Buck Bunny excerpts and stills use video by the Blender Foundation, (c) copyright 2008, Blender Foundation / www.bigbuckbunny.org. The [source film](https://peach.blender.org/about/) is licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The excerpts are resized and recompressed with replacement sync tones. The tests include cuts and damaged transport packets. See the [full attribution and edits](https://ensomnia.net/lab/videobench/test-tapes/CREDITS-3e62f3444e.txt).

## Make your own copy

Select **Test Tapes**. To try your own bitrate or frame size, start with **Encode master**. Keep A fixed and switch between encodes. **Encode copy** lets you see how a second round of compression affects a previously processed picture.

Filter the shelf by **Scenes**, **Picture**, **Audio**, **Timing** or **MPEG-TS**. Choose **All** to see every tape. Open **Source and experiment** for a suggested check and the source of the selected signal. For captions, use **MPEG-TS** and the caption reel. Check CC1 and 708 service 1 against the flashes, then compare the 500 ms delay and the separate interrupted signal.

## Four-second exercises

In the web player, open **Test Tapes**, choose a filter and a tape, then press **Run reel**. Each of these 15 exercises has a master on A and a copy on B. The times below describe the files. Preview sampling can miss a short event.

| Filter | Tape | What to look for |
| --- | --- | --- |
| Scenes | Hard cuts · 1 s and 3 s | Three shots. In [Graphs](PLAYER.md#see-scenes-on-a-graph), check the readings on either side of each cut. |
| Scenes | One cut per second | Four shots with cuts at 1, 2 and 3 s. B uses heavier compression. |
| Scenes | Cross dissolve | Watch the sunset blend into its reflection from 1.5 to 2.5 s. |
| Scenes | Fade through black | At 2 s the picture is black. The audio continues. |
| Scenes | Brief exposure lift | A three-frame pulse starts at 2 s. The same shot continues afterward. |
| Picture | Portrait · Pillars | B crops 5% from each edge. Compare the side bars and the round target. |
| Picture | Wide · Letterbox | The same crop changes the bars above and below the picture. |
| Picture | Color edges | Follow the moving stripes from 16 pixels wide down to one. Which colors merge first on B? |
| Picture | White steps | A has 16 bright steps. B clips the brightest five to one level. |
| Picture | Line resolution | B goes down to 320 × 180 and back to 640 × 360. Compare the finest lines. |
| Timing | Stepped pan | Both files run at 30 fps. B holds each position for three frames, giving ten moves per second. |
| Audio | Sync · 100 ms late | The circles flash at 0.5, 1.5, 2.5 and 3.5 s. The first tone starts at 0.5 s on A and 0.6 s on B. |
| Audio | Missing right channel | A alternates sides each second. B is silent from 1 to 2 s and 3 to 4 s. |
| Audio | Half-second dropout | B loses both channels from 1.5 to 2 s while the picture continues. |
| Audio | Level staircase | A drops about 6 dB at 1, 2 and 3 s. Compare the middle of each second with steady B. |

**Rebuild or check locally.** Use Python 3.11+, FFmpeg and ffprobe. The [generator](tests/ui/build-bench-reels.py) also needs Pillow and libx264. Give it a new directory. The [checker](tests/ui/check-bench-reels.py) reads the bundled movies and thumbnails in `lab/videobench/`.

```sh
python3 -IB tests/ui/build-bench-reels.py NEW_DIRECTORY
python3 -IB tests/ui/check-bench-reels.py
```

## Motion and rate conversion

Both tests use 640 × 360 H.264 MP4 with limited-range BT.709 color. Each lasts four seconds. Sizes below describe the two media files together, before packaging for the browser.

| Test | Source and sound | What to check |
| --- | --- | --- |
| Water cut · 944 kB | Two seconds each of the public-domain [River and Avocets excerpts](#four-second-picture-tests), without sound | A runs at 30 fps. B keeps pictures 0, 2, …, 118 at 15 fps. Both cut at exactly two seconds. |
| Night drive · 655 kB | Generated night road with stereo 440 Hz and 880 Hz test tones | A and B have 120 pictures at 30 fps. B uses CRF 39 and the original AAC packets. Look for lost detail near the lights. |

Rebuild offline with `python3 -IB tests/ui/build-motion-reels.py NEW_DIRECTORY`. Check the bundled pairs with `python3 -IB tests/ui/check-diagnostic-reels.py`.

## Four diagnostic tapes

Each pair lasts four seconds. Open **Test Tapes**, choose a tape and press **Run reel**. Use **Encode master** for a clean starting point.

| Tape | What changed on B | How to check |
| --- | --- | --- |
| Express | A 24 fps train passes at 30 fps with 24 repeated pictures. | Step through the windows. Count distinct pictures separately from repeated ones. |
| Orbit | The picture freezes at two seconds. The next 12 pictures are missing, then the clock catches up. | Listen for continuous sound during the hold and inspect the first picture after it. |
| Pulse | The left and right channels trade places. The pictures stay identical. | Start at low volume and compare the channel lights with the tones. |
| Lanterns | The sky darkens and shadows lose detail. All 120 pictures keep their original order. | Compare the waveform floor on each deck. A matcher may have trouble verifying dark pictures. |

These generated H.264 tapes use limited-range BT.709 at 640 × 360 with 48 kHz stereo AAC. Run `python3 tests/ui/build-diagnostic-reels.py OUTPUT` to generate the modules and thumbnails in a new directory. Run `python3 tests/ui/check-diagnostic-reels.py` to decode the installed copies and check timestamps, colors, channels, repeats and freeze boundaries.

## Four-second picture tests

Each master is a 640 × 360 progressive H.264 MP4 with limited-range BT.709 tags. At 30 fps, all 120 pictures in A have corresponding pictures in B. The copy was encoded from A in order, with no cuts or frame rate change. Compare how many pairs the matcher verifies against that known count. Slow motion and nearly identical neighboring pictures can leave positions unresolved even when the file contains every frame. Check the scored count alongside VMAF.

| Test | What to inspect | Sound |
| --- | --- | --- |
| Sails | Pause on diagonal lines, then step through the sail crossing the waves. | Stereo tones |
| Night | Check the sky for banding and look for stars disappearing near the horizon. | Stereo tones |
| News | Follow the ticker and compare thin moving letter strokes. | Stereo tones |
| River | Compare the riverbank, sandbars and fine texture during the camera move. | Video only |
| Avocets | Watch wing motion and moving reflections in the water. | Video only |

Ensomnia Labs generated Sails, Night and News with separate 440 Hz left and 880 Hz right tones. Start with low volume. A uses x264 CRF 14. B uses CRF 42 and copies the 48 kHz AAC track unchanged.

The two nature pairs and their previews come from these U.S. public-domain sources. A uses CRF 18, B uses CRF 34. Both shots were resized and retimed, and source audio was excluded. The U.S. Geological Survey does not endorse this product.

- [Green River at Ouray National Wildlife Refuge](https://www.usgs.gov/media/videos/aerial-footage-green-river-ouray-national-wildlife-refuge), U.S. Geological Survey, Fort Collins Science Center, July 8, 2025. The shot starts around 19 seconds and uses the full picture.
- [American Avocets at Ash Meadows National Wildlife Refuge](https://www.usgs.gov/media/videos/american-avocets-ash-meadows-national-wildlife-refuge), Peter Pearsal, U.S. Geological Survey, August 15, 2024. The shot starts around 13 seconds. It uses every second frame and a fixed 1504 × 846 crop around the birds. The source had no explicit color tags. This test assumes limited-range BT.709.

### Rebuild locally

Use Python 3, FFmpeg with libx264, FFprobe and cwebp. The field builder checks the original MP4 downloads against their SHA-256 values before encoding. Both builders work offline and verify timing and format. Use new output folders.

```sh
python3 -IB tests/ui/build-practice-reels.py studio-output
python3 -IB tests/ui/build-field-reels.py --river P0750075_-_Trim2.mp4 --avocets AmericanAvocets_bathing.mp4 --out field-output
```

Compare the generated modules with the matching files in `lab/videobench/`. The preview for each reel is stored there with a `signal-` prefix. Run `node tests/ui/practice-reels.cjs` for the browser check.

## Ten-second picture and sound tests

The ten-second master is a 1280 × 720 progressive H.264 MP4 at 24 fps, limited-range BT.709 with 48 kHz stereo AAC. The player loads only the requested files. It measures the clips on the device. Preview sampling and full-file VMAF use separate passes. A missing preview callback alone cannot establish a dropped frame.

| Tape | What changed in B | Where to look |
| --- | --- | --- |
| Heavy compression | H.264 CRF 39 | Look for lost detail in the night lights, unstable line edges on the train and bands in the aurora. |
| 6 missing frames | Pictures 96 through 101 were cut and later pictures move 250 ms earlier. The audio keeps playing and ends 250 ms early. | The burned-in clock jumps from 00:00:03:23 to 00:00:04:06. Find the break and check the new offset. |
| Audio 200 ms late | B starts with 200 ms of silence. The last 200 ms of audio are trimmed. | Listen to the first click and inspect audio timing. |
| 720p to 360p | The copy is reduced to 640 × 360 using Lanczos. | Compare the resolution targets and the fine carriage lines after scaling. |
| Quick test card | Short preview-only check with one missing sample. | Use this to test stepping and gap review without loading the videos. |

The three controlled changes also use lossy H.264 encoding. Compare the selected pictures and scored counts alongside any mean. The test card and music are illustrative. They are unsuitable for calibrating a display or measuring absolute sound level.

## Footage and production

| Master frames | Picture source |
| --- | --- |
| 0–35 | Ensomnia Labs moving test card |
| 36–107 | NASA, [ISS Timelapse, West Coast of the Americas](https://science.nasa.gov/svs/iss-timelapse-west-coast-of-the-americas/). Excerpt starting at 11.4 s, played at 24 fps with adjusted contrast, gamma and saturation. |
| 108–179 | Last Express, an original animated sunset train scene with moving poles, water and petals |
| 180–239 | NASA, [ISS Timelapse, Aurora Australis](https://science.nasa.gov/svs/iss-timelapse-aurora-australis/). Excerpt starting at 10.3 s, played at 24 fps. |

Ensomnia Labs assembled the excerpts with source timecode and a new instrumental track generated with Sound. NASA supplied the two image sequences. See the [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/). NASA has no role in this product.

The movie modules embed MP4 files as Base64 data. The web player loads each one on demand under the same origin. The Mac app reads only the bundled demo assets. The tapes contain no saved user clips or precomputed scores.
