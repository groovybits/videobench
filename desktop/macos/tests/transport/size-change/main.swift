// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func check(_ name: String) {
    let source = directory.appendingPathComponent(name + ".ts")
    let picks: [Pick]
    do {
        picks = try TransportMovie.prepare([source], task: VMAFJob(), allowPreview: nil)
    } catch TransportMovie.Failure.decoder where name == "switch" {
        print("switch declined before playback (decoder)")
        return
    } catch {
        fail("\(name) unexpected import failure: \(error)")
    }
    guard picks.count == 1, let pick = picks.first, pick.current, !pick.isPreviewProxy,
          let recording = pick.recording, recording.program == 101, recording.audioPID == 257,
          recording.picturePackets.count == 90 else {
        fail("\(name) expected program 101, AAC PID 257 and 90 mapped pictures")
    }
    defer { withExtendedLifetime(pick) {} }
    let times = recording.picturePackets.map { Int((Double($0[0]) * 100 / 9).rounded()) }.sorted()
    var read = 0
    do {
        let reader = try MovieReader(url: pick.url, startUs: 0, endUs: 5_000_000, width: 160, height: 90)
        defer { reader.cancel() }
        while let frame = try reader.next() {
            guard read < times.count, frame.timeUs == times[read] else {
                fail("\(name) unexpected presentation time at picture \(read)")
            }
            read += 1
        }
    } catch {
        fail("\(name) accepted with 90 anchors, reader failed after \(read) pictures: \(error)")
    }
    guard read == times.count else { fail("\(name) accepted but ended after \(read) of 90 pictures") }
    print("\(name) read all \(read) mapped pictures")
}

check("stable")
check("switch")
