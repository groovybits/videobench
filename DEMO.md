# VideoBench test tapes

Select **TapeDeck → Built-in demo reels** and choose **Run reel**. To try your own bitrate or frame size, start with **Encode master**. Keep A fixed and switch between encodes. **Encode copy** lets you see how a second round of compression affects a previously processed picture.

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

The five local modules embed MP4 files as Base64 data. The web player loads each one on demand under the same origin. The Mac app reads only the bundled demo assets. The tapes contain no saved user clips or precomputed scores.
