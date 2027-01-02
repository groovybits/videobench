// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin

func expectFailure(_ action: () throws -> Void) {
    do { try action(); fatalError("expected rejection") } catch { }
}
func changed(_ line: Data, _ changes: [String: Any]) -> Data {
    var object = try! JSONSerialization.jsonObject(with: line) as! [String: Any]
    for (key, value) in changes { object[key] = value }
    return try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
}
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let media = try Data(contentsOf: dir.appendingPathComponent("media"))
let lines = try Data(contentsOf: dir.appendingPathComponent("receipts")).split(separator: UInt8(10)).map { Data($0) }
let disjoint = try Data(contentsOf: dir.appendingPathComponent("discontinuous")).split(separator: UInt8(10)).map { Data($0) }
precondition(lines.count == 2 && disjoint.count == 2)
var receipts = try HLSSegmentReceipts(maxSegments: 8, maxBytes: 4096)
try receipts.append(line: lines[0])
try receipts.append(line: lines[1])
let file = dir.appendingPathComponent("growing")
precondition(FileManager.default.createFile(atPath: file.path, contents: media.prefix(564)))
let fd = open(file.path, O_RDWR)
precondition(fd >= 0)
defer { close(fd) }
let first = try receipts.read(first: 40, last: 40, from: fd)
precondition(first.offset == 0 && first.data == media.prefix(564))
expectFailure { _ = try receipts.read(first: 40, last: 41, from: fd) }
precondition(lseek(fd, 0, SEEK_END) == 564)
let rest = media.dropFirst(564) + Data(repeating: 9, count: 188)
precondition(rest.withUnsafeBytes { write(fd, $0.baseAddress!, $0.count) } == rest.count)
let both = try receipts.read(first: 40, last: 41, from: fd)
precondition(both.length == media.count && both.data == media)
let second = try receipts.read(first: 41, last: 41, from: fd)
precondition(second.offset == 564 && second.data == media.dropFirst(564))
expectFailure { _ = try receipts.read(first: 40, last: 42, from: fd) }
for changes: [String: Any] in [["offset": 565], ["length": 189], ["sequence": 42],
                                ["discontinuity_sequence": 1], ["discontinuity": true],
                                ["duration": "0"], ["schema": "other"]] {
    var check = try HLSSegmentReceipts(maxSegments: 8, maxBytes: 4096)
    try check.append(line: lines[0])
    expectFailure { try check.append(line: changed(lines[1], changes)) }
}
var check = try HLSSegmentReceipts(maxSegments: 8, maxBytes: 4096)
try check.append(line: disjoint[0])
expectFailure { try check.append(line: disjoint[1]) }
expectFailure { try check.append(line: Data(repeating: 120, count: 512)) }
var bounded = try HLSSegmentReceipts(maxSegments: 8, maxBytes: 752)
try bounded.append(line: lines[0]); try bounded.append(line: lines[1])
expectFailure { _ = try bounded.read(first: 40, last: 41, from: fd) }
print("HLS receipts: passed")

let python = URL(fileURLWithPath: CommandLine.arguments[2])
for scenario in ["valid", "gap", "fmp4", "partial", "oversized", "tail", "bad-ts"] {
    let capture = try HLSReceiptCapture(python: python, script: dir.appendingPathComponent(scenario + ".py"),
                                        endpoint: "http://127.0.0.1/live.m3u8", seconds: 3, directory: dir)
    let file = dir.appendingPathComponent(scenario + ".ts")
    if scenario == "valid" {
        let committed = try capture.receive(file: file, seconds: 3)
        var expected = Data()
        for segment in [media.prefix(564), media.dropFirst(564)] {
            for _ in 0..<512 { expected.append(segment) }
        }
        precondition(committed.offset == 0 && committed.data == expected)
    } else if scenario == "fmp4" {
        do {
            _ = try capture.receive(file: file, seconds: 3)
            fatalError("expected fMP4 rejection")
        } catch HLSReceiptCapture.Failure.worker(4) {
            precondition(try! Data(contentsOf: file).isEmpty)
        }
    } else {
        expectFailure { _ = try capture.receive(file: file, seconds: 3) }
    }
}
print("HLS capture pipes: passed")

let segmentBytes = 128 * 188
func rollingCapture(_ name: String) throws -> HLSReceiptCapture {
    try HLSReceiptCapture(python: python, script: dir.appendingPathComponent(name + ".py"),
                          endpoint: "https://fixture.invalid/live.m3u8", seconds: 30,
                          directory: dir, monitor: true)
}
func segmentNumbers(_ data: Data) -> [UInt8] {
    stride(from: 4, to: data.count, by: segmentBytes).map { data[$0] }
}
func partialFiles() throws -> Set<URL> {
    Set(try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
        .filter { $0.lastPathComponent.hasSuffix(".ts.partial") })
}

