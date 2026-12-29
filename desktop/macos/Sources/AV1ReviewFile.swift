import Foundation
import JavaScriptCore

/// Read the finished private file with the same MP4 index, AV1 and AAC checks
/// as direct B. The reader never needs a WebKit AV1 decoder or a playback copy.
struct AV1ReviewFile {
    private let program: String

    init?(server: StaticServer) {
        // Only accept local, immutable player resources. Keep module imports,
        // user data and file paths out of the evaluated program.
        guard let player = server.deliveryPlayer.flatMap({ String(data: $0, encoding: .utf8) }),
              let clock = server.deliveryClock.flatMap({ String(data: $0, encoding: .utf8) }),
              let reader = server.deliveryReader.flatMap({ String(data: $0, encoding: .utf8) }) else { return nil }

        // Top-level functions end at column zero. Refuse missing/ambiguous
        // boundaries instead of substituting a weaker check after a refactor.
        func block(_ module: String, _ first: String, through last: String? = nil) -> String? {
            guard let start = module.range(of: "\n" + first),
                  module.range(of: "\n" + first, options: .backwards) == start,
                  let tail = module.range(of: "\n" + (last ?? first), range: start.lowerBound..<module.endIndex),
                  module.range(of: "\n" + (last ?? first), options: .backwards) == tail,
                  let end = module.range(of: "\n}\n", range: tail.upperBound..<module.endIndex) else { return nil }
            return module[start.lowerBound..<end.upperBound].replacingOccurrences(of: "\nexport ", with: "\n")
        }
        guard let index = block(clock, "const MiB =", through: "async function indexTrack("),
              let boxes = block(reader, "const MiB =", through: "async function movieIndex("),
              let single = block(reader, "function single("),
              let timing = block(reader, "function sampleClock("),
              let audio = block(reader, "function aacConfig("),
              let tracks = block(reader, "const qtAudioTags=", through: "export async function inspectMovieAudio("),
              let samples = block(reader, "const av1HeaderHelp=", through: "function av1Sample("),
              let av1 = block(reader, "export async function av1InputValidator("),
              let check = block(player, "async function verifyAV1Payload(") else { return nil }

        // Disk reads are synchronous on the private delivery queue. Only
        // promise continuations run here, with no timer, network or UI loop.
        program = """
        (function(size, plan, read, active) {
            'use strict';
            const readTrack = (() => {
                \(index)
                return (file, signal, codec) => indexTrack(file, {wait: start => start()}, codec);
            })();
            \(boxes)
            \(single)
            \(timing)
            \(audio)
            \(tracks)
            \(samples)
            \(av1)
            \(check)
            const file = { size, slice(start, end) {
                const length = Math.min(end, size) - start;
                if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) ||
                    length <= 0 || length > 8 * MiB) throw Error();
                return {arrayBuffer() {
                    const bytes = new ArrayBuffer(length);
                    if (!read(start, bytes)) throw Error();
                    return bytes;
                }};
            }};
            const signal = {throwIfAborted() { if (!active()) throw Error(); }};
            const result = {valid:false};
            verifyAV1Payload(file, plan, signal, readTrack, av1InputValidator, inspectMovieAudio)
                .then(() => { result.valid = true; }, () => {});
            return result;
        })
        """
    }

    func validate(url: URL, width: Int?, height: Int?, fps: String, audioChannels: Int?,
                  audioHz: Int?, task: VMAFJob) throws {
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        let failure = DeliveryEncode.Failure.av1Review
        guard url.isFileURL, (width == nil) == (height == nil), (audioChannels == nil) == (audioHz == nil)
        else { throw failure }
        let fd = open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { throw failure }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_uid == geteuid(),
              info.st_nlink == 1, info.st_flags & 0x40000000 == 0, (1...256 * 1024 * 1024).contains(Int(info.st_size)),
              let context = JSContext(), let run = context.evaluateScript(program), context.exception == nil
        else { throw failure }
        let size = Int(info.st_size)
        var plan = ["size":"source", "fps":fps, "audio":"none"]
        if let width, let height { plan["size"] = "\(width)x\(height)" }
        if let audioChannels, let audioHz {
            plan["audio"] = "aac"
            plan["channels"] = String(audioChannels)
            plan["audioHz"] = String(audioHz)
        }
        let deadline = DispatchTime.now() + .seconds(30)
        let active: @convention(block) () -> Bool = { !task.isCancelled && DispatchTime.now() < deadline }
        let read: @convention(block) (Int, JSValue) -> Bool = { offset, bytes in
            guard active(), let ctx = bytes.context?.jsGlobalContextRef, let buffer = bytes.jsValueRef,
                  offset >= 0, offset < size else { return false }
            let count = JSObjectGetArrayBufferByteLength(ctx, buffer, nil)
            guard count > 0, count <= min(8 * 1024 * 1024, size - offset),
                  let pointer = JSObjectGetArrayBufferBytesPtr(ctx, buffer, nil) else { return false }
            // The backing pointer is valid only until the next JavaScript call.
            return pread(fd, pointer, count, off_t(offset)) == count
        }
        let result = run.call(withArguments: [size, plan, read, active])
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        guard active(), context.exception == nil, result?.forProperty("valid")?.toBool() == true
        else { throw failure }
    }
}
