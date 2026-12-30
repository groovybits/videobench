# Full-file browser export

[The contribution notice](FILE-TS-CONTRIBUTIONS.txt) lists the exact browser sources covered by the file writer grant. Paths under `host/` refer to the root of this checkout. The linked [license text](COPYING.LESSER-2.1) accompanies that notice. The separate host integrations retain their existing terms.

## Custom frame rate and size

For builds with the optional modules, see the [operator steps and file limits](../../PLAYER.md#full-file). The [additional contribution notice](FILE-WRITER-CONTRIBUTIONS.txt) covers the identified original work. The reviewed encoder files for 720 and 1080 have one whitespace-only difference each in this checkout, dated 30 December 2026. The source archive preserves the original bytes alongside the formatted files. The panel, integration code and prior grants keep their existing terms.

In an enabled player open the source section in About or the encoding panel. Unpack **file-writer-source.zip** in an empty directory. Verify its checksums and follow its README for the two FFmpeg builds and local module replacement. Set KIT to the full unpacked directory path. From this checkout, run the following for the optional full-file controls.

```sh
python3 -B tools/serve.py --port 0 --file-ts-preview "$KIT/modules/file-ts/pump.wasm" --native-ts-preview "$KIT/modules/native-ts"
node --test tests/ts-receipt.mjs
```

Stop the server first or use another terminal for the receipt tests. The standard source server and container leave these options off. Only the selected files use the optional modules. The browser still needs a compatible H.264 encoder and writable local storage.

## Rehearse locally

Use the verified full-file module from the matching writer source kit. From the checkout root run the following with your own module path.

```sh
python3 -B tools/serve.py --file-ts-preview /path/to/pump.wasm
```

Open the loopback address the command prints. Load a local 1080p H.264 MP4 with stereo AAC on either deck. Press **ENC** on that tape and choose **Full file**. Check the source name, audio track, estimated space and omissions before choosing **Encode full file**. Use **Save TS** and optionally **Verify saved file**. **Save HLS ZIP** packages the same transport data into a local video-on-demand playlist. Keep the original. A transport stream can include AAC samples trimmed by the source movie.

The file preset keeps both decks and uses the entire source. For a shorter deck replacement, use the separate MPEG-TS preset with a compatible browser and its own transport module. The normal web archive and local server leave full-file export off. The browser verifies the module when opening the file preset. A successful module check alone proves neither encoding support nor available disk space.

## Original-rate limits and checks

For an upright phone recording, try a 1080 × 1920 H.264 MOV with limited-range BT.709 and stereo AAC at 48 kHz. The 1920 × 1080 result has black side bars. If a browser supplies an unsupported color range, the export stops before saving. This happened in the desktop WebKit rehearsal. Test the saved files in a compatible browser such as Chrome.

The source limit is 8 GiB for one video and one audio track. A second audio track or recognized timecode track lowers it to 3.5 GiB. Storage quota and the 250,000-entry limit per track can stop a job sooner. The transport data budget is 8 GiB. To inspect the result from disk, choose **MPEG-TS → Scan B**. Above 256 MiB this shows a packet summary only.

Keep the module and five accompanying downloads from one matching revision together. The player source kit includes the integration changes in `changes/long-file.patch`. To run the generated portrait, save and cleanup check with Chrome, Playwright, FFmpeg and ffprobe available, run the following from the checkout root.

```sh
node tests/ui/file-export.cjs /path/to/pump.wasm
```
