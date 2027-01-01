// SPDX-License-Identifier: LGPL-2.1-or-later
import AVFoundation

// Local test adapter for the player's videoBenchRecord.postMessage callback.
@main @MainActor enum NativeRecord {
    static func main() async {
        do { try await run() }
        catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }

    static func run() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        if CommandLine.arguments.dropFirst() == ["--fixture"] {
            let url = root.appendingPathComponent("silent.mp4")
            let clock = try CameraTimeline.continuous(rate: 24, end: CMTime(value: 1, timescale: 1), audioCount: 0)
            let movie = AppleMovie(codec: .h264, container: .mp4, width: 640, height: 360,
                                   bitrateKbps: 2000, audioChannels: 0)
            try await movie.write(to: url, timeline: clock, pcm: []) { frame, buffer in
                CVPixelBufferLockBaseAddress(buffer, [])
                defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
                for plane in 0...1 {
                    memset(CVPixelBufferGetBaseAddressOfPlane(buffer, plane)!, plane == 0 ? Int32(16 + frame * 8) : 128,
                           CVPixelBufferGetBytesPerRowOfPlane(buffer, plane) * CVPixelBufferGetHeightOfPlane(buffer, plane))
                }
            }
            FileHandle.standardOutput.write(try Data(contentsOf: url))
            return
        }
        let transfer = RecordTransfer(root: root)
        defer { transfer.cancel() }
        while let line = readLine() {
            let request = try JSONSerialization.jsonObject(with: Data(line.utf8)) as! [String: Any]
            let reply: [String: Any]
            do {
                reply = ["value": try await transfer.receive(request)]
            } catch {
                reply = ["error": String(describing: error)]
            }
            var bytes = try JSONSerialization.data(withJSONObject: reply)
            bytes.append(10)
            FileHandle.standardOutput.write(bytes)
        }
    }
}