let limitedDestination = dir.appendingPathComponent("limited.ts")
let reserve = UInt64(72 * 1024 * 1024)
var probes = 0
let limited = try HLSArchive(destination: limitedDestination) { _ in
    probes += 1
    return reserve + UInt64(segmentBytes) - (probes == 1 ? 0 : 1)
}
let limitedPartial = try partialFiles().first!
let monitor = try rollingCapture("rolling")
let window = monitor.rolling!
var earlier: HLSRollingWindow.Selection?
var review: HLSSegmentReceipts.Interval?
let saved = try monitor.receiveRolling(archive: limited) { metrics, retained in
    let seq = UInt64(39 + metrics[1] / 128)
    precondition(try! Data(contentsOf: limitedPartial).count == segmentBytes)
    precondition(limited.stoppedForSpace == (seq > 40))
    let choices = window.selections()
    precondition(choices.last?.sequences == seq...seq)
    precondition(retained == min(Int(seq - 39), 15) * segmentBytes)
    switch seq {
    case 41:
        earlier = choices.first!
        precondition(earlier!.sequences == 40...41)
        review = try! window.read(earlier!)
        precondition(segmentNumbers(review!.data) == [40, 41])
    case 50:
        // Leave an earlier review while the same worker advances.
        precondition(segmentNumbers(review!.data) == [40, 41])
        review = nil
        precondition(segmentNumbers(try! window.read(choices.last!).data) == [50])
    case 54:
        precondition(window.contains(earlier!))
    case 55:
        precondition(!window.contains(earlier!))
        expectFailure { _ = try window.read(earlier!) }
    default:
        break
    }
}
precondition(saved.offset == UInt64(6 * segmentBytes))
precondition(segmentNumbers(saved.data) == Array(46...60))
precondition(window.selections().isEmpty)
expectFailure { _ = try window.read(earlier!) }
let limitedSize = try limited.finish()
precondition(limitedSize == segmentBytes && probes == 2)
precondition(segmentNumbers(try! Data(contentsOf: limitedDestination)) == [40])
expectFailure { _ = try limited.finish() }

let collision = dir.appendingPathComponent("collision.ts")
let collisionArchive = try HLSArchive(destination: collision)
expectFailure { try collisionArchive.append(media, offset: 188) }
try collisionArchive.append(media, offset: 0)
expectFailure { try collisionArchive.append(media, offset: 0) }
let collisionPartial = try partialFiles().first!
let marker = Data([42])
try marker.write(to: collision, options: .withoutOverwriting)
expectFailure { _ = try collisionArchive.finish() }
expectFailure { _ = try HLSArchive(destination: collision) }
precondition(try! Data(contentsOf: collision) == marker)
precondition(try! Data(contentsOf: collisionPartial) == media)

let swapped = dir.appendingPathComponent("swapped.ts")
let oldPartials = try partialFiles()
let swappedArchive = try HLSArchive(destination: swapped)
try swappedArchive.append(media, offset: 0)
let staging = try partialFiles().subtracting(oldPartials).first!
let moved = dir.appendingPathComponent("moved.ts")
try FileManager.default.moveItem(at: staging, to: moved)
try media.write(to: staging, options: .withoutOverwriting)
expectFailure { _ = try swappedArchive.finish() }
precondition(!FileManager.default.fileExists(atPath: swapped.path))
precondition(try! Data(contentsOf: moved) == media)

// Evict after the selected bytes are pinned, before the copy starts. The
// append runs synchronously here, proving the window lock is not held.
let racing = HLSRollingWindow(seconds: 30, maxBytes: 1200)
private let raceA = try HLSSegmentReceipts.Receipt.parse(lines[0], maxBytes: 1200)
private let raceB = try HLSSegmentReceipts.Receipt.parse(lines[1], maxBytes: 1200)
_ = try racing.append(raceA, data: Data(media.prefix(564)))
let pinnedSelection = racing.selections()[0]
let pinned = try racing.snapshot(pinnedSelection) {
    _ = try! racing.append(raceB, data: Data(media.dropFirst(564)))
    precondition(!racing.contains(pinnedSelection))
}
precondition(pinned.offset == 0 && pinned.data == media.prefix(564))
expectFailure { _ = try racing.read(pinnedSelection) }
let invalidated = HLSRollingWindow(seconds: 30, maxBytes: 1200)
_ = try invalidated.append(raceA, data: Data(media.prefix(564)))
let invalidSelection = invalidated.selections()[0]
expectFailure { _ = try invalidated.snapshot(invalidSelection) { invalidated.invalidate() } }

