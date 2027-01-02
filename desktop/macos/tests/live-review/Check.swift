// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@MainActor
func checkHLSSelection(in folder: URL, media: URL) throws {
    let script = folder.appendingPathComponent("hls-review-fixture.py")
    let source = try Data(contentsOf: media)
    let fixture = folder.appendingPathComponent("hls-segment.ts")
    try source.write(to: fixture)
    let program = """
    import json, os, time
    def receive():
        data = open('hls-segment.ts', 'rb').read()
        for i in range(18):
            if i == 1:
                while not os.path.exists('advance'): time.sleep(0.01)
            if i == 17:
                while not os.path.exists('returned'): time.sleep(0.01)
            os.write(1, data)
            receipt = dict(schema='hls-segment/1', offset=i*len(data), length=len(data), sequence=i,
                           duration='2', discontinuity=False, discontinuity_sequence=0,
                           metrics=[0, (i+1)*len(data)//188, 0, 0, 0, 0])
            os.write(3, (json.dumps(receipt)+'\\n').encode())
        while not os.path.exists('finish'): time.sleep(0.01)
        return 0
    """
    try program.write(to: script, atomically: true, encoding: .utf8)
    let python = try VMAFJob.Tools.resolve("bin/python3", "python")
    let capture = try HLSReceiptCapture(python: python, script: script,
        endpoint: "https://fixture.invalid/live.m3u8", seconds: 30, directory: folder, monitor: true)
    defer { capture.cancel() }
    let rolling = capture.rolling!
    let first = DispatchSemaphore(value: 0), advanced = DispatchSemaphore(value: 0)
    let resumed = DispatchSemaphore(value: 0), done = DispatchSemaphore(value: 0)
    DispatchQueue.global().async {
        defer { done.signal() }
        _ = try? capture.receiveRolling { metrics, _ in
            if metrics[1] == source.count / 188 { first.signal() }
            if metrics[1] == 17 * source.count / 188 { advanced.signal() }
            if metrics[1] == 18 * source.count / 188 { resumed.signal() }
        }
    }
    precondition(first.wait(timeout: .now() + 10) == .success)
    let selection = rolling.selections().first!
    let live = LiveInput(side: "a")
    live.beginHLSReview(selection, rolling: rolling, prepare: { try $0.playback(task: $1) }) { true }
    try Data().write(to: folder.appendingPathComponent("advance"))
    precondition(advanced.wait(timeout: .now() + 15) == .success)
    precondition(!rolling.contains(selection))
    let deadline = Date().addingTimeInterval(30)
    while live.hlsReviewBusy && Date() < deadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.01))
    }
    if case .failed(let message) = live.review { throw NSError(domain: "HLSReview", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
    guard case .ready(let interval, _, _) = live.review else {
        preconditionFailure("Pinned HLS review did not complete after eviction")
    }
    let pinned = try Data(contentsOf: interval.url)
    precondition(pinned == source)
    live.returnLive()
    precondition(live.review == nil && !rolling.selections().isEmpty)
    try Data().write(to: folder.appendingPathComponent("returned"))
    precondition(resumed.wait(timeout: .now() + 10) == .success)
    try Data().write(to: folder.appendingPathComponent("finish"))
    precondition(done.wait(timeout: .now() + 10) == .success)
    print("PASS HLS selection pins bytes before eviction and returns live while capture continues")
}

func checkEarlierPosition(in folder: URL) throws {
    let packet = OpenLiveTake.packetSize
    let cap = OpenLiveTake.maxPackets
    let target = folder.appendingPathComponent("Growing.ts")
    let partial = target.appendingPathExtension("partial")
    let saved = folder.appendingPathComponent("Original.ts")
    let lastStart = 30_000_000
    let start = 24_000_000 // 80% of the available starts, past 4 GiB.
    let watermark = (lastStart + cap) * packet
    let advance = 1000
    let shift = 800
    let position = 800
    var fixture = Data(repeating: 0xff, count: (cap + shift) * packet)
    for i in 0..<(cap + shift) {
        fixture[i * packet] = 0x47
        fixture[i * packet + 1] = UInt8(truncatingIfNeeded: i)
    }
    try Data().write(to: partial, options: .withoutOverwriting)
    let writer = try FileHandle(forWritingTo: partial)
    defer { try? writer.close() }
    try writer.seek(toOffset: UInt64(start * packet))
    try writer.write(contentsOf: fixture)

    // Hold a partial packet beyond the latest published complete-byte count.
    let next = Data(repeating: 0x47, count: advance * packet + 23)
    try writer.seek(toOffset: UInt64(watermark))
    try writer.write(contentsOf: next.prefix(17))
    let take = OpenLiveTake(destination: target)!
    var checks = 0
    let first = try take.copy(completeBytes: watermark, position: position) {
        checks += 1
        if checks == 3 { try! writer.write(contentsOf: next.dropFirst(17)) }
        return false
    }
    precondition(first.packets == start..<(start + cap))
    let firstBytes = try Data(contentsOf: first.url)
    precondition(firstBytes == fixture.prefix(cap * packet))

    let advanced = watermark + advance * packet
    let second = try take.copy(completeBytes: advanced, position: position) { false }
    precondition(second.packets == (start + shift)..<(start + shift + cap))
    let secondBytes = try Data(contentsOf: second.url)
    precondition(secondBytes == fixture.dropFirst(shift * packet))
    precondition(OpenLiveTake.reviewPackets(completeBytes: advanced, position: 0) == 0..<cap)
    precondition(OpenLiveTake.reviewPackets(completeBytes: advanced, position: OpenLiveTake.latestPosition) ==
                 (lastStart + advance)..<(advanced / packet))
    precondition((try? take.copy(completeBytes: advanced + 23, position: position) { false }) == nil)
    precondition((try? take.copy(completeBytes: advanced, position: -1) { false }) == nil)

    checks = 0
    do {
        _ = try take.copy(completeBytes: advanced, position: position) {
            checks += 1
            return checks == 3
        }
        preconditionFailure("Expected cancellation during copy")
    } catch let error as CocoaError where error.code == .userCancelled {}

    checks = 0
    let replaced = try? take.copy(completeBytes: advanced, position: position) {
        checks += 1
        if checks == 3 {
            try! FileManager.default.moveItem(at: partial, to: saved)
            try! Data().write(to: partial, options: .withoutOverwriting)
        }
        return false
    }
    precondition(replaced == nil && checks >= 3)

    // Reinstall the original inode and damage a sync byte in the selected range.
    try FileManager.default.removeItem(at: partial)
    try FileManager.default.moveItem(at: saved, to: partial)
    try writer.seek(toOffset: UInt64((start + shift + 1024) * packet))
    try writer.write(contentsOf: Data([0]))
    precondition((try? take.copy(completeBytes: advanced, position: position) { false }) == nil)
    precondition(try! writer.seekToEnd() == UInt64(advanced + 23))
    try FileManager.default.removeItem(at: partial)
    print("PASS earlier position past 4 GiB, advancing watermark, partial tail, cancellation, replacement, and TS sync")
}

func checkLiveReview(in folder: URL, media: [URL]) throws {
    try checkEarlierPosition(in: folder)
    let packet = OpenLiveTake.packetSize
    let cap = OpenLiveTake.maxPackets
    let target = folder.appendingPathComponent("Fixture.ts")
    let partial = target.appendingPathExtension("partial")
    let count = cap + 41
    var packets = Data(repeating: 0xff, count: (count + 1) * packet)
    packets.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
        for i in 0...count {
            bytes[i * packet] = 0x47
            bytes[i * packet + 1] = UInt8(truncatingIfNeeded: i)
        }
    }
    let end = count * packet
    try packets.prefix(end).write(to: partial, options: .withoutOverwriting)
    let take = OpenLiveTake(destination: target)!
    let writer = try FileHandle(forWritingTo: partial)
    try writer.seekToEnd()
    var appended = false
    let interval = try take.copy(completeBytes: end) {
        if !appended {
            try! writer.write(contentsOf: packets.suffix(packet))
            appended = true
        }
        return false
    }
    try writer.close()
    precondition(appended && interval.packets == 41..<count)
    let copied = try Data(contentsOf: interval.url)
    let grown = try Data(contentsOf: partial)
    precondition(copied == packets[(41 * packet)..<end] && grown == packets)
    precondition(!FileManager.default.fileExists(atPath: target.path))

    func rejects(_ bytes: Int, cancelled: () -> Bool = { false }) {
        precondition((try? take.copy(completeBytes: bytes, cancelled: cancelled)) == nil)
    }
    rejects(end - 1)
    rejects((count + 2) * packet)
    rejects(end) { true }
    try FileManager.default.moveItem(at: partial, to: target)
    try packets.write(to: partial, options: .withoutOverwriting)
    rejects(end)
    try FileManager.default.removeItem(at: partial)
    try FileManager.default.createSymbolicLink(at: partial, withDestinationURL: target)
    precondition(OpenLiveTake(destination: target) == nil)
    try FileManager.default.removeItem(at: partial)
    let saved = try Data(contentsOf: target)
    precondition(saved == packets)

    let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
    func review(_ live: OpenLiveTake, _ source: Data, through watermark: Int, name: String) throws -> [Substring] {
        let clip = try live.copy(completeBytes: watermark) { false }
        let movie: PreviousInterval.Playback
        do { movie = try clip.playback(task: VMAFJob()) }
        catch { throw NSError(domain: "LiveReviewCheck", code: 1, userInfo: [
            NSLocalizedDescriptionKey: "\(name): \(error.localizedDescription)"
        ]) }
        precondition(movie.file.current && movie.program == 1)
        let frames = folder.appendingPathComponent(name + ".frames")
        try VMAFJob().invoke([ffmpeg.path, "-nostdin", "-n", "-v", "error", "-xerror",
                              "-protocol_whitelist", "file", "-i", movie.file.url.path,
                              "-map", "0:v:0", "-fps_mode", "passthrough", "-enc_time_base", "1:90000",
                              "-f", "framemd5", frames.path], [], folder, timeoutSeconds: 15)
        let hashes = try String(contentsOf: frames, encoding: .utf8)
        let exact = try Data(contentsOf: clip.url)
        precondition(exact == source.prefix(watermark))
        return hashes.split(separator: "\n").filter { !$0.hasPrefix("#") }
    }

    for url in media {
        let source = try Data(contentsOf: url)
        try source.write(to: partial, options: .withoutOverwriting)
        let live = OpenLiveTake(destination: target)!
        // The staging file has bytes beyond the last reported complete packet.
        let watermark = (source.count / packet * 3 / 4) * packet
        let frames = try review(live, source, through: watermark, name: url.lastPathComponent)
        precondition(frames.count > 20)
        if url.lastPathComponent == "AVC.ts" {
            // This fixture has one access unit per video PES. Compare an exact
            // PES boundary with a cut two TS packets into the next picture.
            let starts = stride(from: 0, to: source.count, by: packet).filter { start in
                let flags = source[start + 3]
                guard source[start + 1] & 0x40 != 0, flags & 0x10 != 0 else { return false }
                let payload = start + (flags & 0x20 == 0 ? 4 : 5 + Int(source[start + 4]))
                return payload + 4 <= start + packet && source[payload..<(payload + 3)].elementsEqual([0, 0, 1]) &&
                    source[payload + 3] & 0xf0 == 0xe0
            }
            precondition(starts.count == 75 && starts[54] + 2 * packet < starts[55])
            let complete = try review(live, source, through: starts[54], name: "AVC-complete-PES")
            let incomplete = try review(live, source, through: starts[54] + 2 * packet, name: "AVC-incomplete-PES")
            precondition(complete.count == 54 && incomplete == complete)
        }
        let unchanged = try Data(contentsOf: partial)
        precondition(unchanged == source)
        try FileManager.default.removeItem(at: partial)
        print("PASS \(url.lastPathComponent) fixed interval and playable program")
    }
    print("PASS bounded packet copy, append isolation, cancellation, and path replacement refusal")
}

