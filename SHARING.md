# Share a VideoBench comparison

Start with a [local copy of VideoBench](README.md#choose-a-way-to-run-it). Save a file and pass it directly to a reviewer, even on a USB drive. You can do this without an account, a paid service or an upload.

## Make a post from a comparison

1. In **Report**, choose **Save CSV**. Open [Share a comparison](https://ensomnia.net/lab/share/) or open [tools/share.html](tools/share.html) from a local checkout. **Try example** shows the built-in Quick test card.
2. Choose the paired CSV. Review the chart of B minus A for matched previews. A negative value means the picture on B has an earlier timestamp. This measures picture timing. Use the A/V sync tab for sound. The chart omits unpaired frames and keeps capture warnings.
3. **Download PNG** for a static post. Or choose **Include the result link** for a read-only chart. The link carries numeric readings and flags. A reader can change the URL, so keep the CSV as your record. If an app strips the part after the #, send the PNG instead.
4. Choose **Add steps to repeat in VideoBench** to include the player link. Put one optional HTTPS viewing URL in **Media link**. Use a direct view path without a login, query or fragment. Standard Google Drive view links ending in `?usp=sharing` or `?usp=drive_link` also work. Only the draft includes this link.
5. Edit the caption and use the controls to change its links. **Copy post** checks the draft again. Review it in your social app before publishing. Attach the PNG where the platform supports images.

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

## Example social post

For a public example, use the built-in reel. You can attach a screenshot or add a link to a report you have cleared for public viewing.

> Can you spot where B skips a picture? Open [VideoBench](https://ensomnia.net/lab/videobench/) and choose **Test Signals → Quick test card → Run reel**. Look for 23 matched pairs, then step back from pair 10 and compare the clocks.
