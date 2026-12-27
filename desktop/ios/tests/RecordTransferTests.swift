// SPDX-License-Identifier: LGPL-2.1-or-later
import CoreMedia
import Foundation

// Optional input is a generated, short, 48 kHz mono AAC and BT.709 movie.
@main @MainActor enum RecordTransferTests {
    static func checkPictureTimes() throws {
        func reject(_ rate: Float, _ end: CMTime, audio: Int = 0) throws {
            do {
                _ = try CameraTimeline.continuous(rate: rate, end: end, audioCount: audio)
                fatalError("Accepted unsupported picture timing")
            } catch is AppleMovie.Failure {}
        }
        for fps: Int32 in [24, 25, 30, 50, 60] {
            let second = CMTime(value: 1, timescale: 1)
            let clock = try CameraTimeline.continuous(rate: Float(fps), end: second, audioCount: 48_000)
            precondition(clock.starts.count == fps && clock.end == second && clock.scale == fps)
        }
        for scale: Int32 in [24_000, 30_000, 60_000] {
            let rate = Float(scale) / 1001
            let step = CMTime(value: 1001, timescale: scale)
            let end = CMTime(value: 1001, timescale: 1000)
            for reported in [rate.nextDown, rate, rate.nextUp] {
                let clock = try CameraTimeline.continuous(rate: reported, end: end, audioCount: 48_048)
                precondition(clock.starts.count == scale / 1000 && clock.end == end && clock.scale == scale)
                for (index, start) in clock.starts.enumerated() {
                    precondition(start == CMTime(value: Int64(index) * 1001, timescale: scale))
                    precondition(clock.hold(index) == step)
                }
            }
            // One more picture can put the movie endpoint between audio samples.
            let silent = try CameraTimeline.continuous(rate: rate, end: end + step, audioCount: 0)
            precondition(CMTimeConvertScale(silent.end, timescale: silent.movieScale, method: .default) == end + step)
            // Camera tracks may stop between adjacent AAC sample times.
            for count in [48_047, 36_048] {
                let audio = try CameraTimeline.continuous(rate: rate, end: end, audioCount: count)
                precondition(audio.audioCount == count && audio.end == end)
            }
            let floor = CMTimeConvertScale(end + step, timescale: 48_000, method: .roundTowardZero)
            let short = try CameraTimeline.continuous(rate: rate, end: end + step, audioCount: Int(floor.value))
            precondition(short.audioCount == floor.value && short.starts == silent.starts)
            try reject(rate, end, audio: 36_047)
            try reject(rate, end, audio: 48_049)
            try reject(rate, end + CMTime(value: 1, timescale: scale))
            try reject(rate, end + CMTime(value: 1, timescale: 240_000))
            try reject(rate.nextUp.nextUp, end)
            try reject(rate, CMTime(value: 3601 * 1001, timescale: scale))
        }
        print("PASS whole and fractional movie clocks, exact holds, partial frames and audio limits")
    }