@MainActor
func checkIntervalEncode(in folder: URL, avc: URL, player: Data) throws -> URL {
    let target = folder.appendingPathComponent("EncodeCapture.ts")
    let partial = target.appendingPathExtension("partial")
    let source = try Data(contentsOf: avc)
    let packet = OpenLiveTake.packetSize
    let cap = OpenLiveTake.maxPackets
    let nullPacket = Data([0x47, 0x1f, 0xff, 0x10] + Array(repeating: 0xff, count: packet - 4))
    var recording = source
    while recording.count < (cap + 4) * packet { recording.append(nullPacket) }
    try recording.write(to: partial, options: .withoutOverwriting)
    let take = OpenLiveTake(destination: target)!
    let interval = try take.copy(completeBytes: recording.count, position: 0) { false }
    precondition(interval.packets == 0..<cap)
    let playback = try interval.playback(task: VMAFJob())
    guard playback.canEncode else {
        throw NSError(domain: "LiveReviewCheck", code: 2, userInfo: [
            NSLocalizedDescriptionKey: "Unsuitable encode fixture copy: \(playback.file.label)"
        ])
    }

    let writer = try FileHandle(forWritingTo: partial)
    try writer.seekToEnd()
    defer { try? writer.close() }
    func appendPackets() throws {
        try writer.write(contentsOf: nullPacket)
        recording.append(nullPacket)
    }

    let cancelled = VMAFJob()
    cancelled.cancel()
    do {
        _ = try playback.encodeB(player: player, task: cancelled)
        preconditionFailure("A cancelled encode produced a take")
    } catch VMAFJob.Failure.cancelled {}
    precondition(playback.canEncode)

    let live = LiveInput(side: "a")
    let route = LiveRecording()
    let capture = CaptureBridge()
    var recordingActivity = [Bool]()
    capture.onMediaChange = { _, recording, _ in recordingActivity.append(recording) }
    capture.tunerChanged(true)
    live.startIntervalEncode { try playback.encodeB(player: player, task: $0) }
    precondition(live.intervalEncodeBusy && !live.prepareEncodedIntervalB(for: route))
    try appendPackets()
    let deadline = Date().addingTimeInterval(60)
    while live.intervalEncodeBusy && Date() < deadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.01))
    }
    guard let takeB = live.encodedIntervalB, takeB.current else {
        throw NSError(domain: "LiveReviewCheck", code: 3, userInfo: [
            NSLocalizedDescriptionKey: live.intervalEncodeMessage ?? "Interval encode did not finish"
        ])
    }
    let urlB = takeB.url
    let frames = folder.appendingPathComponent("Encoded.frames")
    let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
    try VMAFJob().invoke([ffmpeg.path, "-nostdin", "-n", "-v", "error", "-xerror", "-protocol_whitelist", "file",
                          "-i", urlB.path, "-map", "0:v:0", "-f", "framemd5", frames.path], [], folder, timeoutSeconds: 15)
    let hashes = try String(contentsOf: frames, encoding: .utf8)
    precondition(hashes.split(separator: "\n").filter { !$0.hasPrefix("#") }.count == 75)

    // Seed a distinct prior B and use the same one-shot route as the sheet.
    let priorURL = folder.appendingPathComponent("Prior.mp4")
    try FileManager.default.copyItem(at: playback.file.url, to: priorURL)
    let prior = Pick(priorURL)!
    func stamp(_ file: Pick) -> [String: Any] {
        ["name": file.url.lastPathComponent, "size": file.size,
         "modified": floor(file.modified.timeIntervalSince1970) * 1000]
    }
    func selection(_ file: Pick, prior: [[String: Any]]) -> [String: Any] {
        stamp(file).merging(["prior": prior, "active": 0]) { _, new in new }
    }
    route.prepareIntervalB(prior)
    precondition(route.routeIntervalB(to: capture) == [prior.url])
    precondition(capture.selectLiveIntervalB(selection(prior, prior: [])) as? Bool == true)

    // Hold the worker so cancellation wins even if a result arrives later.
    let started = DispatchSemaphore(value: 0)
    let release = DispatchSemaphore(value: 0)
    live.startIntervalEncode { job in
        started.signal()
        precondition(release.wait(timeout: .now() + 5) == .success && job.isCancelled)
        return prior
    }
    precondition(started.wait(timeout: .now() + 5) == .success)
    try appendPackets()
    live.cancelIntervalEncode()
    release.signal()
    VMAFJob.drainOnQuit()
    var callbacksDrained = false
    DispatchQueue.main.async { callbacksDrained = true }
    let cancellationDeadline = Date().addingTimeInterval(3)
    while !callbacksDrained && Date() < cancellationDeadline {
        RunLoop.current.run(until: Date().addingTimeInterval(0.01))
    }
    precondition(callbacksDrained)
    precondition(!live.intervalEncodeBusy && live.intervalEncodeMessage == "Interval encode cancelled.")
    precondition(live.encodedIntervalB?.isCurrentTake(takeB) == true && capture.tapeFiles?["b"]?.isCurrentTake(prior) == true)

    precondition(live.prepareEncodedIntervalB(for: route))
    precondition(route.routeIntervalB(to: capture) == [urlB] && route.routeIntervalB(to: capture) == nil)
    precondition(capture.selectLiveIntervalB(selection(takeB, prior: [])) as? Bool == false)
    precondition(capture.tapeFiles?["b"]?.isCurrentTake(prior) == true)
    precondition(live.prepareEncodedIntervalB(for: route) && route.routeIntervalB(to: capture) == [urlB])
    let reply = capture.selectLiveIntervalB(selection(takeB, prior: [stamp(prior)])) as? [String: Any]
    guard let token = reply?["recall"] as? String else { preconditionFailure("B recall was not issued") }
    precondition(capture.tapeFiles?["b"]?.isCurrentTake(takeB) == true)
    precondition(capture.selectLiveIntervalB(selection(takeB, prior: [stamp(prior)])) as? Bool == false)
    let recall = stamp(prior).merging(["op": "select", "side": "b", "source": "quickRecall",
                                     "token": token, "previousSlot": 1, "slot": 0]) { _, new in new }
    precondition(capture.recallQuickB(recall) as? Bool == true && capture.tapeFiles?["b"]?.isCurrentTake(prior) == true)
    precondition(recordingActivity.count >= 4 && recordingActivity.allSatisfy { $0 })
    try appendPackets()

    let captured = try Data(contentsOf: partial)
    let reviewed = try Data(contentsOf: interval.url)
    precondition(captured == recording && reviewed == recording.prefix(cap * packet))
    try FileManager.default.removeItem(at: interval.url)
    precondition(!playback.canEncode && takeB.current)
    precondition(!FileManager.default.fileExists(atPath: target.path))
    print("PASS interval encode, late cancellation, one-shot B selection and prior B recall while the generated take grows")
    return urlB
}

let reviewTestInputs = CommandLine.arguments.dropFirst().map { URL(fileURLWithPath: $0) }
do {
    try checkLiveReview(in: reviewTestInputs[0], media: Array(reviewTestInputs[1...2]))
    let encoded = try MainActor.assumeIsolated {
        try checkHLSSelection(in: reviewTestInputs[0], media: reviewTestInputs[4])
        return try checkIntervalEncode(in: reviewTestInputs[0], avc: reviewTestInputs[4],
                                player: Data(contentsOf: reviewTestInputs[3]))
    }
    precondition(!FileManager.default.fileExists(atPath: encoded.path))
}
catch {
    FileHandle.standardError.write(Data(("\(error): \(error.localizedDescription)\n").utf8))
    exit(1)
}
