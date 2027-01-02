// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@MainActor
func checkHLSSelection(in folder: URL, deliveryPlayer: Data) throws {
    let script = folder.appendingPathComponent("hls-review-fixture.py").resolvingSymlinksInPath()
    let segments = try (0..<19).map { index in
        try Data(contentsOf: folder.appendingPathComponent(String(format: "segment-%02d.ts", index)))
    }
    let program = """
    import json, os, time
    from pathlib import Path
    def receive():
        folder = Path(__file__).parent
        damaged = (folder / 'damaged').exists()
        offset = 0
        for i in range(19):
            marker = {3: 'evict', 17: 'encoding', 18: 'returned'}.get(i)
            if damaged and i == 1: marker = 'short'
            while marker and not (folder / marker).exists(): time.sleep(0.01)
            segment = bytearray((folder / f'segment-{i:02d}.ts').read_bytes())
            if damaged and i == 0:
                at = next(p for p in range(0, len(segment), 188)
                          if segment[p+1] & 31 == 1 and segment[p+2] == 0
                          and segment[p+3] & 32 and segment[p+4])
                segment[at+5] |= 128
            os.write(1, segment)
            if i == 2:
                (folder / 'unreceipted').touch()
                while not (folder / 'advance').exists(): time.sleep(0.01)
            receipt = dict(schema='hls-segment/1', offset=offset, length=len(segment), sequence=i,
                           duration='2' if damaged and i == 1 else '1',
                           discontinuity=False, discontinuity_sequence=0,
                           metrics=[0, (offset+len(segment))//188, 0, 0, 0, 0])
            os.write(3, (json.dumps(receipt)+'\\n').encode())
            offset += len(segment)
        while True: time.sleep(0.01)
    """
    try program.write(to: script, atomically: true, encoding: .utf8)
    func waitFor(_ description: String, timeout: TimeInterval = 20, _ ready: () -> Bool) {
        let deadline = Date().addingTimeInterval(timeout)
        while !ready() && Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.01))
        }
        precondition(ready(), description)
    }
    func signal(_ marker: String) throws {
        try Data().write(to: folder.appendingPathComponent(marker))
    }

    let live = LiveInput(side: "a")
    let savedURL = folder.appendingPathComponent("HLS-whole.ts")
    let partialURL = savedURL.appendingPathExtension("partial")
    let expectedWhole = segments.reduce(into: Data()) { $0.append($1) }
    func checkArchivePrefix(_ count: Int) throws {
        let expected = segments.prefix(count).reduce(into: Data()) { $0.append($1) }
        let actual = try Data(contentsOf: partialURL)
        precondition(actual == expected, "HLS archive prefix changed or missed a segment")
    }
    func packetCount(_ count: Int) -> Int {
        segments.prefix(count).reduce(0) { $0 + $1.count } / 188
    }
    live.endpoint = "https://fixture.invalid/live.m3u8"
    defer { live.cancel() }
    try live.startHLSCapture(seconds: 30, monitor: true, script: script, recordTo: savedURL)
    let run = live.runID
    waitFor("initial HLS segments") { live.hlsSelections.last?.sequences.upperBound == 1 }
    live.selectHLSReview(at: 0, from: live.hlsSelections)
    waitFor("next segment bytes are present without a receipt") {
        FileManager.default.fileExists(atPath: folder.appendingPathComponent("unreceipted").path)
    }
    precondition(live.hlsSelections.last?.sequences.upperBound == 1)
    try checkArchivePrefix(2)
    waitFor("displayed HLS packets through segment 1") { live.progress?.packets == packetCount(2) }
    try signal("advance")
    waitFor("HLS ingest advanced before Review") { live.hlsSelections.last?.sequences.upperBound == 2 }
    let selection = live.hlsPinnedSelection!
    precondition(selection.sequences == 0...1 && live.hlsSelections.first?.sequences == 0...2)
    waitFor("displayed HLS packets advance while selection is pinned") {
        live.progress?.packets == packetCount(3)
    }
    precondition(live.hlsPinnedSelection?.sequences == selection.sequences)
    try checkArchivePrefix(3)

    let evicted = DispatchSemaphore(value: 0)
    live.reviewHLSSegments(selection, prepare: { interval, job in
        precondition(evicted.wait(timeout: .now() + 20) == .success)
        // Use the same complete-segment policy as the live HLS control.
        do { return try interval.playback(task: job, allowDamagedPreview: false) }
        catch {
            FileHandle.standardError.write(Data("Generated HLS playback: \(error.localizedDescription)\n".utf8))
            throw error
        }
    })
    try signal("evict")
    waitFor("HLS selection evicted during preparation") { live.hlsSelections.first?.sequences.lowerBound == 1 }
    evicted.signal()
    waitFor("pinned HLS playback prepared") { !live.hlsReviewBusy }
    if case .failed(let message) = live.review {
        throw NSError(domain: "HLSReview", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
    guard case .ready(let interval, let playback, let player) = live.review else {
        preconditionFailure("Pinned HLS review did not complete after eviction")
    }
    let pinned = try Data(contentsOf: interval.url)
    let source = segments[0] + segments[1]
    precondition(pinned == source && interval.packets == 0..<(source.count / 188))
    precondition(playback.canEncode && playback.program == 1 && playback.file.recording?.audioPID == 257)
    waitFor("displayed HLS packets through segment 16 during review") {
        live.progress?.packets == packetCount(17)
    }
    let reviewedPackets = live.progress!.packets
    live.encodeReviewedIntervalB(player: deliveryPlayer)
    precondition(live.intervalEncodeBusy)
    try signal("encoding")
    waitFor("HLS ingest and recording continued after Encode to B") { live.hlsSelections.last?.sequences.upperBound == 17 }
    waitFor("displayed HLS packets advance during pinned playback") {
        live.progress?.packets == packetCount(18)
    }
    precondition(live.progress!.packets > reviewedPackets && live.hlsPinnedSelection?.sequences == selection.sequences)
    guard case .ready(let stillPinned, _, _) = live.review else {
        preconditionFailure("Live updates interrupted pinned HLS playback")
    }
    let stillPinnedBytes = try Data(contentsOf: stillPinned.url)
    precondition(stillPinned === interval && stillPinnedBytes == source)
    try checkArchivePrefix(18)
    waitFor("HLS Encode to B completed", timeout: 60) { !live.intervalEncodeBusy }
    guard let encoded = live.encodedIntervalB, encoded.current else {
        preconditionFailure(live.intervalEncodeMessage ?? "Missing encoded HLS take")
    }
    precondition(live.prepareEncodedIntervalB(for: LiveRecording()))

    // Hold a real replacement at the worker boundary before it can publish B.
    let verifiedB = try Data(contentsOf: encoded.url)
    let replacementReady = DispatchGroup()
    replacementReady.enter()
    let publishReplacement = DispatchSemaphore(value: 0)
    VMAFJob.drainOnQuit()
    live.startIntervalEncode { job in
        let replacement = try playback.encodeB(player: deliveryPlayer, task: job)
        precondition(replacement.current && replacement.url != encoded.url)
        replacementReady.leave()
        precondition(publishReplacement.wait(timeout: .now() + 10) == .success && job.isCancelled)
        return replacement
    }
    precondition(live.intervalEncodeBusy)
    waitFor("replacement HLS encode reached the publication boundary", timeout: 60) {
        replacementReady.wait(timeout: .now()) == .success
    }
    live.cancelIntervalEncode()
    publishReplacement.signal()
    var workerDrained = false
    waitFor("cancelled HLS encode released the job slot") {
        if !workerDrained { workerDrained = VMAFJob().start {} }
        return workerDrained
    }
    var callbackDrained = false
    DispatchQueue.main.async { callbackDrained = true }
    waitFor("cancelled HLS encode callback drained") { callbackDrained }
    precondition(!live.intervalEncodeBusy && live.intervalEncodeMessage == "Interval encode cancelled.")
    precondition(live.encodedIntervalB?.isCurrentTake(encoded) == true)
    precondition(live.prepareEncodedIntervalB(for: LiveRecording()))
    try checkArchivePrefix(18)

    // Replacing the pinned bytes revokes the source even after successful review.
    try (segments[1] + segments[0]).write(to: interval.url, options: .atomic)
    precondition(!playback.canEncode)
    do {
        _ = try playback.encodeB(player: deliveryPlayer, task: VMAFJob())
        preconditionFailure("Encoded a replaced HLS snapshot")
    } catch DeliveryEncode.Failure.master {}
    live.returnLive()
    precondition(live.review == nil && live.hlsPinnedSelection == nil && player.currentItem == nil)
    precondition(live.runID == run && live.showingHLSMonitor)

    let abandoning = DispatchSemaphore(value: 0), finishAbandoned = DispatchSemaphore(value: 0)
    live.reviewHLSSegments(live.hlsSelections.last!, prepare: { _, job in
        abandoning.signal()
        precondition(finishAbandoned.wait(timeout: .now() + 20) == .success && job.isCancelled)
        return playback
    })
    precondition(abandoning.wait(timeout: .now() + 10) == .success && live.hlsReviewBusy)
    live.returnLive()
    precondition(live.review == nil && !live.hlsReviewBusy)
    try signal("returned")
    waitFor("HLS recording advanced after cancellation and Return Live") { live.hlsSelections.last?.sequences.upperBound == 18 }
    try checkArchivePrefix(19)
    let nextSelection = live.hlsSelections.dropLast().last!
    precondition(nextSelection.sequences == 17...18)
    live.reviewHLSSegments(nextSelection)
    precondition(live.hlsReviewBusy, "Review HLS must accept a new selection before cancellation drains")
    finishAbandoned.signal()
    waitFor("replacement HLS review completed") { !live.hlsReviewBusy }
    guard case .ready(let replacement, _, _) = live.review else {
        preconditionFailure("The replacement review did not reach playback")
    }
    let replacementBytes = try Data(contentsOf: replacement.url)
    precondition(replacementBytes == segments[17] + segments[18])
    precondition(live.runID == run && live.showingHLSMonitor)
    print("PASS Return Live accepts another HLS review while the cancelled job drains and recording advances")
    live.returnLive()
    live.reviewHLSSegments(selection)
    guard case .failed = live.review else { preconditionFailure("Accepted an evicted, unpinned request") }
    live.returnLive()

    // Hold a successful result until Stop has saved the tail and a new capture has started.
    let preparing = DispatchSemaphore(value: 0), release = DispatchSemaphore(value: 0)
    live.reviewHLSSegments(live.hlsSelections.last!, prepare: { _, job in
        preparing.signal()
        precondition(release.wait(timeout: .now() + 20) == .success && job.isCancelled)
        return playback
    })
    precondition(preparing.wait(timeout: .now() + 10) == .success)
    live.stop()
    precondition(live.stopping && live.review == nil)
    waitFor("Stop finished while HLS review was blocked") { !live.running }
    guard let sampleURL = live.sampleURL else { preconditionFailure(live.message) }
    let sample = try Data(contentsOf: sampleURL)
    let expectedTail = segments.suffix(16).reduce(into: Data()) { $0.append($1) }
    precondition(sample == expectedTail)
    guard let wholeTake = live.wholeTake else { preconditionFailure("Missing saved HLS whole take: \(live.message)") }
    precondition(wholeTake.url == savedURL && wholeTake.current && sampleURL != savedURL)
    let saved = try Data(contentsOf: savedURL)
    precondition(saved == expectedWhole)
    let retainedB = try Data(contentsOf: encoded.url)
    precondition(retainedB == verifiedB && live.encodedIntervalB?.isCurrentTake(encoded) == true)
    precondition(live.prepareEncodedIntervalB(for: LiveRecording()))
    // Export only after Stop, while the cancelled review worker is still held.
    try FileManager.default.copyItem(at: encoded.url, to: folder.appendingPathComponent("HLS-B.mp4"))
    let exportedB = try Data(contentsOf: folder.appendingPathComponent("HLS-B.mp4"))
    precondition(exportedB == verifiedB)
    precondition(!FileManager.default.fileExists(atPath: partialURL.path))
    guard let reopened = Pick(savedURL) else { preconditionFailure("Saved HLS take could not be reopened") }
    precondition(reopened.current && reopened.url == savedURL.resolvingSymlinksInPath())
    print("PASS cancelling HLS Encode to B preserves verified B and the archive through Return Live and Stop")
    try FileManager.default.removeItem(at: folder.appendingPathComponent("advance"))
    try signal("damaged")
    try live.startHLSCapture(seconds: 30, monitor: true, script: script)
    precondition(live.runID != run && live.hlsPinnedSelection == nil)
    release.signal()
    precondition(live.review == nil && !live.hlsReviewBusy && live.showingHLSMonitor)
    let afterCancellation = try Data(contentsOf: savedURL)
    precondition(afterCancellation == expectedWhole && wholeTake.current && reopened.current)
    waitFor("discontinuous HLS segment arrived") { live.hlsSelections.last?.sequences == 0...0 }
    live.reviewHLSSegments(live.hlsSelections.first!)
    waitFor("discontinuous HLS review completed") { !live.hlsReviewBusy }
    guard case .ready(_, let discontinuous, _) = live.review else {
        preconditionFailure("Fixture discontinuity should leave playback available")
    }
    precondition(!discontinuous.canEncode)
    live.returnLive()
    try signal("short")
    waitFor("new HLS capture reused the sequence range") { live.hlsSelections.first?.sequences == selection.sequences }
    live.reviewHLSSegments(selection)
    guard case .failed = live.review else { preconditionFailure("Accepted a selection from a previous capture") }
    live.returnLive()
    live.reviewHLSSegments(live.hlsSelections.last!)
    waitFor("short HLS review completed") { !live.hlsReviewBusy }
    guard case .ready(_, let short, _) = live.review else { preconditionFailure("Short fixture should still play") }
    precondition(!short.canEncode)
    live.encodeReviewedIntervalB(player: deliveryPlayer)
    precondition(!live.intervalEncodeBusy && live.encodedIntervalB?.isCurrentTake(encoded) == true)
    print("PASS HLS pins and encodes the selected interval during recording, with incomplete, stale and discontinuous input guards")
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

let hlsOnly = CommandLine.arguments.dropFirst().first == "--hls-only"
let reviewTestInputs = CommandLine.arguments.dropFirst(hlsOnly ? 2 : 1).map { URL(fileURLWithPath: $0) }
do {
    if hlsOnly {
        try MainActor.assumeIsolated {
            try checkHLSSelection(in: reviewTestInputs[0], deliveryPlayer: Data(contentsOf: reviewTestInputs[1]))
        }
        exit(0)
    }
    try checkLiveReview(in: reviewTestInputs[0], media: Array(reviewTestInputs[1...2]))
    let encoded = try MainActor.assumeIsolated {
        try checkHLSSelection(in: reviewTestInputs[0], deliveryPlayer: Data(contentsOf: reviewTestInputs[3]))
        return try checkIntervalEncode(in: reviewTestInputs[0], avc: reviewTestInputs[4],
                                player: Data(contentsOf: reviewTestInputs[3]))
    }
    precondition(!FileManager.default.fileExists(atPath: encoded.path))
}
catch {
    FileHandle.standardError.write(Data(("\(error): \(error.localizedDescription)\n").utf8))
    exit(1)
}
