import AVFoundation
import Foundation

enum Problem: Error { case selection, source, output, clock }

// Measure the leading empty edit separately from the first coded picture.
// A reader can present a black image in the gap.
func clock(_ url: URL) async throws -> CMTime {
    let asset = AVURLAsset(url: url, options: [
        AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue,
        AVURLAssetShouldSupportAliasDataReferencesKey: false,
        AVURLAssetPreferPreciseDurationAndTimingKey: true
    ])
    let video = try await asset.loadTracks(withMediaType: .video)
    let sound = try await asset.loadTracks(withMediaType: .audio)
    guard video.count == 1, sound.count == 1 else { throw Problem.clock }
    let spans = try await video[0].load(.segments)
    let audio = try await sound[0].load(.segments)
    let step = CMTime(value: 1, timescale: 24)
    guard spans.count == 2, spans[0].isEmpty, !spans[1].isEmpty,
          audio.count == 1, !audio[0].isEmpty, audio[0].timeMapping.target.start == .zero,
          spans[0].timeMapping.target.start == .zero,
          spans[0].timeMapping.target.duration == spans[1].timeMapping.target.start,
          spans[1].timeMapping.target.duration == CMTime(value: 3, timescale: 1),
          let cursor = video[0].makeSampleCursor(presentationTimeStamp: .negativeInfinity)
    else { throw Problem.clock }
    for i in 0..<72 {
        let pts = cursor.presentationTimeStamp - spans[1].timeMapping.source.start
        guard pts == CMTimeMultiply(step, multiplier: Int32(i)),
              cursor.stepInPresentationOrder(byCount: 1) == (i == 71 ? 0 : 1)
        else { throw Problem.clock }
    }
    guard cursor.currentSampleDuration == step else { throw Problem.clock }
    return spans[1].timeMapping.target.start
}

@main struct Program {
    static func main() async {
        do { try await run() }
        catch { print("Program clock check failed", error); exit(1) }
    }

    static func run() async throws {
        let folder = URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)
        let input = folder.appendingPathComponent("two.ts")
        let original = try Data(contentsOf: input)
        let plan = try DeliveryEncode(settings: [
            "codec":"h264", "container":"mp4", "audio":"aac", "audioIndex":"0",
            "audioHz":"48000", "audioRate":"192", "channels":"2", "size":"source",
            "fps":"source", "pixel":"yuv420p", "speed":"fast", "mode":"crf",
            "crf":"22", "gop":"48", "bframes":"2", "scan":"progressive"
        ], player: Data(contentsOf: folder.appendingPathComponent("bench.js")))

        for (program, pid, tag) in [(101, 258, "eng"), (102, 514, "spa")] {
            let clips = try TransportMovie.prepare([input], task: VMAFJob(), choose: { _, choices in
                guard choices.count == 2 else { return nil }
                return choices.firstIndex { $0.hasSuffix("AAC PID \(pid) · Source tag \(tag)") }
            })
            guard clips.count == 1, let pick = clips.first, let record = pick.recording,
                  record.currentPickerProgram, record.program == program, record.audioPID == pid,
                  pick.source.identity == pick.identity, !pick.isPreviewProxy else { throw Problem.selection }
            let master = pick.source
            let prepared = try await clock(master.url)
            guard prepared == CMTime(value: 1024, timescale: 48000) else { throw Problem.source }
            let stage = try plan.run(master: master, parent: folder, task: VMAFJob())
            let receipt = try stage.publish()
            guard receipt["file"] as? String == "output.mp4", receipt["files"] as? Int == 1,
                  let name = receipt["folder"] as? String else { throw Problem.output }
            let saved = folder.appendingPathComponent(name).appendingPathComponent("output.mp4")
            let after = try await clock(saved)
            guard pick.current, record.currentPickerProgram, try Data(contentsOf: input) == original
            else { throw Problem.source }
            try FileManager.default.copyItem(at: saved, to: folder.appendingPathComponent(tag + ".mp4"))
            let status = after == prepared ? "EXACT" : "SHIFT"
            print(status, tag, prepared.seconds * 1000, after.seconds * 1000)
        }
    }
}
