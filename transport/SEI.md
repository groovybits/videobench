# Check picture metadata on recorded AVC and HEVC

A transcode can preserve every matched picture and drop the signals carried alongside those pictures. In one generated HEVC to AVC test, FrameAlign paired 25 of 25 pictures. The source had nine supplemental enhancement information (SEI) messages. The filter deliberately stripped the output messages. The picture match by itself would have missed that change.

## Try the controls

[Build the transport reader](BUILD.md). From this directory, with FrameAlign and FFmpeg on your path, run the following commands. Use a fresh directory for each saved run.

```sh
./run.sh
python3 -IB prove_sei_report.py --save build/sei-demo
python3 -IB examples/compare.py --json reference.ts candidate.ts > compared.json
```

In the development player open **Streams → Open transport report**. Choose a generated report from the table or your own comparison. Open **Picture metadata · SEI**. Select **Next picture with SEI** on either side to move the shared picture selector to that deck’s next message. Step through multiple messages on a single picture with **Next message**. **Check original recordings** verifies both file identities.

| Report | What to check |
| --- | --- |
| `avc.json` and `hevc.json` | On picture 1, the A deck carries a CEA-608 marker and B carries a CEA-708 marker. A second message of type 511 has 300 bytes. Both share a header that starts two packets after the PES anchor. |
| `transcode.json` | A carries mastering display and content light metadata. B has no SEI. All 25 picture pairs remain. The program and PID also change. |

`python3 -IB prove_compare.py --browser` checks the two-deck controls and phone-width layouts. See [comparison settings](COMPARE.md) for the browser dependencies.

## Read the evidence

The reader accepts one uninterrupted video selection per recording. FFprobe and the program map must agree on the codec. A picture joins a video packet by the source packetized elementary stream (PES) position and its original 90 kHz presentation timestamp. The location of the NAL header can differ from the PES start. This preserves coding order and display order independently. A missing or ambiguous association carries a null picture index. A PES may contain several pictures, so the association identifies a timestamp anchor and cannot prove the full display lifetime of a message.

The optional `decks[i].sei` array contains one row per observed message. Fields in order are picture index, NAL packet index, absolute NAL header byte, PES packet index, raw 33-bit PTS, NAL class, payload type, unescaped payload length and classification. Positions start at zero. An empty list means no messages were observed. An absent field means the report did not measure this deck. The browser compares message types, classifications, sizes and multiplicities on the selected pair. Equal structures do not guarantee equal payloads.

The [Rust reader](sei.rs) accepts Annex B AVC and HEVC prefix or suffix messages. Each escaped SEI NAL is bounded to 64 KiB and 256 messages. The reader discards partial data across discontinuities. It recognizes registered and unregistered data, common caption and HDR markers, and preserves unknown types numerically. Reports omit the payload and UUID. Caption text is excluded by default. The [opt-in decoder](CAPTIONS.md) adds CEA-608 and [CEA-708](DIGITAL.md) observations in separate tracks. A caption marker alone cannot establish service, text, rendering, or compliance. No metadata observation adds a picture pair.

To inspect the raw locations without comparing recordings, use `target/debug/examples/sei input.ts PROGRAM [VIDEO_PID]`. Consume its TSV only after successful exit. A row includes the NAL location, program, PID, segment, PES packet, PTS, NAL class, type, size and classification. Incomplete or malformed input can fail after an earlier row has been printed.
