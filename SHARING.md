# Share a VideoBench comparison

Start with a [local copy of VideoBench](README.md#choose-a-way-to-run-it). Save a file and pass it directly to a reviewer, even on a USB drive. You can do this without an account, a paid service or an upload.

## Share a video or a chart

For motion, choose **Report → Annotated MP4** while the comparison is open. For a timing chart without video, use **Save CSV** and follow the steps below.

1. Choose **A/B wipe** and move the divider, or pick a single deck or the amplified difference. A missing picture in a single-deck copy displays a slate. Wipe and difference can show either deck at a gap.
2. Select a wide, square or vertical video. **Fit** keeps the entire preview. **Center crop** fills the picture area and may cut off detail.
3. To show one moment, pause there in the player, then enable **Start at the current picture** and set a time limit. Uncheck **Include available scores** for timing and picture numbers alone. Check the first picture and the length.
4. For captions or teletext, first select a service in **MPEG-TS → Captions**. In **Annotated MP4**, choose A or B under **Burn in text** to add that service permanently to the picture. Only linked services with readable text are offered. Each cue follows its tape's picture time. Missing pictures, clears and interrupted cues show no text. The setting starts **Off** each time, even with saved settings or a live overlay.
5. **Sound** starts at **Silent** every time. Choose tape A or B for audio from a local MOV, MP4 or selected transport program with one compatible AAC-LC track. The clip needs a continuous picture clock on that tape. If a picture is missing, shorten the clip or use the other tape. Only complete audio packets within the excerpt are copied. You may hear a brief silence of up to one AAC packet at each end.
6. Choose **Make review copy → Save MP4**. Watch and listen to the saved file before sharing. The file has no separate caption track. Clocks for both tapes and unscored gaps remain visible. The export uses H.264 in supported browsers and is limited to 2 minutes, 3,600 pictures and 64 MiB.

## Make a post from a comparison

1. In **Report**, choose **Save CSV**. Open [Share a comparison](https://ensomnia.net/lab/share/) or open [tools/share.html](tools/share.html) from a local checkout. **Try example** shows the built-in Quick test card.
2. Choose the paired CSV. Review the chart of B minus A for matched previews. A negative value means the picture on B has an earlier timestamp. This measures picture timing. Use the A/V sync tab for sound. The chart omits unpaired frames and keeps capture warnings.
3. **Download PNG** for a static post. Or choose **Include the result link** for a read-only chart. The link carries numeric readings and flags. A reader can change the URL, so keep the CSV as your record. If an app strips the part after the #, send the PNG instead.
4. Choose **Add steps to repeat in VideoBench** to include the player link. Put one optional HTTPS viewing URL in **Media link**. Use a direct view path without a login, query or fragment. Standard Google Drive view links ending in `?usp=sharing` or `?usp=drive_link` also work. To share the media without the chart or the post, choose **Copy media link only**. Check file access with the storage provider. Revoking access to media cannot recall copied text or a separate result link.
5. Edit the caption and use the controls to change its links. **Copy post** checks the draft again. Review it in your social app before publishing. Attach the PNG where the platform supports images.

### Optional help with the opening line

Open **Writing help** to see the exact measurements the browser would use. **Suggest a question** asks an already available on-device language model for one question in English. The prompt includes the matched pair count and the minimum and maximum B minus A clock differences. Your draft, links, filenames, CSV rows and clips stay out of the prompt. If the browser needs a model download or cannot offer a suggestion, keep writing in **Edit your post**.

Check the full preview. VideoBench keeps your draft and restores any missing measurement and warning lines from the chart. **Dismiss** leaves your text alone. **Use this draft** puts the preview in the editor for further changes. Editing the post or links, or changing reports, clears a pending suggestion. Only **Copy post** copies the draft.

## Choose what to send

| What should the reader do? | What to share |
| --- | --- |
| Read the result | In **Report**, choose **Print** and save a PDF if your print dialog offers it. A cropped screenshot also works as a static view. Keep the time range and any capture warnings visible. |
| Check the numbers | After matching pictures, choose **Report → Save CSV** for paired preview measurements. For full-file VMAF scores, use **VMAF → Save CSV**. |
| Reopen a VMAF report | After a fresh run, choose **VMAF → Save JSON**. The recipient can choose **VMAF → Open a saved report → Choose report** with both decks empty. |
| Give a personal rating | Have reviewers load the same files in the same A/B order with the same settings and time range. Each reviewer scores pairs under **Ratings**, then chooses **Share & collect ratings → Share mine**. Use **Collect ratings** to [combine the replies](EXPERIMENTS.md#share-and-collect-ratings). A reply contains votes, timestamps and identifiers. The clips stay separate. |
| Recreate the comparison | Send a [link to VideoBench](https://ensomnia.net/lab/videobench/) and the steps to repeat. For your own material, include the player version, deck order, start times, length and analyzer settings. Reviewers need access to the same files. Include the [encoder recipe](EXPERIMENTS.md#save-a-recipe-for-mac-or-cli) if they will make a new encode. |

The player link opens the bench. Your local files, saved tapes and results stay on your device.

## Share a link through your own storage

1. Open the export and check what others will see. Remove private filenames, notes and pictures you lack permission to share.
2. Upload just the selected export to Google Drive or another file service. Give your reviewers read access and copy the restricted link. For a private handoff, send an expiring S3 or MinIO URL directly to the intended recipient. Anyone who receives a [presigned URL](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) may gain access while it remains valid. Keep it out of posts. Keep [TapeDeck backups](https://github.com/groovybits/tapedeck/blob/main/docs/native-storage.md), buckets and credentials private.
3. Check access as the intended recipient and as a signed-out visitor. Confirm the audience in [Drive sharing settings](https://support.google.com/drive/answer/7166529?hl=en) or your own storage service. VideoBench never opens the URL and cannot tell whether the path itself grants access or reveals a private name. If unsure, omit the media link and share only the chart. Check your provider's storage and transfer costs.

The storage provider controls downloads. Removing public access can leave an existing signed link usable until it expires. Check both links separately. In the [offline MinIO check](tests/sharing/check_minio_access.py), deleting an unversioned file stopped the old link, but putting a new revision at the same path made that link work again. Use a new path for the replacement and grant access separately. A downloaded copy and a copied chart link remain with the recipient.

## Reopen a comparison after a handoff

1. Get the two original clips and the author's A/B order, start times, analysis length and AVC preview setting. The chart link carries numbers and warning flags. A shared filename or URL can point to a newer revision.
2. In the browser player, open **Analyzers** and turn off **Analyze on load** before choosing the clips. Enter the settings and choose **Analyze**. Check the exported CSV against the author's copy. To keep your result on this device, choose **Saved results → Save current result**.
3. Return to the same site in the same browser profile, select the two clips and restore the settings. Choose **Saved results → Reopen result**. Renaming the files is fine. If no result matches, check the revisions and deck order before running another analysis.

The author's local comparisons and ratings stay in their browser. Clearing site data can erase saved results. Keep the original clips and exported reports separately.

## Example social post

For a public example, use the built-in reel. You can attach a screenshot or add a link to a report you have cleared for public viewing.

> Can you spot where B skips a picture? Open [VideoBench](https://ensomnia.net/lab/videobench/) and choose **Test Signals → Quick test card → Run reel**. Look for 23 matched pairs, then step back from pair 10 and compare the clocks.
