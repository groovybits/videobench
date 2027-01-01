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
        let indexSizeCheck = "file.size<=256*MiB"
        let clipCheck = "rows.length>3600 || rows.at(-1).us>=120000000"
        let pictureBudget = "3600-track.rows.length"
        let audioBudget = "sampleClock(mdhd,table,65536)"
        guard let index = block(clock, "const MiB =", through: "async function indexTrack("),
              index.components(separatedBy: indexSizeCheck).count == 2,
              let boxes = block(reader, "const MiB =", through: "async function movieIndex("),
              let single = block(reader, "function single("),
              let timing = block(reader, "function sampleClock("),
              let audio = block(reader, "function aacConfig("),
              let tracks = block(reader, "const qtAudioTags=", through: "export async function inspectMovieAudio("),
              tracks.components(separatedBy: audioBudget).count == 2,
              let samples = block(reader, "const av1HeaderHelp=", through: "function av1Sample("),
              let av1 = block(reader, "export async function av1InputValidator("),
              av1.components(separatedBy: pictureBudget).count == 2,
              let check = block(player, "async function verifyAV1Payload("),
              check.components(separatedBy: clipCheck).count == 2 else { return nil }

        // Disk reads are synchronous on the private delivery queue. Only
        // promise continuations run here, with no timer, network or UI loop.
        program = """
        (function(size, plan, read, active, limit, large) {
            'use strict';
            // Native large B has its own limits. Saved review keeps the player limits.
            const maxRows = large ? 54000 : 3600;
            const endUS = large ? 1800000000 : 120000000;
            const maxPictures = large ? 108000 : 3600;
            const maxAudio = large ? 90000 : 65536;
            const readTrack = (() => {
                \(index.replacingOccurrences(of: indexSizeCheck, with: "file.size<=limit"))
                return (file, signal, codec) => indexTrack(file, {wait: start => start()}, codec);
            })();
            \(boxes)
            \(single)
            \(timing)
            \(audio)
            \(tracks.replacingOccurrences(of: audioBudget, with: "sampleClock(mdhd,table,maxAudio)"))
            \(samples)
            \(av1.replacingOccurrences(of: pictureBudget, with: "maxPictures-track.rows.length"))
            \(check.replacingOccurrences(of: clipCheck, with: "rows.length>maxRows || rows.at(-1).us>=endUS"))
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
            const result = {valid:false, clipLimit:false};
            const loadTrack = async (...args) => {
                const track = await readTrack(...args);
                result.clipLimit = track.rows.length>maxRows || track.rows.at(-1)?.us>=endUS;
                return track;
            };
            verifyAV1Payload(file, plan, signal, loadTrack, av1InputValidator, inspectMovieAudio)
                .then(() => { result.valid = true; }, () => {});
            return result;
        })
        """
    }

    func validate(url: URL, width: Int?, height: Int?, fps: String, audioChannels: Int?,
                  audioHz: Int?, task: VMAFJob, largeDelivery: Bool = false) throws {
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        let failure: DeliveryEncode.Failure = largeDelivery ? .largeAV1ReviewCheck : .av1Review
        guard url.isFileURL, (width == nil) == (height == nil), (audioChannels == nil) == (audioHz == nil)
        else { throw failure }
        let fd = open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { throw failure }
        defer { close(fd) }
        var limit = PlaybackCopy.limit
        #if VB_LIBAV_CHECK
        if largeDelivery { limit = PlaybackCopy.largeDeliveryLimit }
        #endif
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_uid == geteuid(),
              info.st_nlink == 1, info.st_flags & 0x40000000 == 0, (1...limit).contains(Int(info.st_size)),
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
        let deadline = DispatchTime.now() + .seconds(largeDelivery ? 120 : 30)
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
        let result = run.call(withArguments: [size, plan, read, active, limit, largeDelivery])
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        guard active() else { throw DeliveryEncode.Failure.av1ReviewTimeout }
        if largeDelivery, result?.forProperty("clipLimit")?.toBool() == true {
            throw DeliveryEncode.Failure.largeAV1ReviewClipLimit
        }
        guard context.exception == nil, result?.forProperty("valid")?.toBool() == true
        else { throw failure }
    }
}
