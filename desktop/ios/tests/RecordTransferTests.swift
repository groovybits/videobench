// SPDX-License-Identifier: LGPL-2.1-or-later
import AVFoundation
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation

// Optional input is a generated, short, 44.1 or 48 kHz mono or stereo AAC and BT.709 movie.
@main @MainActor enum RecordTransferTests {
    static func checkCameraRotations() throws {
        func buffer(_ width: Int, _ height: Int) -> CVPixelBuffer {
            var pixel: CVPixelBuffer?
            let result = CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
                                             nil, &pixel)
            precondition(result == kCVReturnSuccess)
            return pixel!
        }
        // Mark each corner on Y and both bytes of every CbCr pair. Use a
        // non-square image with padded rows. Order is TL, TR, BL, BR.
        func corners(_ pixel: CVPixelBuffer, write: Bool = false, expected: [Int]) {
            let status = CVPixelBufferLockBaseAddress(pixel, [])
            precondition(status == kCVReturnSuccess)
            defer { CVPixelBufferUnlockBaseAddress(pixel, []) }
            for plane in 0..<2 {
                let width = CVPixelBufferGetWidthOfPlane(pixel, plane)
                let height = CVPixelBufferGetHeightOfPlane(pixel, plane)
                let stride = CVPixelBufferGetBytesPerRowOfPlane(pixel, plane)
                let data = CVPixelBufferGetBaseAddressOfPlane(pixel, plane)!.assumingMemoryBound(to: UInt8.self)
                for (corner, marker) in expected.enumerated() {
                    let x = corner % 2 * (width - 1), y = corner / 2 * (height - 1)
                    for component in 0...plane {
                        let offset = y * stride + x * (plane + 1) + component
                        let value = UInt8(20 + 40 * marker + 10 * plane + component)
                        if write { data[offset] = value }
                        else { precondition(data[offset] == value) }
                    }
                }
            }
        }
        let size = CGSize(width: 32, height: 18)
        let source = buffer(32, 18)
        corners(source, write: true, expected: [0, 1, 2, 3])
        let cases: [(CGAffineTransform, Bool, [Int])] = [
            (.identity, false, [0, 1, 2, 3]),
            (.init(a: 0, b: 1, c: -1, d: 0, tx: 18, ty: 0), true, [2, 0, 3, 1]),
            (.init(a: -1, b: 0, c: 0, d: -1, tx: 32, ty: 18), false, [3, 2, 1, 0]),
            (.init(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: 32), true, [1, 3, 0, 2])
        ]
        for (matrix, swap, expected) in cases {
            let rotation = try AppleInput.Rotation(matrix, size: size)
            precondition(rotation.swapsAxes == swap)
            let target = swap ? buffer(18, 32) : buffer(32, 18)
            try AppleInput.copy420(source, into: target, rotation: rotation)
            corners(target, expected: expected)
        }
        for matrix in [
            CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: 32, ty: 0),
            CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: 31, ty: 18),
            CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: 31),
            CGAffineTransform(scaleX: 2, y: 1)
        ] {
            do {
                _ = try AppleInput.Rotation(matrix, size: size)
                fatalError("Accepted an unsupported camera transform")
            } catch is AppleMovie.Failure {}
        }
        print("PASS four camera rotations, Y and CbCr corners, rejected mirrors, offsets and scaling")
    }

    static func checkEditedTimes() throws {
        func tick(_ n: Int64) -> CMTime { CMTime(value: n, timescale: 600) }
        // Decode order differs from display order. The 40-tick media offset
        // extends the raw last sample but must never prolong the picture.
        let frames: [CameraTimeline.EditedPicture] = [
            (tick(0), tick(20), tick(20)), (tick(41), tick(20), tick(60)),
            (tick(20), tick(21), tick(21))
        ]
        let starts = try CameraTimeline.editedStarts(frames, offset: tick(40), finish: tick(61))
        precondition(starts == [tick(0), tick(20), tick(41)])
        func reject(_ altered: [CameraTimeline.EditedPicture]) throws {
            do {
                _ = try CameraTimeline.editedStarts(altered, offset: tick(40), finish: tick(61))
                fatalError("Accepted inconsistent camera edit")
            } catch is AppleMovie.Failure {}
        }
        for value: Int64 in [20, 59, 61] {
            var shortened = frames
            shortened[1].raw = tick(value)
            try reject(shortened)
        }
        var missing = frames
        missing[2].pts = tick(21)
        try reject(missing)
        var duplicate = frames
        duplicate[1].pts = tick(20)
        try reject(duplicate)
        print("PASS presentation order, final media extent, gaps and duplicate timestamps")
    }

    static func checkPictureTimes() throws {
        func reject(_ rate: Float, _ end: CMTime, audio: Int = 0, sampleRate: CMTimeScale = 48_000) throws {
            do {
                _ = try CameraTimeline.continuous(rate: rate, end: end, audioCount: audio, sampleRate: sampleRate)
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
            let cd = try CameraTimeline.continuous(rate: rate, end: end, audioCount: 44_144, sampleRate: 44_100)
            precondition(cd.movieScale % scale == 0 && cd.movieScale % cd.sampleRate == 0)
            precondition(cd.sampleRate == 44_100 && cd.audioCount == 44_144 && cd.end == end)
            try reject(rate, end, audio: 44_145, sampleRate: 44_100)
            try reject(rate, end, audio: 36_047)
            try reject(rate, end, audio: 48_049)
            try reject(rate, end + CMTime(value: 1, timescale: scale))
            try reject(rate, end + CMTime(value: 1, timescale: 240_000))
            try reject(rate.nextUp.nextUp, end)
            try reject(rate, CMTime(value: 3601 * 1001, timescale: scale))
        }
        let one = CMTime(value: 1, timescale: 1)
        let limit = try CameraTimeline.continuous(rate: 30, end: one, audioCount: 33_075, sampleRate: 44_100)
        precondition(limit.audioCount == 33_075)
        try reject(30, one, audio: 33_074, sampleRate: 44_100)
        try reject(30, one, audio: 32_000, sampleRate: 32_000)
        print("PASS whole and fractional movie clocks, exact holds, partial frames and audio limits")
    }

    // --hevc-b takes a generated BT.709 MP4. Keep this independent of the AAC tests.
    static func checkHEVCB(_ source: URL, refusalOnly: Bool) async throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: root) }
        let transfer = RecordTransfer(root: root)
        func deliver(_ input: URL, to destination: URL) async throws {
            let data = try Data(contentsOf: input)
            let start = try await transfer.receive([
                "op": "start", "size": data.count, "codec": "hevc", "container": "mp4",
                "bitrateKbps": 4000, "keepAudio": false
            ]) as! [String: Any]
            let id = start["id"] as! String
            let chunk = RecordTransfer.chunk
            for offset in stride(from: 0, to: data.count, by: chunk) {
                let packet = data[offset..<min(offset + chunk, data.count)]
                _ = try await transfer.receive(["op": "append", "id": id, "offset": offset,
                                                "base64": packet.base64EncodedString()])
            }
            let receipt = try await transfer.receive(["op": "encode", "id": id]) as! [String: Any]
            let size = receipt["bytes"] as! Int
            var output = Data()
            while output.count < size {
                let packet = try await transfer.receive(["op": "read", "id": id, "offset": output.count]) as! String
                let bytes = Data(base64Encoded: packet)!
                precondition(bytes.count == min(chunk, size - output.count))
                output.append(bytes)
            }
            _ = try await transfer.receive(["op": "close", "id": id])
            precondition(output.count >= 12 && output[4..<8].elementsEqual("ftyp".utf8))
            try output.write(to: destination, options: .withoutOverwriting)
            try await verifyHEVC(destination)
        }
        func verifyHEVC(_ destination: URL) async throws {
            let tracks = try await AVURLAsset(url: destination).loadTracks(withMediaType: .video)
            precondition(tracks.count == 1)
            let formats = try await tracks[0].load(.formatDescriptions)
            precondition(!formats.isEmpty && formats.allSatisfy {
                CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_HEVC
            })
        }
        let b = root.appendingPathComponent("B.mp4")
        let next = root.appendingPathComponent("next.mp4")
        if refusalOnly {
            // Seed B with an independently generated HEVC fixture on hosts without decoding.
            try fm.copyItem(at: source, to: b)
            try await verifyHEVC(b)
        } else {
            try await deliver(source, to: b)
        }
        let original = try Data(contentsOf: b)
        do {
            _ = try await AppleInput.transcode(source, to: b, codec: .hevc, container: .mp4,
                                               bitrateKbps: 4000, keepAudio: false)
            fatalError("overwrote existing B")
        } catch is AppleMovie.Failure {}
        let preserved = try Data(contentsOf: b)
        precondition(preserved == original)
        if refusalOnly {
            let invalid = root.appendingPathComponent("invalid.mp4")
            try Data(repeating: 0, count: 128).write(to: invalid)
            do {
                try await deliver(invalid, to: b)
                fatalError("accepted corrupt input")
            } catch is AppleMovie.Failure {}
            let unchanged = try Data(contentsOf: b)
            precondition(unchanged == original)
            print("PASS HEVC fixture, overwrite refusal and corrupt-input refusal only")
            return
        }
        try await deliver(b, to: next)
        let afterRead = try Data(contentsOf: b)
        precondition(afterRead == original)
        print("PASS native HEVC MP4 transfer, overwrite refusal and HEVC B as input")
    }

    static func main() async throws {
        if CommandLine.arguments.count == 3, ["--hevc-b", "--hevc-refusal"].contains(CommandLine.arguments[1]) {
            try await checkHEVCB(URL(fileURLWithPath: CommandLine.arguments[2]),
                                 refusalOnly: CommandLine.arguments[1] == "--hevc-refusal")
            return
        }
        try checkCameraRotations()
        try checkPictureTimes()
        try checkEditedTimes()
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
        let asset = AVURLAsset(url: source, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let metadata = try await asset.loadTracks(withMediaType: .metadata)
        if !metadata.isEmpty {
            func stage() async throws -> String {
                let id = try await begin(media.count)
                for offset in stride(from: 0, to: media.count, by: n) {
                    let packet = media.subdata(in: offset..<min(offset + n, media.count))
                    _ = try await transfer.receive(append(id, offset, packet))
                }
                return id
            }
            let unreviewed = try await stage()
            try await reject(["op": "omitMetadata", "id": unreviewed])
            try empty()
            let declined = try await stage()
            let prompt = try await transfer.receive(["op": "encode", "id": declined]) as? [String: Int]
            precondition(prompt == ["metadataTracks": metadata.count])
            try await close(declined)
            try empty()
            let confirmed = try await stage()
            try await reject(["op": "omitMetadata", "id": declined])
            let fresh = try await transfer.receive(["op": "encode", "id": confirmed]) as? [String: Int]
            precondition(fresh == prompt)
            let result = try await transfer.receive(["op": "omitMetadata", "id": confirmed]) as! [String: Any]
            precondition(result["hasAudio"] as? Bool == true)
            precondition((result["frames"] as? Int ?? 0) > 0)
            try await reject(["op": "omitMetadata", "id": confirmed])
            try empty()
            let unchanged = try Data(contentsOf: source)
            precondition(unchanged == media)
            print("PASS explicit timed metadata omission, cancellation, unchanged source, no replay or stale choice")
            return
        }
        guard let track = try await asset.loadTracks(withMediaType: .audio).first,
              let format = try await track.load(.formatDescriptions).first,
              let spec = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee else {
            fatalError("Expected a generated AAC fixture")
        }
        let duration = try await track.load(.timeRange).duration
        for cancel in [true, false] {
            let job = try await begin(media.count)
            for offset in stride(from: 0, to: media.count, by: n) {
                let bytes = media.subdata(in: offset..<min(offset + n,media.count))
                _ = try await transfer.receive(append(job, offset, bytes))
            }
            let result = Task { @MainActor in
                let response = try await transfer.receive(["op": "encode", "id": job]) as! [String: Any]
                precondition(response["hasAudio"] as? Bool == true)
                let rate = response["audioSampleRate"] as! Int
                let samples = response["samples"] as! Int
                let end = response["audioEndUs"] as! Int64
                precondition([44_100, 48_000].contains(rate) && Double(rate) == spec.mSampleRate)
                precondition(response["audioChannels"] as? Int == Int(spec.mChannelsPerFrame))
                precondition(CMTime(value: Int64(samples), timescale: CMTimeScale(rate)) == duration)
                precondition(abs(Double(end) - Double(samples) * 1_000_000 / Double(rate)) <= 1)
                print("PASS source audio receipt", rate, "Hz", spec.mChannelsPerFrame, "channels", samples, "samples", end, "µs")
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