let small = HLSRollingWindow(seconds: 30, maxBytes: 1200)
private let a = try HLSSegmentReceipts.Receipt.parse(lines[0], maxBytes: 1200)
private let b = try HLSSegmentReceipts.Receipt.parse(lines[1], maxBytes: 1200)
_ = try small.append(a, data: Data(media.prefix(564)))
let oldSelection = small.selections()[0]
_ = try small.append(b, data: Data(media.dropFirst(564)))
expectFailure { _ = try small.read(oldSelection) }
let onlyWhole = try small.committedTail()
precondition(onlyWhole.offset == 564 && onlyWhole.data == media.dropFirst(564))

let gap = try rollingCapture("rolling-gap")
let gapWindow = gap.rolling!
let gapDestination = dir.appendingPathComponent("gap-archive.ts")
let existingPartials = try partialFiles()
let gapArchive = try HLSArchive(destination: gapDestination)
let gapPartial = try partialFiles().subtracting(existingPartials).first!
var beforeGap: HLSRollingWindow.Selection?
expectFailure {
    _ = try gap.receiveRolling(archive: gapArchive) { metrics, _ in
        if metrics[1] == 256 {
            beforeGap = gapWindow.selections().last!
            precondition(segmentNumbers(try! gapWindow.read(beforeGap!).data) == [41])
            try! Data().write(to: dir.appendingPathComponent("selected"))
        }
    }
}
expectFailure { _ = try gapArchive.finish() }
precondition(!FileManager.default.fileExists(atPath: gapDestination.path))
precondition(segmentNumbers(try! Data(contentsOf: gapPartial)) == [40, 41])
expectFailure { _ = try gapWindow.read(beforeGap!) }
precondition(gapWindow.selections().isEmpty)
let stoppable = try rollingCapture("rolling-stop")
let stopDestination = dir.appendingPathComponent("stopped.ts")
let stopArchive = try HLSArchive(destination: stopDestination)
let stopped = try stoppable.receiveRolling(archive: stopArchive) { metrics, _ in
    if metrics[1] == 256 { stoppable.stop() }
}
precondition(segmentNumbers(stopped.data) == [40, 41])
let stopSize = try stopArchive.finish()
precondition(stopSize == stopped.length && (try! Data(contentsOf: stopDestination)) == stopped.data)
print("Rolling HLS review, expiry, discontinuity and stop: passed")

let large = try rollingCapture("rolling-large")
let largeArchive = try HLSArchive(destination: dir.appendingPathComponent("large.ts"))
var largeUpdates = 0
let largeTail = try large.receiveRolling(archive: largeArchive) { _, retained in
    largeUpdates += 1
    precondition(retained <= 32 * 1024 * 1024)
}
let largeSize = try largeArchive.finish()
precondition(largeUpdates == 20 && largeSize > 32 * 1024 * 1024)
precondition(largeTail.offset > 0 && !largeArchive.stoppedForSpace)
print("HLS archive: reserve cutoff, exclusive finalization and partial evidence passed")

// Keep a receipt-backed copy while the real worker advances beyond its window.
let realMedia = try rollingCapture("rolling-media")
let realWindow = realMedia.rolling!
var selected: HLSRollingWindow.Selection?
var retained: HLSSegmentReceipts.Interval?
var count = 0
_ = try realMedia.receiveRolling { _, _ in
    count += 1
    if count == 2 {
        selected = realWindow.selections().first!
        precondition(selected!.sequences == 40...41)
        retained = try! realWindow.read(selected!)
    }
    if count == 17 {
        precondition(!realWindow.contains(selected!))
        expectFailure { _ = try realWindow.read(selected!) }
        precondition(retained!.length == retained!.data.count && retained!.offset == 0)
    }
}
precondition(count == 20 && realWindow.selections().isEmpty)
expectFailure { _ = try realWindow.read(selected!) }
try retained!.data.write(to: dir.appendingPathComponent("retained.ts"))
print("Receipt retained across rolling eviction and ingest completion: passed")


// A reserve stop before the first complete segment must not publish an empty tape.
let noRoomURL = dir.appendingPathComponent("no-room.ts")
let noRoom = try HLSArchive(destination: noRoomURL, availableSpace: { _ in 0 })
try noRoom.append(media, offset: 0)
precondition(noRoom.stoppedForSpace)
expectFailure { _ = try noRoom.finish() }
precondition(!FileManager.default.fileExists(atPath: noRoomURL.path))
expectFailure { _ = try HLSArchive(destination: noRoomURL) }