    static func main() async throws {
        try checkPictureTimes()
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: dir) }
        let scratch = RecordTransfer.prepare(dir)
        let unrelated = scratch.appendingPathComponent("VideoBench-" + UUID().uuidString)
        try fm.createDirectory(at: unrelated, withIntermediateDirectories: false)
        let abandoned = RecordTransfer(root: scratch)
        _ = try await abandoned.receive(["op": "start", "codec": "h264", "container": "mov",
                                         "size": 64, "bitrateKbps": 1500, "keepAudio": false])
        _ = RecordTransfer.prepare(dir)
        let kept = try fm.contentsOfDirectory(atPath: scratch.path)
        precondition(kept == [unrelated.lastPathComponent])
        abandoned.cancel()
        try fm.removeItem(at: scratch)
        let transfer = RecordTransfer(root: dir)
        let n = RecordTransfer.chunk
        let start: [String: Any] = ["op": "start", "codec": "h264", "container": "mp4",
                                    "size": n + 19, "bitrateKbps": 4000, "keepAudio": true]
        func request(_ delta: [String: Any]) -> [String: Any] { start.merging(delta) { _, new in new } }
        func empty() throws {
            let items = try fm.contentsOfDirectory(atPath: dir.path)
            precondition(items.isEmpty, "left temporary media behind")
        }
        func reject(_ message: [String: Any]) async throws {
            do {
                _ = try await transfer.receive(message)
                fatalError("accepted an invalid request")
            } catch is AppleMovie.Failure {}
        }
        func begin(_ size: Int) async throws -> String {
            let reply = try await transfer.receive(request(["size": size])) as! [String: Any]
            let id = reply["id"] as! String
            precondition(UUID(uuidString: id) != nil && reply["progress"] as? Bool == true)
            return id
        }
        func append(_ id: String, _ offset: Int, _ data: Data) -> [String: Any] {
            ["op": "append", "id": id, "offset": offset, "base64": data.base64EncodedString()]
        }
        func close(_ id: String) async throws {
            let ok = try await transfer.receive(["op": "close", "id": id]) as? Bool
            precondition(ok == true)
        }
        for delta: [String: Any] in [
            ["op": "open"], ["container": "../mov"], ["codec": "unknown"], ["url": "remote"],
            ["size": -1], ["size": 1.5], ["size": RecordTransfer.maxInput + 1], ["size": true],
            ["bitrateKbps": "4000"], ["bitrateKbps": 4001], ["keepAudio": 1], ["keepAudio": NSNull()]
        ] { try await reject(request(delta)) }
        try empty()
        var first = Data(count: n)
        first.replaceSubrange(4..<8, with: "ftyp".utf8)
        let id = try await begin(n + 19)
        try await reject(start)
        try await close(UUID().uuidString)
        _ = try await transfer.receive(append(id, 0, first))
        try await reject(append(id, 0, first))
        try empty()
        let stale = try await begin(n + 19)
        try await reject(["op": "read", "id": id, "offset": 0])
        try await reject(["op": "encode", "id": stale])
        try empty()
        for (offset, bytes) in [(0, Data(count: n)), (1, first), (0, first.dropLast())] {
            let bad = try await begin(n + 19)
            try await reject(append(bad, offset, bytes))
            try empty()
        }
        let partial = try await begin(n + 19)
        _ = try await transfer.receive(append(partial, 0, first))
        try await close(partial)
        try await close(partial)
        try empty()
        let corrupt = try await begin(n + 19)
        _ = try await transfer.receive(append(corrupt, 0, first))
        _ = try await transfer.receive(append(corrupt, n, Data(count: 19)))
        try await reject(["op": "encode", "id": corrupt])
        try empty()
        print("PASS recording protocol, bounds, stale IDs, partial cleanup and malformed movie")

        guard CommandLine.arguments.count == 2 else { return }
        let source = URL(fileURLWithPath: CommandLine.arguments[1])
        let media = try Data(contentsOf: source)
        for cancel in [true, false] {
            let job = try await begin(media.count)
            for offset in stride(from: 0, to: media.count, by: n) {
                let bytes = media.subdata(in: offset..<min(offset + n,media.count))
                _ = try await transfer.receive(append(job, offset, bytes))
            }
            let result = Task { @MainActor in
                let response = try await transfer.receive(["op": "encode", "id": job]) as! [String: Any]
                precondition(response["hasAudio"] as? Bool == true)
                return response["bytes"] as! Int
            }
            await Task.yield()
            if cancel {
                try await close(job)
                do { _ = try await result.value; fatalError("cancelled movie was delivered") }
                catch is CancellationError {}
                catch is AppleMovie.Failure {}
            } else {
                let size = try await result.value
                var output = Data()
                while output.count < size {
                    let packet = try await transfer.receive(["op": "read", "id": job, "offset": output.count]) as! String
                    let bytes = Data(base64Encoded: packet)!
                    precondition(bytes.count == min(n, size - output.count))
                    output.append(bytes)
                }
                precondition(output[4..<8].elementsEqual("ftyp".utf8))
                try await reject(["op": "read", "id": job, "offset": 0])
                try await close(job)
                print("PASS native cancel, encode and bounded readback", media.count, "→", size)
            }
            try empty()
            let unchanged = try Data(contentsOf: source)
            precondition(unchanged == media)
        }
    }
}
