// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@main
struct PacketAudioTests {
    static func request(_ packets: [Data], rate: Int = 48000, channels: Int = 2) -> [String: Any] {
        ["rate": rate, "channels": channels, "sizes": packets.map(\.count),
         "bytes": packets.reduce(Data(), +).base64EncodedString()]
    }

    static func samples(_ request: [String: Any]) -> [[Float]] {
        guard let planes = PacketAudio.decode(request) else { fatalError("AAC-LC decode failed") }
        return planes.map { encoded in
            let bytes = Data(base64Encoded: encoded)!
            precondition(bytes.count % 4 == 0)
            return bytes.withUnsafeBytes { raw in
                stride(from: 0, to: bytes.count, by: 4).map { raw.loadUnaligned(fromByteOffset: $0, as: Float.self) }
            }
        }
    }

    static func main() {
        // FFmpeg AAC-LC, 48 kHz stereo, 24 kb/s. Two impulses at 12*1024 + 128
        // and +640. Untrimmed raw decoding includes 1024 samples of encoder delay.
        let silence = Data(base64Encoded: "IRAEYIwc")!
        let burst = [
            "IIwgAjBADg==",
            "IIxExhAly4Pv+r80CYAEwAJgATAAmABMACdmyTs2fJiRFAAASfFJSZwAAfgv+QAAf8iQAgABGEAH",
            "IIxwAgkRtcuBAgfr+r7AhatELVkhZskLNkhZskLNkhZskLNnyUiRQAAEeLcuI9F64AABHuPgYj4a8XAAARzGdI6LTgABwA==",
            "IIwQAjHADg=="
        ].map { Data(base64Encoded: $0)! }
        let packets = Array(repeating: silence, count: 11) + burst
        for start in [0, 5] { // Beginning, then seek with eight packets of preroll.
            let pcm = samples(request(Array(packets.dropFirst(start))))
            precondition(pcm.count == 2)
            for channel in 0..<2 {
                let plane = pcm[channel]
                precondition(plane.count == (packets.count - start) * 1024)
                let peak = plane.indices.max { abs(plane[$0]) < abs(plane[$1]) }!
                precondition(peak == (13 - start) * 1024 + [128, 640][channel])
                precondition(abs(plane[peak] - [Float(0.11033), -0.10765][channel]) < 0.002)
            }
        }

        let mono = Data(base64Encoded: "ARggBw==")!
        for rate in [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000] {
            let pcm = samples(request([mono], rate: rate, channels: 1))
            precondition(pcm == [Array(repeating: 0, count: 1024)])
        }
        let full = samples(request(Array(repeating: silence, count: 64)))
        precondition(full.count == 2 && full.allSatisfy { $0.count == 65536 && $0.allSatisfy { $0 == 0 } })

        let valid = request([mono], channels: 1)
        let invalid: [[String: Any]] = [
            ["extra": 0], ["channels": NSNumber(value: true)], ["channels": 3],
            ["rate": 96000], ["rate": "48000"], ["sizes": []], ["sizes": [Int.max]],
            ["sizes": [1, 3]], ["sizes": [5]], ["bytes": "ARggBw=!"], ["bytes": "ARggBx=="]
        ]
        for changes in invalid {
            precondition(PacketAudio.decode(valid.merging(changes) { _, new in new }) == nil)
        }
        for bad in [[], Array(repeating: silence, count: 65), [Data([0xff, 0xf1])],
                    [silence, Data([0, 0]), silence], [Data(burst[1].prefix(5))], [silence + Data([0])]] {
            precondition(PacketAudio.decode(request(bad)) == nil)
        }
        print("PASS AAC-LC raw packet timing, preroll, stereo order, mono rates and malformed batches")
    }
}
