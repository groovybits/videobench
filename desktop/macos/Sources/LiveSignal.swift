// SPDX-License-Identifier: LGPL-2.1-or-later
import Darwin
import Foundation

private struct SignalFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

/// Send only the two five-second reels staged with the shared player. Decode
/// the literal locally without evaluating JavaScript or accepting a file URL.
enum SignalReel: String, CaseIterable, Sendable {
    case spts = "SPTS", mpts = "MPTS"

    func load() throws -> Data {
        let prefix = Data("export default '".utf8), suffix = Data("';\n".utf8)
        guard let url = Bundle.main.resourceURL?.resolvingSymlinksInPath()
                .appendingPathComponent("Web/lab/videobench/demo-\(rawValue.lowercased()).js"),
              url.resolvingSymlinksInPath().path == url.path,
              let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey, .fileSizeKey]),
              info.isRegularFile == true, info.volumeIsLocal == true, (info.fileSize ?? Int.max) < 2 * 1024 * 1024,
              let module = try? Data(contentsOf: url), module.starts(with: prefix), module.suffix(suffix.count) == suffix,
              let ts = Data(base64Encoded: module.dropFirst(prefix.count).dropLast(suffix.count)),
              !ts.isEmpty, ts.count.isMultiple(of: 188),
              stride(from: 0, to: ts.count, by: 188).allSatisfy({ ts[$0] == 0x47 })
        else { throw SignalFailure("The bundled \(rawValue) test signal is missing or damaged.") }
        return ts
    }
}

/// A single-use UDP socket. Bind first to reserve a source port for the
/// receiver's exact sender filter. No packets leave until its first update.
final class LiveSignal: Sendable {
    static let captureSeconds = 6
    let arguments: [String]
    let reel: SignalReel
    let bytes: Data
    private let socket: Int32
    private let destination: sockaddr_in
    private let rtp: Bool

    @MainActor
    init(reel: SignalReel, mode: String, address: String, interface: String?, allowLAN: Bool) throws {
        var args = ["--listen", address, "--mode", mode, "--seconds", String(Self.captureSeconds)]
        if let interface { args += ["--interface", interface] }
        try ArrivalReceiver.validate(args)
        let parts = address.components(separatedBy: ":")
        guard let port = UInt16(parts[1]), interface != nil || parts[0] == "127.0.0.1" else {
            throw SignalFailure("Use 127.0.0.1 and a port for a local test, or enter a multicast group and interface.")
        }
        let source = interface ?? "127.0.0.1"
        let local = source == "127.0.0.1"
        guard local || allowLAN else { throw SignalFailure("Confirm before sending a test signal on the LAN.") }
        self.reel = reel
        bytes = try reel.load()
        rtp = mode == "rtp"
        var target = sockaddr_in()
        target.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        target.sin_family = sa_family_t(AF_INET)
        target.sin_port = port.bigEndian
        inet_pton(AF_INET, parts[0], &target.sin_addr)
        destination = target

        var origin = target
        origin.sin_port = 0
        inet_pton(AF_INET, source, &origin.sin_addr)
        let failure = SignalFailure("Could not prepare the test sender. Check this Mac’s interface and Local Network permission.")
        let fd = Darwin.socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard fd >= 0 else { throw failure }
        var length = socklen_t(target.sin_len)
        var ttl: Int32 = 0
        var hops: UInt8 = local ? 0 : 1
        var loop: UInt8 = 1
        let bound = withUnsafeMutablePointer(to: &origin) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, length) == 0 && getsockname(fd, $0, &length) == 0
            }
        }
        guard bound, origin.sin_port != 0,
              setsockopt(fd, IPPROTO_IP, IP_TTL, &ttl, 4) == 0,
              interface == nil || (
                setsockopt(fd, IPPROTO_IP, IP_MULTICAST_IF, &origin.sin_addr, 4) == 0 &&
                setsockopt(fd, IPPROTO_IP, IP_MULTICAST_TTL, &hops, 1) == 0 &&
                setsockopt(fd, IPPROTO_IP, IP_MULTICAST_LOOP, &loop, 1) == 0)
        else { close(fd); throw failure }
        socket = fd
        arguments = args + ["--source", "\(source):\(UInt16(bigEndian: origin.sin_port))"]
    }

    deinit { close(socket) }

    func send() async throws {
        // Absolute deadlines avoid accumulating scheduler drift. RTP timestamps
        // mark the scheduled first byte of each datagram on the 90 kHz clock.
        let clock = ContinuousClock()
        let start = clock.now
        let ssrc = UInt32.random(in: 1 ... .max)
        var sequence = UInt16.random(in: .min ... .max)
        let stamp = UInt32.random(in: .min ... .max)
        var target = destination
        let length = socklen_t(target.sin_len)
        let payload = 7 * 188
        for offset in stride(from: 0, to: bytes.count, by: payload) {
            let due = start + .nanoseconds(5_000_000_000 * offset / bytes.count)
            try await clock.sleep(until: due, tolerance: .microseconds(200))
            try Task.checkCancellation()
            guard clock.now - due < .milliseconds(500) else {
                throw SignalFailure("Test signal interrupted. Keep the Mac awake and retry.")
            }
            var packet = Data()
            if rtp {
                let timestamp = stamp &+ UInt32(450_000 * offset / bytes.count)
                packet.append(contentsOf: [0x80, 33])
                withUnsafeBytes(of: sequence.bigEndian) { packet.append(contentsOf: $0) }
                withUnsafeBytes(of: timestamp.bigEndian) { packet.append(contentsOf: $0) }
                withUnsafeBytes(of: ssrc.bigEndian) { packet.append(contentsOf: $0) }
                sequence &+= 1
            }
            packet.append(bytes[offset ..< min(offset + payload, bytes.count)])
            let count = packet.withUnsafeBytes { data in
                withUnsafePointer(to: &target) { ptr in
                    ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        sendto(socket, data.baseAddress, data.count, MSG_DONTWAIT, $0, length)
                    }
                }
            }
            guard count == packet.count else {
                throw SignalFailure("Test signal stopped. Check the selected interface and Local Network permission.")
            }
        }
    }
}
