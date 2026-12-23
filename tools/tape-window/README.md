# GroovyVideoBench tape window

The [archive preview](https://ensomnia.net/hls-video-gallery/bench.html#shelf) uses the shared player. **Tapes** opens a shelf in the current bench. **New window** opens another player with the corresponding tape highlighted. **Load** restores the selection after confirmation if the bench is occupied. Each window has its own transport.

1. Choose a local master or an encode, load both decks, or choose a public pair.
2. Set the cues and analysis length. Run Compare to include a pair map with the saved tape.
3. Open **Tapes**, name the tape and choose **Save tape**. Only the active B variant is copied. The tape includes the full active files even for short analysis windows.
4. Select **Report** to download the saved preview samples, warnings and measured pairs. Loading the files starts a fresh session. Delete a tape from **My tapes** to remove its media and report together.

Storage is opt-in, origin-wide IndexedDB on this browser profile. Anyone using the same profile could see it. Clearing browser data or storage pressure may remove the files. Keep originals. There is no account sync, public upload or sharing of local tapes. Remote URL loads and the synthetic built-in demo cannot be saved. New window links contain an opaque local identifier and require the same browser profile.

## Build and test

Stage the [Rust public gallery](https://github.com/groovybits/hls-video-gallery/tree/main/tools/tape-archive) first. Use the exact VideoBench checkout that supplies the site's /lab/ assets. From this folder run the following with Playwright and Chromium installed.

```sh
python3 build.py /path/to/staged/hls-video-gallery
node check.cjs /path/to/staged/hls-video-gallery
```

The builder reads the normal player markup and module, adjusts asset paths, and appends the optional tape controls. It leaves the ordinary player, its storage policy and the Mac bundle untouched. The test intercepts all requests. It checks that files are requested only after selection and that restoring a tape needs no new media request. It simulates a quota failure while writing the media and checks that no metadata survives the failed save. It retries the save, opens both decks in another window and tests that an incomplete tape cannot load as a single deck. Earlier single-deck saves remain readable.

This is a browser preview. The desktop app still needs persistence and lifecycle checks before integrating this extension.
