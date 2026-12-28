// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import CoreFoundation

// One local movie per player. The page supplies bytes, never a path, URL,
// FFmpeg command, security-scoped bookmark or destination filename.
@MainActor
final class RecordTransfer {
    static let chunk = 192 * 1024
    static let maxInput = 256 * 1024 * 1024
    private static let invalid = AppleMovie.Failure("Invalid recording request. Choose a local MOV or MP4 and retry.")
    private let root: URL
    private var expiry: Task<Void, Never>?
    private var active: Movie?

    // Share a process-wide scratch location across windows. On a new launch
    // reclaim only folders tagged by this recorder in the app's own sandbox.
    private static let sessionRoot = prepare(FileManager.default.temporaryDirectory)
    init(root: URL? = nil) { self.root = root ?? Self.sessionRoot }

    static func prepare(_ temporary: URL) -> URL {
        let fm = FileManager.default
        let folder = temporary.appendingPathComponent("VideoBench-Record-v1", isDirectory: true)
        try? fm.createDirectory(at: folder, withIntermediateDirectories: false,
                                attributes: [.posixPermissions: 0o700])
        let marker = ".owned-temporary-recording"
        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey]
        guard let attributes = try? folder.resourceValues(forKeys: keys),
              attributes.isDirectory == true, attributes.isSymbolicLink == false else {
            // Never follow a preexisting link.
            return temporary.appendingPathComponent(UUID().uuidString)
        }
        for child in (try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))) ?? [] {
            let name = child.lastPathComponent
            guard name.hasPrefix("VideoBench-"), UUID(uuidString: String(name.dropFirst(11))) != nil,
                  let values = try? child.resourceValues(forKeys: keys),
                  values.isDirectory == true, values.isSymbolicLink == false,
                  fm.fileExists(atPath: child.appendingPathComponent(marker).path) else { continue }
            try? fm.removeItem(at: child)
        }
        return folder
    }

    private final class Movie {
        let id = UUID().uuidString
        let directory, input, output: URL
        let size, bitrate: Int
        let codec: AppleMovie.Codec
        let container: AppleMovie.Container
        let keepAudio: Bool
        let progress = Progress(totalUnitCount: 1000)
        var handle: FileHandle?
        var offset = 0
        var outputSize = 0
        var pendingMetadata: Int?
        var encoding: Task<AppleInput.Receipt, Error>?
        init(root: URL, size: Int, codec: AppleMovie.Codec, container: AppleMovie.Container,
             bitrate: Int, keepAudio: Bool) throws {
            self.size = size
            self.bitrate = bitrate
            self.codec = codec
            self.container = container
            self.keepAudio = keepAudio
            directory = root.appendingPathComponent("VideoBench-" + id, isDirectory: true)
            input = directory.appendingPathComponent("input.mov")
            output = directory.appendingPathComponent("output." + container.rawValue)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                                    attributes: [.posixPermissions: 0o700])
            do {
                try Data().write(to: directory.appendingPathComponent(".owned-temporary-recording"), options: .withoutOverwriting)
                try Data().write(to: input, options: .withoutOverwriting)
                handle = try FileHandle(forWritingTo: input)
            } catch {
                try? FileManager.default.removeItem(at: directory)
                throw error
            }
        }
        func dispose() {
            try? handle?.close()
            handle = nil
            try? FileManager.default.removeItem(at: directory)
        }
    }

    func cancel() {
        expiry?.cancel()
        expiry = nil
        guard let movie = active else { return }
        // Keep the slot until a running writer has unwound. Its receive()
        // call clears encoding before cancelling the provisional files.
        if let encoding = movie.encoding { encoding.cancel(); return }
        active = nil
        movie.dispose()
    }

    private func arm(_ seconds: Int) {
        expiry?.cancel()
        expiry = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
            if !Task.isCancelled { self?.cancel() }
        }
    }

    private func integer(_ value: Any?, in bounds: ClosedRange<Int>) -> Int? {
        guard let num = value as? NSNumber, CFGetTypeID(num) != CFBooleanGetTypeID(),
              let i = Int(exactly: num.doubleValue), bounds.contains(i) else { return nil }
        return i
    }

    func receive(_ data: [String: Any]) async throws -> Any {
        guard let op = data["op"] as? String else { throw Self.invalid }
        if op == "start" {
            guard active == nil else { throw AppleMovie.Failure("A recording is already running.") }
            guard data.count == 6, let size = integer(data["size"], in: 16...Self.maxInput),
                  let codec = AppleMovie.Codec(rawValue: data["codec"] as? String ?? ""),
                  let container = AppleMovie.Container(rawValue: data["container"] as? String ?? ""),
                  let rate = integer(data["bitrateKbps"], in: 1500...8000), [1500, 4000, 8000].contains(rate),
                  let audio = data["keepAudio"] as? NSNumber, CFGetTypeID(audio) == CFBooleanGetTypeID()
            else { throw Self.invalid }
            let movie = try Movie(root: root, size: size, codec: codec, container: container,
                                  bitrate: rate, keepAudio: audio.boolValue)
            active = movie
            arm(45)
            return ["id": movie.id, "progress": true] as [String: Any]
        }
        guard let id = data["id"] as? String, id.utf8.count == 36, UUID(uuidString: id) != nil else { throw Self.invalid }
        if op == "close", data.count == 2 {
            if active?.id == id { cancel() }
            return true
        }
        guard let movie = active, movie.id == id else { throw Self.invalid }
        if op == "progress", data.count == 2 { return movie.progress.fractionCompleted }
        guard movie.encoding == nil else { throw Self.invalid }
        do {
            switch op {
            case "append" where data.count == 4 && movie.outputSize == 0:
                let count = min(Self.chunk, movie.size - movie.offset)
                guard count > 0, integer(data["offset"], in: 0...movie.size) == movie.offset,
                      let text = data["base64"] as? String, text.utf8.count == 4 * ((count + 2) / 3),
                      let bytes = Data(base64Encoded: text), bytes.count == count, let file = movie.handle
                else { throw Self.invalid }
                if movie.offset == 0 {
                    guard bytes[4..<8].elementsEqual("ftyp".utf8)
                    else { throw Self.invalid }
                }
                try file.write(contentsOf: bytes)
                movie.offset += count
                arm(45)
                return true
            case "encode", "omitMetadata":
                guard data.count == 2, movie.outputSize == 0, movie.offset == movie.size,
                      (op == "omitMetadata") == (movie.pendingMetadata != nil) else { throw Self.invalid }
                let confirmed = movie.pendingMetadata ?? 0
                movie.pendingMetadata = nil
                try movie.handle?.close()
                movie.handle = nil
                arm(300)
                let task = Task.detached(priority: .userInitiated) {
                    [input = movie.input, output = movie.output, codec = movie.codec,
                     container = movie.container, rate = movie.bitrate, sound = movie.keepAudio, progress = movie.progress] in
                    try await AppleInput.transcode(input, to: output, codec: codec, container: container,
                                                   bitrateKbps: rate, keepAudio: sound,
                                                   confirmedMetadataTracks: confirmed) { fraction in
                        progress.completedUnitCount = Int64(fraction * 1000)
                    }
                }
                movie.encoding = task
                defer { movie.encoding = nil }
                let receipt: AppleInput.Receipt
                do {
                    receipt = try await task.value
                } catch let choice as AppleInput.MetadataChoice {
                    guard active === movie, !task.isCancelled, confirmed == 0 else { throw CancellationError() }
                    movie.pendingMetadata = choice.count
                    arm(300)
                    return ["metadataTracks": choice.count]
                }
                guard active === movie, !task.isCancelled else { throw CancellationError() }
                let file = try FileHandle(forReadingFrom: movie.output)
                movie.handle = file
                guard (1...AppleMovie.maximumBytes).contains(receipt.bytes),
                      try file.seekToEnd() == UInt64(receipt.bytes) else { throw Self.invalid }
                try file.seek(toOffset: 0)
                movie.outputSize = receipt.bytes
                movie.offset = 0
                arm(45)
                return ["bytes": receipt.bytes, "width": receipt.width, "height": receipt.height,
                        "frames": receipt.frames, "samples": receipt.samples, "hasAudio": receipt.hasAudio,
                        "audioChannels": receipt.audioChannels, "audioSampleRate": receipt.audioSampleRate,
                        "videoKbps": receipt.videoKbps, "firstVideoUs": receipt.firstVideoUs,
                        "videoEndUs": receipt.videoEndUs, "audioEndUs": receipt.audioEndUs] as [String: Any]
            case "read" where data.count == 3 && movie.outputSize > 0:
                let count = min(Self.chunk, movie.outputSize - movie.offset)
                guard count > 0, integer(data["offset"], in: 0...movie.outputSize) == movie.offset,
                      let bytes = try movie.handle?.read(upToCount: count), bytes.count == count else { throw Self.invalid }
                movie.offset += count
                if movie.offset == movie.outputSize { cancel() } else { arm(45) }
                return bytes.base64EncodedString()
            default: throw Self.invalid
            }
        } catch {
            if active === movie { cancel() }
            throw error
        }
    }
}
