// SPDX-License-Identifier: LGPL-2.1-or-later
#if VB_LIBAV_CHECK
import Darwin
import VBLibAV

/// Synchronous. Keep the descriptor open throughout the call. Plane pointers
/// are borrowed only during delivery. PTS is in num/den ticks (.min if absent).
enum LibAVStream {
    enum Action: Int32 { case next = 0, stop = 1, fail = -1 }
    enum Track {
        case video((VBFrame) -> Action)
        case stereoAAC((VBAudioFrame) -> Action)
    }
    enum Failure: Error { case invalidFile, cancelled, decoder(String) }

    private final class Context {
        let fd: Int32
        let track: Track
        let cancelled: () -> Bool

        init(_ fd: Int32, _ track: Track, _ cancelled: @escaping () -> Bool) {
            self.fd = fd
            self.track = track
            self.cancelled = cancelled
        }

        static func get(_ pointer: UnsafeMutableRawPointer?) -> Context {
            Unmanaged<Context>.fromOpaque(pointer!).takeUnretainedValue()
        }
    }

    static func consume(fd: Int32, track: Track,
                        cancelled: @escaping () -> Bool = { false }) throws {
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
              info.st_size > 0 else { throw Failure.invalidFile }
        let context = Context(fd, track, cancelled)
        let readAt: VBReadAt = { pointer, offset, dst, count in
            guard let dst, offset >= 0, count > 0 else { return -1 }
            let source = Context.get(pointer)
            while true {
                let n = pread(source.fd, dst, Int(count), offset)
                if n >= 0 || errno != EINTR { return Int32(n) }
                if source.cancelled() { return -1 }
            }
        }
        let cancel: VBCancel = { Context.get($0).cancelled() ? 1 : 0 }
        try withExtendedLifetime(context) {
            let p = Unmanaged.passUnretained(context).toOpaque()
            let error: UnsafePointer<CChar>?
            switch track {
            case .video:
                error = vb_stream(readAt, p, info.st_size, { ptr, frame in
                    guard let frame, case let .video(send) = Context.get(ptr).track else { return -1 }
                    return send(frame.pointee).rawValue
                }, cancel, p, 0)
            case .stereoAAC:
                error = vb_audio(readAt, p, info.st_size, { ptr, block in
                    guard let block, case let .stereoAAC(send) = Context.get(ptr).track else { return -1 }
                    return send(block.pointee).rawValue
                }, cancel, p, 0)
            }
            if let error {
                let message = String(cString: error)
                if message == "cancelled" { throw Failure.cancelled }
                throw Failure.decoder(message)
            }
        }
    }
}
#endif
