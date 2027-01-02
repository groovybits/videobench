// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

struct Request: Decodable {
    let program, videoPID, height: Int
    let audioPID: Int?
    let audioCodec: String?
    let reject: Bool
}

struct Finding: Codable {
    let kind, check, reason: String
}

struct MatrixResult: Encodable {
    var findings = [Finding]()
    var rejected = false
    var program: Int?
    var videoPID: Int?
    var audioPID: Int?
    var displayWidth: Int?
    var displayHeight: Int?
    var timesUs = [Int]()
    var centers: [Double?] = []

    mutating func fail(_ check: String, _ reason: String, kind: String = "product") {
        findings.append(Finding(kind: kind, check: check, reason: reason))
    }
}

func run(_ request: Request, source: URL, output: URL) -> MatrixResult {
    var result = MatrixResult()
    let picks: [Pick]
    do {
        picks = try TransportMovie.prepare([source], task: VMAFJob(),
            allowPreview: { _, _ in true },
            choose: { _, choices in
                let program = "Program \(request.program) ·"
                let video = "review PID \(request.videoPID) ·"
                let audio = request.audioPID.map { "\(request.audioCodec?.uppercased() ?? "") PID \($0) ·" }
                    ?? " · Video only"
                return choices.firstIndex {
                    $0.hasPrefix(program) && $0.contains(video) && $0.contains(audio)
                }
            })
    } catch TransportMovie.Failure.tracks where request.reject {
        result.rejected = true
        return result
    } catch VMAFJob.Failure.missing {
        result.fail("import", "Importer could not resolve its Homebrew tools", kind: "environment")
        return result
    } catch VMAFJob.Failure.timeout {
        result.fail("import", "Importer tool timed out", kind: "environment")
        return result
    } catch {
        result.fail("import", "\(error): \(error.localizedDescription)")
        return result
    }
    if request.reject {
        result.fail("reject", "Importer accepted MPEG-1")
        return result
    }
    guard picks.count == 1, let pick = picks.first else {
        result.fail("import", "Expected one selected file, got \(picks.count)")
        return result
    }
    // Pick resolves the selected path, including macOS's /tmp alias.
    if !pick.isPreviewProxy || !pick.offersOriginalTS ||
        pick.original?.url != source.resolvingSymlinksInPath() ||
        pick.original?.identity != Pick(source)?.identity {
        result.fail("selection", "Expected an MPEG-2 playback copy with its original TS grant")
    }
    if let download = Pick.Download(pick) {
        result.program = download.recording.program
        result.videoPID = download.recording.pid
        result.audioPID = download.recording.audioPID
        do {
            let copy = try download.stage(into: output, canceled: { false })
            try download.publish(copy, selected: pick, canceled: false)
        } catch {
            result.fail("download", "\(error)")
        }
    } else {
        result.fail("download", "No original TS download grant")
    }

    do {
        try FileManager.default.copyItem(at: pick.url, to: output.appendingPathComponent("review.mp4"))
    } catch {
        result.fail("export for inspection", "\(error)", kind: "harness")
    }
    do {
        let info = try MovieReader.inspect(url: pick.url)
        result.displayWidth = info.width
        result.displayHeight = info.height
        // Keep the 256 marker columns and sample the middle of the moving stripe.
        // The separate display dimensions above retain the asset's pixel aspect.
        let width = 256, height = 224
        let row = Int(76 * Double(height) / Double(request.height))
        let reader = try MovieReader(url: pick.url, startUs: 0, endUs: info.durationUs,
                                     width: width, height: height)
        while let frame = try reader.next() {
            result.timesUs.append(frame.timeUs)
            guard frame.rgba.count == width * height * 4 else {
                result.fail("MovieReader", "Invalid RGBA length at \(frame.timeUs) µs")
                break
            }
            let center: Double? = frame.rgba.withUnsafeBytes { (pixels: UnsafeRawBufferPointer) in
                let lit = (0..<width).filter { pixels[(row * width + $0) * 4] > 160 }
                guard (8...12).contains(lit.count) else { return nil }
                return Double(lit.reduce(0, +)) / Double(lit.count)
            }
            result.centers.append(center)
        }
    } catch {
        result.fail("MovieReader", "\(error): \(error.localizedDescription)")
    }
    return result
}

do {
    let args = CommandLine.arguments
    if args.count == 2, args[1] == "--tools" {
        for name in ["ffmpeg", "ffprobe"] {
            print(try VMAFJob.Tools.resolve("opt/ffmpeg/bin/" + name, "ffmpeg").path)
        }
    } else if args.count == 4, let data = args[3].data(using: .utf8) {
        let request = try JSONDecoder().decode(Request.self, from: data)
        let result = run(request, source: URL(fileURLWithPath: args[1]),
                         output: URL(fileURLWithPath: args[2], isDirectory: true))
        print(String(decoding: try JSONEncoder().encode(result), as: UTF8.self))
    } else {
        throw CocoaError(.fileReadInvalidFileName)
    }
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(2)
}
