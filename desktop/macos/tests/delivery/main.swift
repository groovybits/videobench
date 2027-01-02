// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let temp = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let server = try StaticServer(root:temp.appendingPathComponent("Resources/Web"))
let player = server.deliveryPlayer!
let response = server.reply(method:"GET", target:"/\(server.token)/lab/videobench/bench.js",
                            headers:["host":"127.0.0.1:\(server.port)"])
precondition(response.status == 200 && response.body == player)
print("PASS delivery validator uses the exact player served from staged Resources/Web")
let url = temp.appendingPathComponent("Selected deck A's master.mp4")
let master = Pick(url)!
let common = ["size":"320x180", "fps":"24", "speed":"veryfast", "bitrate":"500", "segment":"1", "gop":"24"]
func recipe(_ options: [String:String]) throws -> DeliveryEncode {
    try DeliveryEncode(settings:common.merging(options) { _,new in new }, player:player)
}
func entries() throws -> [String] {
    try FileManager.default.contentsOfDirectory(atPath: temp.path).sorted()
}

// Source fps must preserve each timestamp, including those between whole
// seconds. Compare the actual movies through the same picker used for B.
do {
    let folder = temp.appendingPathComponent("source-clock", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    let settings = ["container":"mp4", "codec":"h264", "audio":"none", "fps":"source", "bframes":"0"]
    let plan = try recipe(settings)
    func times(_ file: URL) throws -> [Int] {
        let tape = try DeliveryEncode.preparePicker(Pick(file)!, task: VMAFJob())
        let reader = try MovieReader(url: tape.url, startUs: 0, endUs: 6_000_000, width: 64, height: 36)
        defer { reader.cancel() }
        var pts = [Int]()
        while let frame = try reader.next() { pts.append(frame.timeUs) }
        return pts
    }
    let reordered = Pick(temp.appendingPathComponent("last-hold.mp4"))!
    do {
        _ = try plan.run(master: reordered, parent: folder, task: VMAFJob())
        fatalError("Accepted an edit that changes the last picture duration")
    } catch DeliveryEncode.Failure.sourceTiming {}
    let leftovers = try FileManager.default.contentsOfDirectory(atPath: folder.path)
    precondition(leftovers.isEmpty && reordered.current)

    let source = Pick(temp.appendingPathComponent("variable.mp4"))!
    let expected = try times(source.url)
    precondition(expected.count == 150 && expected[51] == 2_020_000)
    let receipt = try plan.run(master: source, parent: folder, task: VMAFJob()).publish()
    let output = folder.appendingPathComponent(receipt["folder"] as! String).appendingPathComponent("output.mp4")
    let observed = try times(output)
    precondition(source.current && observed == expected)
    print("PASS Source fps preserved all 150 variable picture times and refused an incompatible final hold")
}

// The selected AAC track ends between full packets, before the last picture.
do {
    let source = Pick(temp.appendingPathComponent("selected-aac.mp4"))!
    for (name, start) in [("selected-aac", "0"), ("selected-aac-start", "0.4"),
                          ("selected-aac-short", "2.936")] {
        let folder = temp.appendingPathComponent(name, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        let plan = try recipe(["container":"mp4", "codec":"h264", "fps":"source", "audio":"aac",
                               "audioIndex":"1", "audioHz":"48000", "channels":"2", "trimStart":start])
        let receipt = try plan.run(master: source, parent: folder, task: VMAFJob()).publish()
        precondition(source.current && receipt["file"] as? String == "output.mp4")
    }
}

// FFprobe 9 reports the last 204 presented frames and the same 820 discarded frames.
do {
    typealias Packet = DeliveryEncode.AACPacket
    let padding = Packet.Side(side_data_type: "Skip Samples", skip_samples: 0, discard_padding: 820)
    func accepts(_ side: [Packet.Side]?, duration: Int = 204, last: Bool = true) -> Bool {
        Packet(pts: 132096, dts: 132096, duration: duration, flags: "K__", side_data_list: side)
            .matches(start: 132096, first: false, last: last)
    }
    precondition(accepts(nil) && accepts([padding]))
    precondition(!accepts([]) && !accepts([padding, padding]))
    precondition(!accepts([padding], duration: 1024) && !accepts([padding], last: false))
    for (skip, discard) in [(0, 819), (0, 821), (1, 820)] {
        precondition(!accepts([.init(side_data_type: "Skip Samples", skip_samples: skip, discard_padding: discard)]))
    }
    print("PASS AAC terminal padding must agree with the short packet duration")
}

// Track 1 has ended, but track 0 is still available if explicitly chosen.
for (hz, starts) in [("48000", ["3.2", "3.201"]), ("44100", ["3", "3.001", "3.018"])] {
    let source = Pick(temp.appendingPathComponent("exhausted-\(hz).mp4"))!
    let folder = temp.appendingPathComponent("exhausted-\(hz)", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    func plan(_ track: String, _ start: String) throws -> DeliveryEncode {
        try recipe(["container":"mp4", "codec":"h264", "fps":"source", "audio":"aac",
                    "audioIndex":track, "audioHz":hz, "channels":"2", "trimStart":start])
    }
    for start in starts {
        do {
            _ = try plan("1", start).run(master: source, parent: folder, task: VMAFJob())
            fatalError("Accepted an exhausted audio track")
        } catch DeliveryEncode.Failure.exhaustedAudioTrack(1) {}
        let remaining = try FileManager.default.contentsOfDirectory(atPath: folder.path)
        precondition(remaining.isEmpty && source.current)
    }
    let receipt = try plan("0", starts[0]).run(master: source, parent: folder, task: VMAFJob()).publish()
    precondition(source.current && receipt["file"] as? String == "output.mp4")
    print("PASS start at or past the Spanish AAC end refused without fallback, explicit English saved at \(hz) Hz")
}

// Model a private writer that crosses the size limit between two polls.
// Sleeping through the check makes a stale clock sample observable even on a fast host.
do {
    var polls = 0
    do {
        try VMAFJob().invoke(["/bin/sleep", "1"], ["LC_ALL=C"], temp, timeoutSeconds: 4,
                            finishDeadline: {
            polls += 1
            if polls == 1 { return nil }
            Thread.sleep(forTimeInterval: 0.002)
            return .now()
        })
        preconditionFailure("An immediate delivery deadline must stop the child")
    } catch VMAFJob.Failure.timeout {
        precondition(polls == 2)
    }
    print("PASS delivery stops on the first poll reporting an immediate deadline")
}

// Ignore similarly named encoders, wrong media types and raw diagnostic text.
let sample = """
Encoders:
 ------
 V....D libx264rgb     RGB only
 V....D libx264        /private/encoder
 A....D libx265        wrong media type
 A..... aac_at         alternate AAC
 Abogus aac            malformed flags
 A..... mp2            MPEG audio
 V..... /private/tool  diagnostic
"""
let formats = "  E  mp4  MP4\n  E  unlisted /private/path"
let limited = try DeliveryEncode.Capabilities(listing: sample, formats: formats) { name in
    precondition(name == "libx264")
    return "Encoder libx264 [encoder]:\n    Supported pixel formats: yuv420p yuvj420p /private/path\n"
}
precondition(limited.encoders == ["libx264", "mp2"] && limited.pixelFormats == ["libx264":["yuv420p"]])
let silent = try recipe(["audio":"none"])
let defaultRecipe = try recipe([:])
precondition(DeliveryEncode.languageCode("SpA") == "spa")
precondition(DeliveryEncode.languageCode(nil) == nil)
for invalid in ["", "und", "MUL", "mis", "zxx", "en", "eng,spa", "eng\n", "fr1", "KOR", "EN-GB"] {
    precondition(DeliveryEncode.languageCode(invalid) == nil)
}
let unsupportedPixels = try recipe(["audio":"none", "pixel":"yuv420p10le"])
let missingVideo = try recipe(["audio":"none", "codec":"hevc"])
precondition(limited.supports(silent) && !limited.supports(defaultRecipe) &&
             !limited.supports(unsupportedPixels) && !limited.supports(missingVideo))
let missingMuxer = try recipe(["audio":"none","container":"mov"])
let missingText = try recipe(["audio":"none","captions":"text"])
precondition(limited.muxers == ["mp4"] && !limited.supports(missingMuxer) && !limited.supports(missingText))
precondition((try? DeliveryEncode.Capabilities(listing: sample, formats: formats) { _ in "Encoder libx264rgb [RGB]:" }) == nil)
precondition((try? DeliveryEncode.Capabilities(listing: "", formats: formats) { _ in "" }) == nil)
precondition((try? DeliveryEncode.Capabilities(listing: sample, formats: "") { _ in "" }) == nil)
print("PASS exact delivery encoder and pixel-format matching, missing audio and malformed replies")

let report = try DeliveryEncode.capabilities()
let payload = try JSONSerialization.data(withJSONObject: report.payload)
precondition(!String(decoding: payload, as: UTF8.self).contains("/") && report.payload.count == 6)
precondition(report.payload["av1Review"] as? Bool == report.av1Review &&
             report.payload["av1ReviewFileB"] as? Bool == report.av1ReviewFileB && !limited.av1ReviewFileB)
precondition(report.supports(missingText) && report.supports(missingMuxer))
precondition(report.supports(defaultRecipe) && report.encoders.contains("pcm_s16le") &&
             report.pixelFormats["prores_ks"]?.contains("yuv422p10le") == true)
print("PASS local delivery probe", report.encoders, report.pixelFormats)

// Neither untrusted settings nor an unmarked source can supply executable text.
for bad: Any in [["codec":"h264", "argv":"-y"], ["size":"320x180;throw Error()"],
                 ["container":"ts", "language":"spa"], ["container":"hls", "audioLanguage":"eng"],
                 ["container":"../missing"], ["audio":"file:/tmp/no"], ["bitrate":"-1"],
                 ["codec":1], ["input":"input.mov"], ["__proto__":"x"]] {
    precondition((try? DeliveryEncode(settings:bad, player:player)) == nil)
}
precondition((try? DeliveryEncode(settings:common, player:Data())) == nil)
precondition((try? DeliveryEncode(settings:common, player:player + player)) == nil)
precondition(!DeliveryEncode.supported(Pick(url, label:"Sample (TS preview).mp4")!))
let raw = temp.appendingPathComponent("raw.ts")
try Data([1,2,3]).write(to: raw)
precondition(!DeliveryEncode.supported(Pick(raw)!))
// Every one-second segment, plus the fMP4 init where required, must be
// present without a review copy, scratch movie or other private files.
func checkVOD(_ delivered: [String:Any], parent: URL, hevc: Bool) throws {
    let folder = parent.appendingPathComponent(delivered["folder"] as! String)
    let segments = (0..<3).map { "output-0000\($0)." + (hevc ? "m4s" : "ts") }
    let expected = ["output.m3u8"] + segments + (hevc ? ["output-init.mp4"] : [])
    let actual = try FileManager.default.contentsOfDirectory(atPath:folder.path)
    precondition(Set(delivered.keys) == ["file","files","folder"] && delivered["file"] as? String == "output.m3u8")
    precondition(delivered["files"] as? Int == expected.count && Set(actual) == Set(expected))
    let text = try String(contentsOf:folder.appendingPathComponent("output.m3u8"), encoding:.utf8)
    let lines = text.split(separator:"\n").map(String.init)
    precondition(lines.first == "#EXTM3U" && lines.last == "#EXT-X-ENDLIST")
    precondition(lines.contains("#EXT-X-PLAYLIST-TYPE:VOD") && lines.contains("#EXT-X-INDEPENDENT-SEGMENTS"))
    precondition(lines.filter { $0.hasPrefix("#EXT-X-MAP:") } == (hevc ? ["#EXT-X-MAP:URI=\"output-init.mp4\""] : []))
    precondition(lines.filter { !$0.hasPrefix("#") } == segments)
}

// Never follow a playlist URI. The local VOD recipe writes consecutive files.
do {
    let head = ["#EXTM3U", "#EXT-X-TARGETDURATION:1", "#EXT-X-PLAYLIST-TYPE:VOD"]
    let segment = ["#EXTINF:1,", "output-00000.ts"]
    let end = ["#EXT-X-ENDLIST"]
    func read(_ lines: [String], fragmented: Bool = false) -> [String]? {
        try? DeliveryEncode.Staged.orderedFiles(lines.map { $0[...] }, fragmented:fragmented)
    }
    precondition(read(head + segment + end) == ["output-00000.ts"])
    precondition(read(head + segment) == nil)
    precondition(read(head + segment + segment + end) == nil)
    for invalid in [["#EXTINF:1,", "output-00001.ts"], ["#EXTINF:1,", "../output-00000.ts"],
                    ["#EXTINF:1,", "output-00000.m4s"], ["#EXTINF:nan,", "output-00000.ts"],
                    ["#EXT-X-DISCONTINUITY"] + segment] {
        precondition(read(head + invalid + end) == nil)
    }
    let mapped = head + [#"#EXT-X-MAP:URI="other.mp4""#, "#EXTINF:1,", "output-00000.m4s"]
    precondition(read(mapped + end, fragmented:true) == nil)
    print("PASS local VOD sequence, duration, map and end checks")
}

// Use only the temporary output. A later good PMT must not mask a damaged
// packet or a short-lived version change in the middle of the movie.
func checkTransport(_ plan: DeliveryEncode, _ file: Pick) throws {
    let route = DeliveryEncode.SavedTransport(plan)!
    let bytes = try Data(contentsOf: file.url)
    let packets = stride(from: 0, to: bytes.count, by: 188)
    let maps = packets.filter { Int(bytes[$0+1] & 31) * 256 + Int(bytes[$0+2]) == route.pmt }
    precondition(maps.count >= 3)
    let middle = maps[maps.count/2]
    let copy = temp.appendingPathComponent("table-test.ts")
    func refused(_ changed: Data) throws {
        try changed.write(to:copy, options:.atomic)
        let accept = try route.verify(Pick(copy)!, task:VMAFJob())
        precondition(!accept)
    }
    var damaged = bytes
    damaged[middle+3] ^= 1
    try refused(damaged)
    damaged = bytes
    damaged.removeSubrange(middle..<(middle+188))
    try refused(damaged)
    damaged = bytes
    for i in maps { damaged[i+10] ^= 2 }
    try refused(damaged) // identical repeats with invalid CRC
    try refused(bytes.dropLast())
    // This FFmpeg delivery uses program 1, PID 256 and AAC on PID 257.
    // Take one complete, CRC-valid PMT from version 1 of the same map.
    let other = try Data(contentsOf:temp.appendingPathComponent("version1.ts"))
    let alt = stride(from:0,to:other.count,by:188).first {
        Int(other[$0+1] & 31) * 256 + Int(other[$0+2]) == route.pmt
    }!
    precondition(other[alt+10] != bytes[middle+10])
    func changedVersion(_ places: [Int]) -> Data {
        var changed = bytes
        for i in places { changed.replaceSubrange(i+4..<i+188,with:other[alt+4..<alt+188]) }
        return changed
    }
    try refused(changedVersion([middle]))
    try changedVersion(maps).write(to:copy,options:.atomic)
    let stable = try route.verify(Pick(copy)!, task:VMAFJob())
    precondition(stable)
    for changes in [["service":"2"],["pmtPid":"4097"],["videoPid":"441"],["audioPid":"442"],
                    ["audio":"none"],["audio":"mp2"],["codec":"hevc"]] {
        let wrong = try recipe(changes.merging(["container":"ts"]) { _,v in v })
        let accept = try DeliveryEncode.SavedTransport(wrong)!.verify(file, task:VMAFJob())
        precondition(!accept)
    }
    let interlaced = try recipe(["container":"ts","scan":"tff","fps":"25"])
    precondition(DeliveryEncode.SavedTransport(interlaced) == nil)
    let stopped = VMAFJob()
    stopped.cancel()
    let cancelled = try route.verify(file, task:stopped)
    let untouched = try Data(contentsOf:file.url)
    precondition(!cancelled && untouched == bytes)
    print("PASS saved TS requires stable repeated tables, complete packets and the requested program, codecs and PIDs")
}

// Use the folder writer. AC-3 in MPEG-2 TS cannot use the deck review route.
for (name, index) in [("ac3-forward", "1"), ("ac3-reverse", "0")] {
    let input = Pick(temp.appendingPathComponent(name + ".mov"))!
    let parent = temp.appendingPathComponent(name, isDirectory:true)
    try FileManager.default.createDirectory(at:parent, withIntermediateDirectories:false)
    let settings = ["container":"ts", "codec":"mpeg2", "size":"1280x720", "fps":"30",
                    "bitrate":"8000", "gop":"15", "keyPlacement":"force",
                    "service":"101", "pmtPid":"4096", "videoPid":"256", "audioPid":"257",
                    "audio":"ac3", "audioIndex":index, "channels":"2", "audioHz":"48000", "audioRate":"192"]
    let plan = try recipe(settings)
    let stage = try plan.run(master:input, parent:parent, task:VMAFJob())
    let result = try stage.publish()
    precondition(result["file"] as? String == "output.ts" && result["files"] as? Int == 1)
    let folder = parent.appendingPathComponent(result["folder"] as! String)
    let saved = Pick(folder.appendingPathComponent("output.ts"))!
    let valid = try DeliveryEncode.SavedTransport(plan)!.verify(saved, task:VMAFJob())
    precondition(valid && input.current)

    let missing = try recipe(settings.merging(["audioIndex":"2"]) { _,new in new })
    do {
        _ = try missing.run(master:input, parent:parent, task:VMAFJob())
        fatalError("AC-3 export silently substituted a track for missing index 2")
    } catch let error as DeliveryEncode.Failure {
        // The writer can report a missing stream as an output error or name the absent index.
        switch error {
        case .output: break
        default: precondition(DeliveryEncode.Failure.message(error).contains("no audio track 2."))
        }
        let files = try FileManager.default.contentsOfDirectory(atPath:parent.path)
        precondition(files == [folder.lastPathComponent] && input.current && saved.current)
        print("PASS \(name) refused index 2 without changing the source or saved TS")
    }
}

for format in ["mp4", "ts", "hls", "mov"] {
    let plan = try recipe(format == "mov" ?
        ["container":"mov", "codec":"prores", "profile":"hq", "pixel":"yuv422p10le", "audio":"pcm"] :
        ["container":format])
    let stage = try plan.run(master:master, parent:temp, task:VMAFJob())
    let delivered = try stage.publish()
    let file = delivered["file"] as! String
    let folder = delivered["folder"] as! String
    precondition(file == (format == "hls" ? "output.m3u8" : "output." + format))
    precondition((delivered["files"] as! Int) >= (format == "hls" ? 3 : 1))
    precondition((try? stage.publish()) == nil)
    precondition(folder.hasPrefix("VideoBench Delivery ") && !folder.contains("/"))
    if format == "hls" { try checkVOD(delivered, parent:temp, hevc:false) }
    if format == "hls" {
        precondition(!plan.supportsSavedB)
        precondition((try? stage.savedB(master:master, previous:nil, task:VMAFJob())) == nil)
    } else {
        precondition(plan.supportsSavedB)
        let saved = try stage.savedB(master:master, previous:nil, task:VMAFJob())
        let fields = saved.payload
        var expected: Set<String> = ["name","size","modified","token","width","height","videoCodec","audioCodec","duration","bitrate"]
        if format == "ts" {
            expected.formUnion(["scoreOriginal","scoreProgram","scoreVideoPID"])
            precondition(fields["scoreOriginal"] as? Bool == true)
            precondition(fields["scoreProgram"] as? Int == 1 && fields["scoreVideoPID"] as? Int == 256)
        }
        precondition(Set(fields.keys) == expected)
        let report = try JSONSerialization.data(withJSONObject:fields)
        precondition(!String(decoding:report, as:UTF8.self).contains("/") && report.count < 1024)
        precondition(fields["width"] as? Int == 320 && fields["height"] as? Int == 180)
        precondition(fields["videoCodec"] as? String == (format == "mov" ? "prores" : "h264"))
        precondition(fields["audioCodec"] as? String == (format == "mov" ? "pcm_s16le" : "aac"))
        precondition(abs((fields["duration"] as! Double) - 3.0) < 0.1 && (fields["bitrate"] as! Int) > 0)
        let marker = "saved-b-" + saved.token
        precondition(saved.playback(marker, deck:nil) == nil)
        precondition(saved.select("wrong", decks:["a":master]) == nil)
        let actual = saved.select(saved.token, decks:["a":master])!
        precondition(actual.size == fields["size"] as? Int && actual.url.lastPathComponent == file)
        if format == "ts" { try checkTransport(plan,actual) }
        precondition(saved.select(saved.token, decks:["a":master]) == nil)
        precondition(saved.playback(marker, deck:master) == nil && saved.playback(marker + "x", deck:actual) == nil)
        precondition(saved.playback(marker, deck:actual) == actual.url)
        let jpeg = try saved.thumbnail(task:VMAFJob())
        precondition(Data(base64Encoded:jpeg)?.starts(with:[0xff,0xd8]) == true)
        let staleA = try stage.savedB(master:master,previous:nil,task:VMAFJob())
        let staleB = try stage.savedB(master:master,previous:actual,task:VMAFJob())
        precondition(staleA.select(staleA.token, decks:["a":actual]) == nil)
        precondition(staleB.select(staleB.token, decks:["a":master]) == nil)
        let stopped = VMAFJob()
        stopped.cancel()
        precondition((try? stage.savedB(master:master,previous:nil,task:stopped)) == nil && actual.current)
        print("PASS saved file B, measured metadata, one-use token, JPEG and stale deck refusals", format)
    }
    print("PASS",format,file,delivered["files"]!)
}
// A review failure must never turn damaged output into a success receipt.
do {
    let plan = try recipe(["container":"hls"])
    let stage = try plan.run(master:master, parent:temp, task:VMAFJob())
    let segment = stage.path.appendingPathComponent("output-00000.ts")
    let bytes = try Data(contentsOf:segment)
    try bytes.write(to:segment, options:.atomic)
    precondition((try? stage.publish()) == nil)
    try FileManager.default.removeItem(at:segment)
    precondition((try? stage.publish()) == nil)
    print("PASS changed and missing segments refused at publish")
}

// A temporary copy uses the same declarative settings as delivery to a
// folder. Only the single verified, selected file can become the B grant.
for options in [["container":"ts"], ["container":"hls"], ["scan":"tff", "fps":"25"],
                ["container":"webm", "codec":"vp9", "audio":"opus"],
                ["container":"mxf", "codec":"mpeg2", "audio":"pcm"],
                ["pixel":"yuv420p10le"], ["codec":"av1","pixel":"yuv420p10le"], ["audio":"ac3"]] {
    let folderOnly = try recipe(options)
    precondition(!folderOnly.supportsDeckB && !folderOnly.supportsPartial)
    do {
        _ = try folderOnly.prepareDeckB(master:master, task:VMAFJob())
        fatalError("Unexpected deck format")
    } catch DeliveryEncode.Failure.deckFormat {}
}
let deinterlaced = try recipe(["scan":"deinterlace", "codec":"hevc", "pixel":"yuv420p10le"])
precondition(deinterlaced.supportsDeckB)
print("PASS folder-only profiles and interlace rejected before a deck encode")

for options in [["container":"mp4"], ["container":"ts","scan":"tff","fps":"25"],
                ["container":"ts","audio":"ac3"], ["container":"ts","audio":"mp2"],
                ["container":"ts","codec":"hevc","audio":"ac3"], ["container":"ts","codec":"hevc","audio":"mp2"],
                ["container":"ts","codec":"hevc","pixel":"yuv422p10le"], ["container":"ts","codec":"mpeg2"],
                ["container":"ts","pixel":"yuv420p10le"], ["container":"hls","scan":"tff","fps":"25"],
                ["container":"hls","pixel":"yuv420p10le"], ["container":"hls","codec":"hevc","pixel":"yuv422p"]] {
    let unsupported = try recipe(options)
    precondition(unsupported.reviewKind == nil)
    do {
        _ = try unsupported.prepareReview(master:master, parent:temp, task:VMAFJob())
        fatalError("Unexpected delivery review format")
    } catch DeliveryEncode.Failure.deckFormat {}
}

func checkReview(kind: String, codec: String, pixel: String, audio: String,
                 master: Pick = master, variant: String = "") throws -> URL {
    let index = audio == "aac" && (codec == "hevc" || variant == "second-") ? "1" : "0"
    let plan = try recipe(["container":kind,"codec":codec,"pixel":pixel,"audio":audio,"audioIndex":index])
    precondition(plan.reviewKind == kind && !plan.supportsDeckB)
    let expected = variant == "optional-" ? "none" : audio
    let label = "\(kind)-\(codec)-\(pixel)-\(variant)\(expected)"
    let parent = temp.appendingPathComponent(label, isDirectory:true)
    try FileManager.default.createDirectory(at:parent, withIntermediateDirectories:false)
    var selected: Pick?
    let movie: URL
    do {
        let (stage, proposal, data) = try plan.prepareReview(master:master, parent:parent, task:VMAFJob())
        guard let grant = proposal, let payload = data else { fatalError("Missing review for \(label)") }
        let delivered = try stage.publish()
        if kind == "ts" {
            let folder = parent.appendingPathComponent(delivered["folder"] as! String)
            let files = try FileManager.default.contentsOfDirectory(atPath:folder.path)
            precondition(files == ["output.ts"] && delivered["file"] as? String == "output.ts" && delivered["files"] as? Int == 1)
            // Both codecs use the same demuxer. A recipe mismatch must still fail.
            let wrong = grant.file.url.deletingLastPathComponent().appendingPathComponent("wrong.mp4")
            do {
                try DeliveryEncode.remuxReview(parts:[folder.appendingPathComponent("output.ts")],
                    codec:codec == "hevc" ? .h264 : .hevc, fragmented:false, destination:wrong, task:VMAFJob())
                fatalError("Unexpected codec accepted for \(label)")
            } catch DeliveryEncode.Failure.deckFormat {}
            precondition(!FileManager.default.fileExists(atPath:wrong.path))
            if codec == "h264" && (variant.isEmpty || variant == "unknown-") {
                let incorrect: DeliveryEncode.AudioTrack? = variant == "unknown-" ? nil :
                    DeliveryEncode.AudioTrack(audio == "none" ? nil : "spa")
                do {
                    try DeliveryEncode.remuxReview(parts:[folder.appendingPathComponent("output.ts")],
                        codec:.h264, fragmented:false, selectedAudio:incorrect, destination:wrong, task:VMAFJob())
                    fatalError("A different audio selection was allowed to become B")
                } catch DeliveryEncode.Failure.deliveryAudio {}
                precondition(!FileManager.default.fileExists(atPath:wrong.path))
            }
        } else {
            try checkVOD(delivered, parent:parent, hevc:codec == "hevc")
        }
        let entries = try FileManager.default.contentsOfDirectory(atPath:parent.path)
        precondition(entries == [delivered["folder"] as! String] && (try? stage.publish()) == nil)
        movie = grant.file.url
        let name = payload["name"] as! String
        let prefix = "VideoBench-" + kind.uppercased() + "-Review-"
        precondition(name.hasPrefix(prefix) && name.hasSuffix(".mp4") && name == movie.lastPathComponent)
        precondition(UUID(uuidString:String(name.dropFirst(prefix.count).dropLast(4))) != nil)
        precondition(Set(payload.keys) == ["name","modified","size","mime","base64"])
        let bytes = Data(base64Encoded:payload["base64"] as! String)!
        let stored = try Data(contentsOf:movie)
        precondition(payload["mime"] as? String == "video/mp4" && bytes == stored && bytes.count == grant.file.size)
        // Retain the returned bytes for independent checks outside the output folder.
        try bytes.write(to:temp.appendingPathComponent(label + ".mp4"), options:.withoutOverwriting)
        let metadata: [String:Any] = ["op":"select","side":"b","source":"delivery","name":name,
                                      "modified":payload["modified"]!,"size":payload["size"]!]
        let request = try JSONSerialization.jsonObject(with:JSONSerialization.data(withJSONObject:metadata)) as! [String:Any]
        precondition(grant.selected(request, source:nil) == nil && grant.selected(request, source:grant.file) == nil)
        selected = grant.selected(request, source:master)
        precondition(selected?.identity == grant.file.identity && selected?.source.identity != master.identity)
    }
    precondition(master.current && selected?.current == true)
    let info = try MovieReader.inspect(url:movie)
    precondition(info.width == 320 && info.height == 180 && abs(info.durationUs - 3_000_000) < 42_000)
    let reader = try MovieReader(url:movie, startUs:0, endUs:4_000_000, width:64, height:36)
    var times = [Int]()
    while let frame = try reader.next() { times.append(frame.timeUs) }
    reader.cancel()
    // AAC priming can put the first picture about 21 ms into the movie.
    precondition(times.count == 72 && times[0] <= (expected == "aac" ? 22_000 : 0))
    for (index, pts) in times.enumerated() {
        let expected = Int((Double(index) * 1_000_000 / 24).rounded())
        precondition(abs(pts - times[0] - expected) <= 1)
    }
    selected = nil
    return movie
}

for (kind,codec,pixel) in [("ts","h264","yuv420p"), ("hls","h264","yuv420p"), ("hls","hevc","yuv420p"),
                           ("ts","hevc","yuv420p"), ("ts","hevc","yuv420p10le")] {
    if codec == "hevc" && report.pixelFormats["libx265"]?.contains(pixel) != true { continue }
    for audio in ["aac","none"] {
        let movie = try checkReview(kind:kind, codec:codec, pixel:pixel, audio:audio)
        precondition(!FileManager.default.fileExists(atPath:movie.path))
        print("PASS delivery folder, B grant, 72 frames and private cleanup",kind,codec,pixel,audio)
    }
}

let reversed = Pick(temp.appendingPathComponent("reversed.mp4"))!
let untagged = Pick(temp.appendingPathComponent("untagged.mp4"))!
let videoOnly = Pick(temp.appendingPathComponent("video-only.mp4"))!

// A generated AAC file can report a named layout on one FFprobe build
// and only a channel count on another. Exercise both reports directly.
for index in [0, 1] {
    for layout: String? in [nil, "", "unknown", "3 channels", " N/A "] {
        do {
            try DeliveryEncode.checkStereoLayout(index: index, stereoOutput: true, channels: 3, layout: layout)
            fatalError("Mixed three channels without a speaker layout")
        } catch DeliveryEncode.Failure.unknownSpeakerLayout(let track) {
            precondition(track == index)
        }
    }
    for layout in ["3.0", "2.1"] {
        try DeliveryEncode.checkStereoLayout(index: index, stereoOutput: true, channels: 3, layout: layout)
    }
}
try DeliveryEncode.checkStereoLayout(index: nil, stereoOutput: true, channels: 3, layout: nil)
try DeliveryEncode.checkStereoLayout(index: 0, stereoOutput: false, channels: 3, layout: nil)
print("PASS three-channel layout required only for a selected stereo mix")

// Only the selected track determines whether a stereo mix is safe.
for (name, index) in [("first", 0), ("second", 1), ("known", 0)] {
    let input = Pick(temp.appendingPathComponent("layout-" + name + ".mov"))!
    let parent = temp.appendingPathComponent("stereo-" + name, isDirectory:true)
    try FileManager.default.createDirectory(at:parent, withIntermediateDirectories:false)
    if name != "known" {
        // MOV has no language check, but still needs a speaker layout.
        for format in ["mp4", "mov"] {
            let mix = try recipe(["container":format, "channels":"2", "audioIndex":String(index)])
            do {
                _ = try mix.run(master:input, parent:parent, task:VMAFJob())
                fatalError("Mixed six channels without a speaker layout")
            } catch DeliveryEncode.Failure.unknownSpeakerLayout(let track) {
                precondition(track == index)
            }
            let remaining = try FileManager.default.contentsOfDirectory(atPath:parent.path)
            precondition(remaining.isEmpty && input.current)
            print("PASS", format, "refused unassigned six-channel track", index, "without leaving output")
        }
    }
    let selected = name == "known" ? index : 1 - index
    let plan = try recipe(["channels":"2", "audioIndex":String(selected)])
    let stage = try plan.run(master:input, parent:parent, task:VMAFJob())
    let receipt = try stage.publish()
    precondition(input.current && receipt["file"] as? String == "output.mp4")
}

// Direct MP4 has a different staging path from a transport review. Keep
// the saved files and the exact B payload for independent FFprobe checks.
let sourceBytes = try [master, reversed].map { try Data(contentsOf:$0.url) }
for codec in ["h264", "hevc", "av1"] {
    if codec == "hevc" && report.pixelFormats["libx265"]?.contains("yuv420p") != true { continue }
    if codec == "av1" && !report.encoders.contains("libsvtav1") { continue }
    let prefix = "direct-" + codec + "-"
    var direct = ["container":"mp4", "codec":codec, "pixel":"yuv420p", "audio":"aac"]
    if codec == "av1" { direct["avSpeed"] = "8" }
    var cases = [("forward", master, "1"), ("reversed", reversed, "0"), ("ac3", master, "0"),
                 ("unknown", untagged, "0"), ("optional", videoOnly, "0"), ("off", master, "0")]
    if codec == "hevc" && report.pixelFormats["libx265"]?.contains("yuv420p10le") == true {
        cases.append(("main10", master, "1"))
    }
    for (name, input, index) in cases {
        var settings = direct
        settings["audioIndex"] = index
        if name == "off" { settings["audio"] = "none" }
        if name == "ac3" { settings["audio"] = "ac3" }
        if name == "main10" { settings["pixel"] = "yuv420p10le" }
        let plan = try recipe(settings)
        let parent = temp.appendingPathComponent(prefix + name, isDirectory:true)
        try FileManager.default.createDirectory(at:parent, withIntermediateDirectories:false)
        // The app can offer Stop and Save even when the export runs to completion.
        let control = codec == "h264" && name == "forward" ? DeliveryEncode.StopAndSave(requestID:3) : nil
        let stage = try plan.run(master:input, parent:parent, task:VMAFJob(), stop:control)
        let receipt = try stage.publish()
        precondition(receipt["file"] as? String == "output.mp4" && receipt["files"] as? Int == 1)
        let saved = try stage.savedB(master:input, previous:nil, task:VMAFJob())
        precondition(saved.payload["videoCodec"] as? String == codec)
        precondition(saved.payload["audioCodec"] as? String == (name == "optional" || name == "off" ? "" : settings["audio"]))
        precondition(saved.select(saved.token, decks:["a":input])?.current == true && input.current)
        if name == "forward" {
            let (grant, payload) = try plan.prepareDeckB(master:input, task:VMAFJob())
            // Check the AV1 download even if playback needs an H.264 copy.
            let download = payload["original"] as? [String:Any] ?? payload
            let bytes = Data(base64Encoded:download["base64"] as! String)!
            let stored = try Data(contentsOf:grant.file.source.url)
            precondition(bytes == stored)
            try bytes.write(to:temp.appendingPathComponent(prefix + "b.mp4"), options:.withoutOverwriting)
        }
    }
    let missing = try recipe(direct.merging(["audioIndex":"2"]) { _,new in new })
    let before = try entries()
    do {
        _ = try missing.run(master:master, parent:temp, task:VMAFJob())
        fatalError("Missing MP4 audio fell back to another track")
    } catch DeliveryEncode.Failure.missingAudioTrack(2) {}
    let after = try entries()
    precondition(before == after && master.current)

    // An untagged track must neither disappear nor acquire a language.
    let marker = #"args.push("-f",allowed.muxer,"#
    let script = String(decoding:player, as:UTF8.self)
    for fault in [#"args.push("-map","-0:a");"#, #"args.push("-metadata:s:a:0","language=spa");"#] {
        let broken = script.replacingOccurrences(of:marker, with:fault + marker)
        let faulty = try DeliveryEncode(settings:common.merging(direct) { _,v in v }, player:Data(broken.utf8))
        do {
            _ = try faulty.run(master:untagged, parent:temp, task:VMAFJob())
            fatalError("MP4 with incorrect audio returned a publishable stage")
        } catch DeliveryEncode.Failure.deliveryAudio {}
    }
    let remaining = try entries()
    precondition(remaining == before && untagged.current)
    print("PASS direct", codec, "MP4 saved B, private B, missing selection, dropped audio and wrong label refusals")
}

func folderRequest(_ pick: Pick, settings: [String:String]) -> [String:Any] {
    let file: [String:Any] = ["name":pick.url.lastPathComponent, "size":pick.size,
                              "modified":floor(pick.modified.timeIntervalSince1970 * 1000)]
    return ["op":"encodeDeliveryFromB", "source":file, "settings":settings]
}

// A fresh import, even from both exact file paths, cannot recreate the
// stage's grant for a direct AV1 Review.
func checkReviewSource(_ playback: Pick, direct: Bool) throws {
    guard let original = playback.original else { return }
    typealias Source = DeliveryEncode.FolderB
    let generation = UUID()
    let decks = ["a": master, "b": playback]
    var request = folderRequest(playback, settings: common)
    precondition(Source(request, decks: decks, generation: generation) == nil)
    request["original"] = folderRequest(original, settings: common)["source"]
    let data = try JSONSerialization.data(withJSONObject: request)
    request = try JSONSerialization.jsonObject(with: data) as! [String:Any]
    let selected = Source(request, decks: decks, generation: generation)
    guard direct else { precondition(selected == nil); return }
    guard let source = selected else { fatalError("Direct AV1 original refused") }
    precondition(source.master.identity == original.identity && source.master.identity != playback.identity)
    precondition(source.current(decks, generation: generation))
    precondition(!source.current(decks, generation: UUID()))
    for other in [original, master, Pick(playback.url)!, Pick(playback.url, original: original)!,
                  Pick(playback.url, original: Pick(original.url)!)!] {
        let changed = ["b": other]
        precondition(!source.current(changed, generation: generation))
        precondition(Source(request, decks: changed, generation: generation) == nil)
    }
    for key in ["source", "original"] {
        let stamp = request[key] as! [String:Any]
        var changed = request
        changed[key] = nil
        precondition(Source(changed, decks: decks, generation: generation) == nil)
        let changes: [(String, Any)] = [("name", "other.mp4"), ("size", 0), ("modified", true),
                                        ("modified", (stamp["modified"] as! Int) + 1), ("path", "x")]
        for (field, value) in changes {
            var bad = stamp
            bad[field] = value
            changed[key] = bad
            precondition(Source(changed, decks: decks, generation: generation) == nil)
        }
    }
    print("PASS direct AV1 Review chooses the original, rejects stale grants, altered stamps and unbound copies")
}

// Reopen a real saved AV1 independently of the direct Review. The
// panel grants access only to the original used to create this view.
func checkPickedOriginal(_ url: URL) throws {
    typealias Source = DeliveryEncode.FolderB
    let original = Pick(url)!
    let view = try DeliveryEncode.preparePicker(original, task:VMAFJob())
    let decks = ["a":master, "b":view]
    let generation = UUID()
    var request = folderRequest(view, settings:common)
    if view.original == nil {
        precondition(view.pickedAV1 == nil && view.identity == original.identity)
        precondition(Source(request, decks:decks, generation:generation)?.master.identity == original.identity)
        print("PASS AV1 re-import uses the selected native movie")
        return
    }
    guard let receipt = view.selectionReply as? [String:Any], let token = receipt["pickedAV1"] as? String
    else { fatalError("Missing AV1 import grant") }
    precondition(!view.currentDirectReview && view.identity != original.identity)
    for change: [String:Any] in [[:], ["pickedAV1":true], ["pickedAV1":UUID().uuidString],
                                ["pickedAV1":token, "original":request["source"]!]] {
        let bad = request.merging(change) { _,v in v }
        precondition(Source(bad, decks:decks, generation:generation) == nil)
    }
    request["pickedAV1"] = token
    guard let source = Source(request, decks:decks, generation:generation) else { fatalError("Picker refused") }
    precondition(source.master.identity == original.identity && source.current(decks, generation:generation))
    precondition(!source.current(decks, generation:UUID()))
    let another = try DeliveryEncode.preparePicker(original, task:VMAFJob())
    for other in [master, original, another, Pick(view.url)!, Pick(view.url, original:original)!] {
        let changed = ["b":other]
        precondition(!source.current(changed, generation:generation))
        var fresh = folderRequest(other, settings:common)
        fresh["pickedAV1"] = token
        precondition(Source(fresh, decks:changed, generation:generation) == nil)
    }
    let replacement = try Data(contentsOf:url)
    try replacement.write(to:url, options:.atomic)
    precondition(view.pickedAV1 == nil && !source.current(decks, generation:generation))
    precondition(Source(request, decks:decks, generation:generation) == nil)
    print("PASS fresh AV1 import uses its own original and refuses stale or unpaired views")
}

func checkRecalledExport(_ back: Pick, saved: DeliveryEncode.SavedB, input: Pick,
                         name: String, rate: String, channels: String) throws {
    // The checked AV1 file has one selected track, now at index 0 on B
    // regardless of its position on A.
    let decks = ["a":input, "b":back]
    let generation = UUID()
    let settings = common.merging(["codec":"h264", "container":"mp4", "audio":"aac",
                                   "audioIndex":"0", "audioHz":rate, "channels":channels]) { _,v in v }
    let request = folderRequest(back, settings:settings)
    let source = DeliveryEncode.FolderB(request, decks:decks, generation:generation, saved:saved)!
    precondition(source.master.identity == back.identity && source.master.identity != input.identity)
    let recalledBytes = try Data(contentsOf:back.url)
    let folder = temp.appendingPathComponent(name)
    try FileManager.default.createDirectory(at:folder, withIntermediateDirectories:false)
    let missing = try DeliveryEncode(settings:settings.merging(["audioIndex":"1"]) { _,v in v }, player:player)
    do {
        _ = try source.run(missing, parent:folder, task:VMAFJob())
        fatalError("Single-track AV1 on B accepted audio index 1")
    } catch DeliveryEncode.Failure.missingAudioTrack(1) {}
    let leftovers = try FileManager.default.contentsOfDirectory(atPath:folder.path)
    precondition(leftovers.isEmpty)

    let plan = try DeliveryEncode(settings:settings, player:player)
    let stage = try source.run(plan, parent:folder, task:VMAFJob())
    let result = try source.publish(stage, decks:decks, generation:generation)
    precondition(result["file"] as? String == "output.mp4" && result["files"] as? Int == 1)
    let afterExport = try Data(contentsOf:back.url)
    precondition(afterExport == recalledBytes && source.current(decks, generation:generation))
    precondition(saved.playback("saved-b-" + saved.token, deck:back) == back.url)
}

// Folder output from B must never silently substitute A or a playback copy.
do {
    typealias Source = DeliveryEncode.FolderB
    let generation = UUID()
    let decks = ["a":master, "b":reversed]
    let settings = common.merging(["container":"ts", "audioIndex":"0"]) { _,new in new }
    let request = folderRequest(reversed, settings:settings)
    let source = Source(request, decks:decks, generation:generation)!
    precondition(source.master.identity == reversed.identity && source.master.identity != master.identity)
    precondition(Source(request, decks:["b":reversed], generation:generation) != nil)
    for bad in [["a":reversed], ["b":master],
                ["b":Pick(reversed.url, original:master)!],
                ["b":Pick(reversed.url, recording:TransportRecording(master, program:1, pid:256))!],
                ["b":Pick(reversed.url, label:"Clip (TS preview).mp4")!]] {
        precondition(Source(request, decks:bad, generation:generation) == nil)
    }
    for (key, value) in [("op","encodeDelivery"), ("path","unused"), ("to","b")] {
        var invalid = request
        invalid[key] = value
        precondition(Source(invalid, decks:decks, generation:generation) == nil)
    }
    precondition(!source.current(["b":master], generation:generation))
    precondition(!source.current(decks, generation:UUID()))
    let plan = try DeliveryEncode(settings:settings, player:player)
    let folder = temp.appendingPathComponent("from-b")
    try FileManager.default.createDirectory(at:folder, withIntermediateDirectories:false)
    do {
        let stage = try plan.run(master:source.master, parent:folder, task:VMAFJob())
        precondition((try? source.publish(stage, decks:decks, generation:UUID())) == nil)
    }
    let leftovers = try FileManager.default.contentsOfDirectory(atPath:folder.path)
    precondition(leftovers.isEmpty)
    let stage = try plan.run(master:source.master, parent:folder, task:VMAFJob())
    let result = try source.publish(stage, decks:decks, generation:generation)
    precondition(result["file"] as? String == "output.ts" && result["files"] as? Int == 1)
    precondition(master.current && reversed.current && source.current(decks, generation:generation))
    print("PASS B-only folder delivery, no A fallback, stale selection and playback copy refusals")
}

_ = try checkReview(kind:"ts", codec:"h264", pixel:"yuv420p", audio:"aac", variant:"second-")
_ = try checkReview(kind:"hls", codec:"h264", pixel:"yuv420p", audio:"aac", master:reversed, variant:"reversed-")
_ = try checkReview(kind:"ts", codec:"h264", pixel:"yuv420p", audio:"aac", master:untagged, variant:"unknown-")
_ = try checkReview(kind:"ts", codec:"h264", pixel:"yuv420p", audio:"aac", master:videoOnly, variant:"optional-")
for (kind, index) in [("ts", 1), ("hls", 3)] {
    let absent = try recipe(["container":kind, "audioIndex":String(index)])
    do {
        _ = try absent.run(master:untagged, parent:temp, task:VMAFJob())
        fatalError("Missing requested track fell back to the first audio stream")
    } catch let error as DeliveryEncode.Failure {
        guard case .missingAudioTrack(index) = error else { throw error }
        precondition(DeliveryEncode.Failure.message(error).contains("audio track \(index)."))
    }
}
precondition(master.current && reversed.current && untagged.current && videoOnly.current)
print("PASS absent requested audio refused, optional silence kept, untagged and silent packages distinguished")

// Simulate two faulty mux recipes in memory using generated files. Both the
// folder and review paths must reject a bad package before returning a receipt.
do {
    let script = String(decoding: player, as: UTF8.self)
    let marker = #"args.push("-f",allowed.muxer,"#
    precondition(script.components(separatedBy:marker).count == 2)
    for (kind, fault) in [("ts", #"args.push("-metadata:s:a:0","language=spa");"#),
                          ("hls", #"args.push("-map","-0:a");"#)] {
        let broken = script.replacingOccurrences(of:marker, with:fault + marker)
        let settings = common.merging(["container":kind]) { _, new in new }
        let plan = try DeliveryEncode(settings:settings, player:Data(broken.utf8))
        let initial = try entries()
        for toB in [false, true] {
            do {
                if toB { _ = try plan.prepareReview(master:untagged, parent:temp, task:VMAFJob()) }
                else { _ = try plan.run(master:untagged, parent:temp, task:VMAFJob()) }
                fatalError("Bad \(kind) package returned a publishable stage")
            } catch DeliveryEncode.Failure.deliveryAudio {}
            let final = try entries()
            precondition(final == initial && untagged.current)
        }
    }
    print("PASS wrong language and dropped untagged track blocked both folder and review publication")
}

func checkDeck(_ options: [String:String], ext: String, copy: Bool = false, av1Review: Bool = false) throws -> URL {
    let plan = try recipe(options.merging(["trimStart":"0.500","trimLength":"1.000"]) { _,v in v })
    precondition(plan.supportsDeckB)
    let av1 = options["codec"] == "av1"
    var selected: Pick?
    let fileURL: URL
    do {
        let (grant, payload) = try plan.prepareDeckB(master:master, task:VMAFJob(), av1Review:av1Review)
        fileURL = grant.file.url
        let name = payload["name"] as! String
        let bytes = Data(base64Encoded:payload["base64"] as! String)!
        let stored = try Data(contentsOf:fileURL)
        let fields: Set<String> = ["name","modified","size","mime","base64"]
        precondition(Set(payload.keys) == (grant.file.original == nil ? fields : fields.union(["original"])))
        precondition(name.hasPrefix("VideoBench-B-") && name.hasSuffix("." + ext))
        precondition(name == fileURL.lastPathComponent && fileURL != url && bytes == stored)
        precondition(payload["mime"] as? String == (ext == "mp4" ? "video/mp4" : "video/quicktime"))
        // WebKit sends numbers as NSNumber, including integral millisecond timestamps.
        let metadata: [String:Any] = ["op":"select", "side":"b", "source":"delivery", "name":name,
                                      "modified":payload["modified"]!, "size":bytes.count]
        let request = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject:metadata)) as! [String:Any]
        var picker = request
        picker["source"] = nil
        precondition(grant.selected(picker, source:master) == nil)
        for change: [String:Any] in [["source":"picker"], ["slot":0], ["size":bytes.count + 1], ["modified":0],
                                    ["name":"other.mp4"], ["side":"a"]] {
            let forged = request.merging(change) { _,v in v }
            precondition(grant.selected(forged, source:master) == nil)
        }
        precondition(grant.selected(request, source:nil) == nil)
        precondition(grant.selected(request, source:grant.file) == nil)
        selected = grant.selected(request, source:master)
        precondition(selected?.identity == grant.file.identity)
        precondition(selected?.source.identity != master.identity && selected?.recording == nil)
        if av1 {
            let delivery = grant.file.source
            if let original = grant.file.original {
                try checkReviewSource(grant.file, direct: av1Review)
                precondition(name == original.url.deletingPathExtension().lastPathComponent + " (AV1 playback).mp4")
                precondition(original.identity == selected?.source.identity && original.identity != grant.file.identity)
                precondition(original.size + bytes.count <= QuickEncodes.limit)
                var wrong = request
                wrong["name"] = original.label
                precondition(grant.selected(wrong, source:master) == nil)
            }
            let save = payload["original"] as? [String:Any] ?? payload
            let download = Data(base64Encoded:save["base64"] as! String)!
            let originalBytes = try Data(contentsOf:delivery.url)
            precondition(Set(save.keys) == fields && save["mime"] as? String == "video/mp4")
            precondition(save["name"] as? String == delivery.label && download == originalBytes)
            try download.write(to:temp.appendingPathComponent(av1Review ? "review-av1.mp4" : "saved-av1.mp4"), options:.withoutOverwriting)
            print("PASS AV1 MP4 delivery, exact download bytes, B uses", grant.file.original == nil ? "native AV1" : "H.264 playback")
        } else {
            precondition(grant.file.original == nil)
            if copy {
                try bytes.write(to: temp.appendingPathComponent("trimmed." + ext), options:.withoutOverwriting)
            }
        }
    }
    // A retained Pick, including one held by an analysis or save operation,
    // owns the file after the pending delivery has gone out of scope.
    precondition(selected?.current == true && master.current)
    let reader = try MovieReader(url:fileURL, startUs:0, endUs:3_000_000, width:64, height:36)
    var times = [Int]()
    while let frame = try reader.next() { times.append(frame.timeUs) }
    reader.cancel()
    precondition(times == (0..<24).map { Int((Double($0) * 1_000_000 / 24).rounded()) })
    let sourceURL = selected!.source.url
    selected = nil
    precondition(!FileManager.default.fileExists(atPath:sourceURL.path))
    return fileURL
}

let h264 = try checkDeck(["audio":"aac"],ext:"mp4",copy:true)
let mov = try checkDeck(["container":"mov","codec":"prores","profile":"hq",
                         "pixel":"yuv422p10le","audio":"pcm"],ext:"mov",copy:true)
precondition(!FileManager.default.fileExists(atPath:h264.path) && !FileManager.default.fileExists(atPath:mov.path))
if report.encoders.contains("libsvtav1") {
    // Ordinary folder save, independent of AV1 review support on this Mac.
    do {
        let source = Pick(temp.appendingPathComponent("selected-aac.mp4"))!
        func plan(_ start: String, _ length: String) throws -> DeliveryEncode {
            try recipe(["container":"mp4", "codec":"av1", "avSpeed":"8", "fps":"source",
                        "audio":"aac", "audioIndex":"1", "audioHz":"48000", "channels":"2",
                        "trimStart":start, "trimLength":length])
        }
        for (suffix, start, length) in [("", "0", "0"), ("-start", "0.4", "0"),
                                        ("-past", "0.4", "3"), ("-inside", "0.4", "2.2")] {
            let folder = temp.appendingPathComponent("selected-aac-av1" + suffix, isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            let receipt = try plan(start, length).run(master: source, parent: folder, task: VMAFJob()).publish()
            precondition(source.current && receipt["file"] as? String == "output.mp4")
        }
        let empty = temp.appendingPathComponent("av1-exhausted", isDirectory: true)
        try FileManager.default.createDirectory(at: empty, withIntermediateDirectories: false)
        for length in ["0", "0.5"] {
            do {
                _ = try plan("3", length).run(master: source, parent: empty, task: VMAFJob())
                fatalError("Accepted AV1 delivery starting at the end of Spanish audio")
            } catch DeliveryEncode.Failure.exhaustedAudioTrack(1) {}
            let contents = try FileManager.default.contentsOfDirectory(atPath: empty.path)
            precondition(contents.isEmpty && source.current)
        }
        print("PASS AV1 folder refused exhausted Spanish AAC with and without a length")
    }
    let av1 = try checkDeck(["codec":"av1","audio":"aac","avSpeed":"8"], ext:"mp4")
    precondition(!FileManager.default.fileExists(atPath:av1.path))
    let review = ["codec":"av1","audio":"aac","color":"bt709","range":"limited","avSpeed":"8"]
    for change in [["fps":"source"], ["range":"source"], ["color":"source"], ["codec":"h264"],
                   ["pixel":"yuv420p10le"], ["audio":"ac3"], ["captions":"text"], ["channels":"6"]] {
        let invalid = try recipe(review.merging(change) { _, value in value })
        precondition(!invalid.supportsAV1Review && !invalid.supportsSavedAV1Review)
    }
    if report.av1ReviewFileB {
        let verifier = AV1ReviewFile(server:server)!
        let candidate = try recipe(review)
        let large = try recipe(review.merging(["size":"3840x2160"]) { _,v in v })
        precondition(candidate.supportsSavedAV1Review && !candidate.supportsPartial)
        precondition(!large.supportsSavedAV1Review && large.supportsSavedB)
        let initial = try entries()
        let cancelled = VMAFJob()
        cancelled.cancel()
        do {
            _ = try candidate.run(master:master, parent:temp, task:cancelled, savedReview:verifier)
            fatalError("Cancelled saved review returned a stage")
        } catch VMAFJob.Failure.cancelled {}
        do {
            _ = try candidate.run(master:master, parent:temp, task:VMAFJob(),
                                  stop:DeliveryEncode.StopAndSave(requestID:2), savedReview:verifier)
            fatalError("Saved review accepted Stop and Save")
        } catch DeliveryEncode.Failure.settings {}
        do {
            _ = try candidate.run(master:videoOnly, parent:temp, task:VMAFJob(), savedReview:verifier)
            fatalError("Saved review dropped requested audio")
        } catch DeliveryEncode.Failure.av1Review {}
        // Make only the test writer emit 44.1 kHz despite the selected 48 kHz.
        // A successful FFmpeg exit must not make the wrong file publishable.
        let script = String(decoding:player, as:UTF8.self)
        let marker = "String(s.audioHz)"
        precondition(script.components(separatedBy:marker).count == 2)
        let broken = script.replacingOccurrences(of:marker, with:"String(44100)")
        var requested = common.merging(review) { _,v in v }
        requested["audioHz"] = "48000"
        let wrongRate = try DeliveryEncode(settings:requested, player:Data(broken.utf8))
        do {
            _ = try wrongRate.run(master:master, parent:temp, task:VMAFJob(), savedReview:verifier)
            fatalError("Saved review returned a stage with the wrong audio rate")
        } catch DeliveryEncode.Failure.savedReviewCheck {}
        let final = try entries()
        precondition(initial == final && videoOnly.current && master.current)
        print("PASS saved AV1 review refused missing or wrong-rate AAC before publication")

        var versions: [(Pick, DeliveryEncode.SavedB)] = []
        for sound in [true, false] {
            let options = sound ? ["audioIndex":"1", "audioHz":"44100", "channels":"1"] :
                                  ["audio":"none", "size":"source"]
            let plan = try recipe(review.merging(options) { _,v in v })
            let parent = temp.appendingPathComponent(sound ? "av1-aac" : "av1-silent")
            try FileManager.default.createDirectory(at:parent, withIntermediateDirectories:false)
            let stage = try plan.run(master:master, parent:parent, task:VMAFJob(), savedReview:verifier)
            let output = stage.path.appendingPathComponent("output.mp4")
            let bytes = try Data(contentsOf:output)
            if sound {
                // As in the browser test, change only av1C in a separate copy.
                // All samples, including the key picture sequence, stay identical.
                let at = bytes.range(of:Data("av1C".utf8))!.lowerBound
                let end = at - 4 + bytes[(at-4)..<at].reduce(0) { $0 * 256 + Int($1) }
                precondition(end > at + 14 && end <= bytes.range(of:Data("mdat".utf8))!.lowerBound)
                var changed = bytes
                changed[end - 5] ^= 4
                let scratch = try DeliveryEncode.Staged(parent:parent, file:"output.mp4")
                let copy = scratch.path.appendingPathComponent("output.mp4")
                func check(_ url: URL, task: VMAFJob = VMAFJob()) throws {
                    try verifier.validate(url:url, width:320, height:180, fps:"24",
                                          audioChannels:1, audioHz:44100, task:task)
                }
                try bytes.write(to:copy, options:.withoutOverwriting)
                do {
                    try check(copy, task:cancelled)
                    fatalError("Saved review ignored cancellation during verification")
                } catch VMAFJob.Failure.cancelled {}
                do {
                    try scratch.verify { url in
                        try check(url)
                        try changed.write(to:url, options:.atomic)
                    }
                    fatalError("Replacement during verification went unnoticed")
                } catch DeliveryEncode.Failure.output {}
                do {
                    try scratch.verify { try check($0) }
                    fatalError("Saved review accepted a changed AV1 header")
                } catch DeliveryEncode.Failure.av1Review {}
                precondition((try? scratch.publish()) == nil)
            }
            let receipt = try stage.publish()
            precondition(receipt["file"] as? String == "output.mp4" && receipt["files"] as? Int == 1)
            let ordinary = try stage.savedB(master:master, previous:reversed, task:VMAFJob())
            precondition(ordinary.payload["scoreOriginal"] == nil)
            let saved = try stage.savedB(master:master, previous:reversed, task:VMAFJob(), av1Review:true)
            precondition(saved.payload["scoreOriginal"] as? Bool == true)
            precondition(saved.payload["videoCodec"] as? String == "av1" &&
                         saved.payload["audioCodec"] as? String == (sound ? "aac" : "") &&
                         saved.payload["base64"] == nil)
            let decks = ["a":master, "b":reversed]
            let selected = saved.select(saved.token, decks:decks)!
            let delivered = try Data(contentsOf:selected.url)
            precondition(selected.original == nil && delivered == bytes && master.current && reversed.current)
            precondition(saved.select(saved.token, decks:decks) == nil)
            versions.append((selected, saved))
        }
        print("PASS saved AV1 review, selected audio, silent output, cancellation and header-only change")

        // Both private delivery folders contain an output.mp4. A filename
        // cannot authorize a recall, even when the active reference is right.
        let (firstFile, first) = versions[0], (secondFile, second) = versions[1]
        let onSecond = ["a":master, "b":secondFile]
        precondition(firstFile.label == secondFile.label && firstFile.identity != secondFile.identity)
        precondition(first.recall(from:second, decks:["a":reversed, "b":secondFile]) == nil)
        precondition(first.recall(from:second, decks:["a":master, "b":firstFile]) == nil)
        precondition(second.recall(from:second, decks:onSecond) == nil)
        // A metadata-only change must not retire a readable movie when
        // this volume provides content generations.
        if try firstFile.url.resourceValues(forKeys:[.generationIdentifierKey]).generationIdentifier != nil {
            precondition(chmod(firstFile.url.path, 0o600) == 0)
        }
        let (back, renewed) = first.recall(from:second, decks:onSecond)!
        precondition(back.identity == firstFile.identity && renewed.token != first.token)
        precondition(renewed.payload["audioCodec"] as? String == "aac")
        precondition(first.recall(from:second, decks:onSecond) == nil)
        precondition(first.playback("saved-b-" + first.token, deck:back) == nil)
        precondition(renewed.playback("saved-b-" + renewed.token, deck:back) == back.url)

        try checkRecalledExport(back, saved:renewed, input:master, name:"av1-recalled",
                                rate:"44100", channels:"1")
        print("PASS recalled AV1 refused track 1 and stayed unchanged after H.264 folder export")
        let (forward, silent) = second.recall(from:renewed, decks:["a":master, "b":back])!
        precondition(forward.identity == secondFile.identity && silent.payload["audioCodec"] as? String == "")
        precondition(silent.token != second.token && silent.select(silent.token, decks:onSecond) == nil)
        // Replace the inactive test file with the same bytes at the same path.
        let duplicate = try Data(contentsOf:firstFile.url)
        try duplicate.write(to:firstFile.url, options:.atomic)
        precondition(renewed.recall(from:silent, decks:onSecond) == nil)
        precondition(silent.playback("saved-b-" + silent.token, deck:forward) == forward.url)
        // Preserve length, inode and modification time across an in-place edit.
        var original = stat()
        precondition(lstat(forward.url.path, &original) == 0)
        let silentBytes = try Data(contentsOf:forward.url)
        let edit = try FileHandle(forWritingTo:forward.url)
        try edit.write(contentsOf:Data([silentBytes[0] ^ 0xff]))
        try edit.close()
        precondition(utimensat(AT_FDCWD,forward.url.path,[original.st_atimespec,original.st_mtimespec],0) == 0)
        precondition(forward.current && silent.playback("saved-b-" + silent.token, deck:forward) == nil)
        // The shell suite decodes this generated fixture again independently.
        try silentBytes.write(to:forward.url, options:.atomic)
        precondition(master.current && reversed.current)
        print("PASS saved B recall in both directions, fresh grants, old markers and changed files")

        // Reuse the two PCM masters from the AC-3 test. Save English over
        // Spanish on B, then recall Spanish before exporting from B's track 0.
        for (order, spanishIndex) in [("forward", 1), ("reverse", 0)] {
            let input = Pick(temp.appendingPathComponent("ac3-" + order + ".mov"))!
            let prefix = "av1-stereo-" + order
            func save(_ language: String, index: Int, previous: Pick?) throws -> (Pick, DeliveryEncode.SavedB) {
                let audio = ["audioIndex":String(index), "audioHz":"48000", "channels":"2", "audioRate":"192"]
                let plan = try recipe(review.merging(audio) { _,v in v })
                let folder = temp.appendingPathComponent(prefix + "-" + language)
                try FileManager.default.createDirectory(at:folder, withIntermediateDirectories:false)
                let stage = try plan.run(master:input, parent:folder, task:VMAFJob(), savedReview:verifier)
                _ = try stage.publish()
                let saved = try stage.savedB(master:input, previous:previous, task:VMAFJob(), av1Review:true)
                var decks = ["a":input]
                decks["b"] = previous
                let file = saved.select(saved.token, decks:decks)!
                precondition(file.original == nil && saved.payload["scoreOriginal"] as? Bool == true)
                return (file, saved)
            }
            let (spanish, original) = try save("spa", index:spanishIndex, previous:nil)
            let (english, active) = try save("eng", index:1 - spanishIndex, previous:spanish)
            let (recalled, grant) = original.recall(from:active, decks:["a":input, "b":english])!
            precondition(recalled.identity == spanish.identity && recalled.url == spanish.url)
            precondition(grant.token != original.token && recalled.identity != english.identity)
            try checkRecalledExport(recalled, saved:grant, input:input, name:prefix + "-recalled",
                                    rate:"48000", channels:"2")
            print("PASS stereo \(order) recalled Spanish track \(spanishIndex), refused missing B track 1")
        }
    }
    if report.av1Review {
        let candidate = try recipe(review)
        precondition(candidate.supportsAV1Review)
        let cancelled = VMAFJob()
        cancelled.cancel()
        do {
            _ = try candidate.prepareDeckB(master:master, task:cancelled, av1Review:true)
            fatalError("Cancelled AV1 review selected a file")
        } catch VMAFJob.Failure.cancelled {}
        let path = try checkDeck(review, ext:"mp4", av1Review:true)
        // Use a separate test copy for the same-name replacement check.
        let testImport = temp.appendingPathComponent("picked-av1.mp4")
        try FileManager.default.copyItem(at:temp.appendingPathComponent("review-av1.mp4"), to:testImport)
        try checkPickedOriginal(testImport)
        precondition(!FileManager.default.fileExists(atPath:path.path))
    }
}
if report.encoders.contains("libx265") {
    let hevc = try checkDeck(["codec":"hevc","audio":"none"],ext:"mp4")
    precondition(!FileManager.default.fileExists(atPath:hevc.path))
}
print("PASS B grant, exact file bytes, 24 trimmed presentation timestamps, audio profiles and private cleanup")
do {
    let (proposal, payload) = try silent.prepareDeckB(master:master, task:VMAFJob())
    var request = payload
    request["op"] = "select"
    request["source"] = "delivery"
    request["side"] = "b"
    request["mime"] = nil
    request["base64"] = nil
    request = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject:request)) as! [String:Any]
    precondition(proposal.selected(request, source:master) != nil)
    try Data([1,2,3]).write(to:proposal.file.url, options:.atomic)
    precondition(proposal.selected(request, source:master) == nil)
}
let aborted = VMAFJob()
aborted.cancel()
do {
    _ = try silent.prepareDeckB(master:master, task:aborted)
    fatalError("Cancelled delivery created a grant")
} catch VMAFJob.Failure.cancelled {}
let huge = try recipe(["container":"mov","codec":"prores","profile":"4444","pixel":"yuv444p10le",
                       "fps":"60","size":"3840x2160","audio":"none"])
do {
    _ = try huge.prepareDeckB(master:master, task:VMAFJob())
    fatalError("Oversized delivery created a grant")
} catch DeliveryEncode.Failure.deckLimit {
    let note = DeliveryEncode.Failure.message(DeliveryEncode.Failure.deckLimit)
    precondition(note.contains("48 MiB") && note.contains("Encode to folder"))
}
print("PASS changed, cancelled and oversized B deliveries produce no usable grant")
do {
    let parent = temp.appendingPathComponent("saved-large")
    try FileManager.default.createDirectory(at:parent,withIntermediateDirectories:false)
    let large = try recipe(["container":"mov","codec":"prores","profile":"4444","pixel":"yuv444p10le",
                            "fps":"60","size":"3840x2160","audio":"none","trimLength":"1.000"])
    let stage = try large.run(master:master, parent:parent, task:VMAFJob())
    let receipt = try stage.publish()
    let saved = try stage.savedB(master:master,previous:nil,task:VMAFJob())
    let actual = saved.select(saved.token, decks:["a":master])!
    precondition(actual.size > QuickEncodes.limit && saved.payload["audioCodec"] as? String == "")
    precondition(receipt["file"] as? String == actual.label && actual.current && master.current)
    let late = try stage.savedB(master:master,previous:nil,task:VMAFJob())
    print("PASS saved B exceeds the inline limit", actual.size, "bytes")
    try Data([1,2,3]).write(to:actual.url, options:.atomic)
    precondition(late.select(late.token, decks:["a":master]) == nil)
    precondition(saved.playback("saved-b-" + saved.token,deck:actual) == nil)
    precondition((try? stage.savedB(master:master,previous:nil,task:VMAFJob())) == nil)
    print("PASS replaced output refused before and after selection")
}

// Wait for media bytes before the single stop request. A late cancellation
// must leave the saved file available for a fresh review.
do {
    let source = Pick(temp.appendingPathComponent("long.mp4"))!
    let plan = try recipe(["size":"1280x720", "speed":"fast", "bitrate":"4000", "audioIndex":"1"])
    let control = DeliveryEncode.StopAndSave(requestID:1), task = VMAFJob()
    precondition(plan.supportsPartial && silent.supportsPartial && !control.request())
    precondition(!missingText.supportsPartial && !missingMuxer.supportsPartial && !missingVideo.supportsPartial)
    let stop = DispatchWorkItem {
        for _ in 0..<2000 {
            if control.available, let name = try? entries().first(where: { $0.hasPrefix(".videobench-delivery-") }) {
                let file = temp.appendingPathComponent(name).appendingPathComponent("output.mp4")
                if let size = try? file.resourceValues(forKeys:[.fileSizeKey]).fileSize, size > 65536 {
                    precondition(control.request() && !control.request())
                    return
                }
            }
            usleep(10_000)
        }
        fatalError("No active MP4 encode")
    }
    DispatchQueue.global().async(execute:stop)
    let stage = try plan.run(master:source, parent:temp, task:task, stop:control)
    stop.wait()
    let receipt = try stage.publish()
    precondition(receipt["file"] as? String == "partial.mp4" && !control.request())
    task.cancel()
    precondition((try? stage.savedB(master:source, previous:master, task:task)) == nil)
    let saved = try stage.savedB(master:source, previous:master, task:VMAFJob())
    let partial = saved.select(saved.token, decks:["a":source,"b":master])!
    let seconds = saved.payload["duration"] as! Double
    precondition(partial.label == "partial.mp4" && partial.current && source.current && master.current)
    precondition(seconds > 0 && seconds < 60 && saved.payload["audioCodec"] as? String == "aac")
    let jpeg = try saved.thumbnail(task:VMAFJob())
    precondition(!jpeg.isEmpty)
    print("PASS stop and save, late cancellation, partial statistics and still")
}

let before = try entries()
let cancelled = VMAFJob()
let plan = try recipe(["size":"1920x1080","speed":"veryslow"])
let stop = DispatchWorkItem {
    // Wait for the new directory before cancelling an active FFmpeg child.
    for _ in 0..<300 {
        if (try? entries().contains { $0.hasPrefix(".videobench-delivery-") }) == true { break }
        usleep(10_000)
    }
    usleep(150_000)
    cancelled.cancel()
}
DispatchQueue.global().async(execute: stop)
do {
    _ = try plan.run(master:master, parent:temp, task:cancelled)
    fatalError("Cancelled encode finished")
} catch VMAFJob.Failure.cancelled {}
stop.wait()
let after = try entries()
precondition(before == after && master.current)
let finalBytes = try [master, reversed].map { try Data(contentsOf:$0.url) }
precondition(sourceBytes == finalBytes)
try Data([1,2,3]).write(to: url, options: .atomic)
precondition(!DeliveryEncode.supported(master))
print("PASS invalid settings, unmarked source, preview, raw TS, cancellation cleanup and replaced grant")
