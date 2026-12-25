# Share a VideoBench comparison

Start with a [local copy of VideoBench](README.md#choose-a-way-to-run-it). Save a file and pass it directly to a reviewer, even on a USB drive. You can do this without an account, a paid service or an upload.

## Make a post from a comparison

1. In **Report**, choose **Save CSV**. Open [Share a comparison](https://ensomnia.net/lab/share/) or open [tools/share.html](tools/share.html) from a local checkout. **Try example** shows the built-in Quick test card.
2. Choose the paired CSV. Review the chart of B minus A for matched previews. A negative value means the picture on B has an earlier timestamp. This measures picture timing. Use the A/V sync tab for sound. The chart omits unpaired frames and keeps capture warnings.
3. **Download PNG** for a static post. Or choose **Include the result link** for a read-only chart. The link carries numeric readings and flags. A reader can change the URL, so keep the CSV as your record. If an app strips the part after the #, send the PNG instead.
4. Choose **Add steps to repeat in VideoBench** to include the player link. Add an optional HTTPS viewing link to material you can share. The link to your media appears only in the caption. Keep signed download links out of public posts.
5. Edit the text, choose **Copy post**, and review it in your social app before publishing. Attach the PNG where the platform supports images.

## Choose what to send

| What should the reader do? | What to share |
| --- | --- |
| Read the result | In **Report**, choose **Print** and save a PDF if your print dialog offers it. A cropped screenshot also works as a static view. Keep the time range and any capture warnings visible. |
| Check the numbers | After matching pictures, choose **Report → Save CSV** for paired preview measurements. For full-file VMAF scores, use **VMAF → Save CSV**. |
| Reopen a VMAF report | After a fresh run, choose **VMAF → Save JSON**. The recipient can choose **VMAF → Open a saved report → Choose report** with both decks empty. |
| Give a personal rating | Have reviewers load the same files in the same A/B order with the same settings and time range. Each reviewer scores pairs under **Report → Your ratings**, then chooses **Share & collect ratings → Share mine**. Use **Collect ratings** to [combine the replies](EXPERIMENTS.md#share-and-collect-ratings). A reply contains votes, timestamps and identifiers. The clips stay separate. |
| Recreate the comparison | Send a [link to VideoBench](https://ensomnia.net/lab/videobench/) and the steps to repeat. For your own material, include the player version, deck order, start times, length and analyzer settings. Reviewers need access to the same files. Include the [encoder recipe](EXPERIMENTS.md#save-a-recipe-for-mac-or-cli) if they will make a new encode. |

The player link opens the bench. Your local files, saved tapes and results stay on your device.

## Share a link through your own storage

1. Open the export and check what others will see. Remove private filenames, notes and pictures you lack permission to share.
2. Upload just the selected export to Google Drive or another file service. Give your reviewers read access and copy the restricted link. With S3 or MinIO, you can use an expiring download link for one object. Anyone who gets that link may be able to use it until it expires. Keep [TapeDeck backups](https://github.com/groovybits/tapedeck/blob/main/docs/native-storage.md), buckets and credentials private.
3. Test access as a recipient. Send the link directly or paste it into a post for the intended audience. You choose when to post. Check your provider's storage and transfer costs.

## Example social post

For a public example, use the built-in reel. You can attach a screenshot or add a link to a report you have cleared for public viewing.

> Can you spot where B skips a picture? Open [VideoBench](https://ensomnia.net/lab/videobench/) and choose **Test Signals → Quick test card → Run reel**. Look for 23 matched pairs, then step back from pair 10 and compare the clocks.
