// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@main
struct PlayerExportTests {
    static func documents() throws {
        let base = URL(string: "http://127.0.0.1:31888/session/")!
        let engine = base.appendingPathComponent("lab/videobench/engine/")
        let files = ["transport-player.zip", "transport-source.zip", "TRANSPORT-NOTICE.txt",
                     "TRANSPORT-REBUILD.txt", "TRANSPORT-SHA256SUMS.txt"]
        let all = files + ["transport.wasm"]
        precondition(PlayerExport.hasTransport(base: base, contains: { all.contains($0.lastPathComponent) }))
        for missing in all {
            precondition(!PlayerExport.hasTransport(base: base, contains: { $0.lastPathComponent != missing }))
        }
        let existing = ["NOTICE.txt", "GSI-NOTICE.txt", "VMAF-NOTICE.txt", "DECODER-NOTICE.txt",
                        "source.zip", "decoder-source.zip", "vmaf-source.zip"]
        for name in files + existing {
            let url = engine.appendingPathComponent(name)
            let mime = name.hasSuffix(".zip") ? "application/zip" : "text/plain"
            let file = try PlayerExport(document: url, response: url, base: base, mime: mime, contains: { $0 == url })
            precondition(file?.url.lastPathComponent == name)
            // A Blob cannot write a bundled source name, even when transport is active.
            precondition(!PlayerExport.accepts(name, mime: mime, transport: true))
            precondition(PlayerExport.document(at: url, base: base, contains: { _ in false }) == nil)
            let wrong = try PlayerExport(document: url, response: url, base: base,
                                         mime: "application/octet-stream", contains: { _ in true })
            let redirect = try PlayerExport(document: url, response: url.appendingPathComponent("extra"),
                                            base: base, mime: mime, contains: { _ in true })
            precondition(wrong == nil && redirect == nil)
        }
        let text = engine.appendingPathComponent("TRANSPORT-NOTICE.txt").absoluteString
        for address in [text + "?v=1", text + "#read", text + ".zip", text + "/",
                        text.replacingOccurrences(of: "session/", with: "other/"),
                        text.replacingOccurrences(of: "127.0.0.1", with: "localhost"),
                        text.replacingOccurrences(of: ":31888", with: ":31889"),
                        text.replacingOccurrences(of: "NOTICE", with: "%4EOTICE"),
                        text.replacingOccurrences(of: "engine/", with: "engine/../engine/"),
                        text.replacingOccurrences(of: "http:", with: "https:"),
                        engine.appendingPathComponent("transport.wasm").absoluteString] {
            precondition(PlayerExport.document(at: URL(string: address)!, base: base, contains: { _ in true }) == nil)
        }
        print("PASS offline document allowlist, complete package, exact URL, MIME and redirect checks")
    }

    static func archives() throws {
        let origin = "http://127.0.0.1:31234"
        let first = URL(string: "blob:" + origin + "/" + UUID().uuidString.lowercased())!
        let second = URL(string: "blob:" + origin + "/" + UUID().uuidString.lowercased())!
        let source = URL(string: origin + "/session/lab/videobench/engine/transport-source.zip")!
        let base = URL(string: origin + "/session/")!
        let zip = "VideoBench-1920x1080-8000k-HLS.zip"
        let mime = "application/zip"
        precondition(PlayerExport.allowsArchive(request: first, response: first, origin: origin, marked: true))
        precondition(!PlayerExport.allowsArchive(request: first, response: first, origin: origin, marked: false))
        precondition(!PlayerExport.allowsArchive(request: first, response: second, origin: origin, marked: true))
        precondition(!PlayerExport.allowsArchive(request: first, response: first, origin: origin + "0", marked: true))
        precondition(!PlayerExport.allowsArchive(request: first, response: nil, origin: origin, marked: true))
        precondition(!PlayerExport.allowsArchive(request: nil, response: first, origin: origin, marked: true))
        for invalid in [source, URL(string: first.absoluteString + "?suffix")!,
                        URL(string: first.absoluteString + "#download")!, URL(string: "blob:https://example.org/abc")!,
                        URL(string: "blob:" + origin + "/foo")!, URL(string: "blob:" + origin + "0/" + UUID().uuidString)!] {
            precondition(!PlayerExport.allowsArchive(request: invalid, response: invalid, origin: origin, marked: true))
        }
        let local = try PlayerExport(document: source, response: source, base: base, mime: mime, contains: { _ in true })
        precondition(local?.url.lastPathComponent == "transport-source.zip")
        let other = source.deletingLastPathComponent().appendingPathComponent(zip)
        let confused = try PlayerExport(document: other, response: other, base: base, mime: mime, contains: { _ in true })
        precondition(confused == nil)
        print("PASS HLS local Blob request/response binding, disabled, redirect, wrong origin and document separation")
        for marked in [true, false] {
            for enabled in [true, false] {
                let destination = try PlayerExport(zip, mime: mime, transport: enabled, localHLS: marked)
                precondition((destination != nil) == (enabled && marked))
            }
        }
        for good in [zip, "VideoBench-320x192-650k-HLS.zip", "VideoBench-16x16-1k-HLS.zip",
                     "VideoBench-9999x9999-99999k-HLS.zip"] {
            let folder: URL
            do {
                let f = try PlayerExport(good, mime: mime, transport: true, localHLS: true)!
                precondition(f.url.lastPathComponent == good)
                folder = f.url.deletingLastPathComponent()
                try Data("fixture".utf8).write(to: f.url)
            }
            precondition(!FileManager.default.fileExists(atPath: folder.path))
        }
        let badTypes: [String?] = [nil, "application/x-zip-compressed", "application/octet-stream", "text/plain",
                                   "video/mp2t", "video/mp4", "application/zip; charset=UTF-8", "APPLICATION/ZIP"]
        for invalid in badTypes {
            precondition(!PlayerExport.accepts(zip, mime: invalid, transport: true, localHLS: true))
        }
        let bad = ["input.zip", "source.zip", "transport-player.zip", "transport-source.zip", "VideoBench-review.zip",
                   "VideoBench-1920x1080-8000k.zip", "VideoBench-1920x1080-8000k-hls.zip",
                   "VideoBench-1920x1080-8000k-HLS.ZIP", "VideoBench-0192x1080-8000k-HLS.zip",
                   "VideoBench-1920x1080-0k-HLS.zip", "VideoBench-1920x1080-0800k-HLS.zip",
                   "VideoBench-1920x1080-123456k-HLS.zip", "VideoBench-1920x10800-8000k-HLS.zip",
                   "VideoBench-1x16-8000k-HLS.zip", "VideoBench-1920x1080-8000k-HLSxzip",
                   "../" + zip, zip + ".zip", zip + "\n", zip + "\0", "🔵" + zip]
        for name in bad {
            let result = try PlayerExport(name, mime: mime, transport: true, localHLS: true)
            precondition(result == nil)
        }
        print("PASS HLS four valid names, four package/marker combinations, \(bad.count) invalid names, \(badTypes.count) wrong MIME values and temporary folder cleanup")
    }

    static func recordingFormats() {
        let zip = "VideoBench-HEVC-320x192-4000k.zip"
        let outputs = [
            ("VideoBench-320x192-4000k.mp4", "video/mp4"),
            ("VideoBench-320x192-4000k.ts", "video/mp2t"),
            ("VideoBench-320x192-4000k-HLS.zip", "application/zip"),
            ("VideoBench-HEVC-320x192-4000k.mp4", "video/mp4"),
            ("VideoBench-AV1-320x192-4000k.mp4", "video/mp4"),
            ("VideoBench-HEVC-320x192-4000k.ts", "video/mp2t"),
            ("VideoBench-MPEG2.ts", "video/mp2t"),
            (zip, "application/zip")
        ]
        let mediaTypes: [String?] = [nil, "application/octet-stream", "video/quicktime", "video/mp4",
                                     "video/mp2t", "application/zip"]
        for (name, mime) in outputs {
            precondition(PlayerExport.accepts(name, mime: mime, transport: true, localHLS: true))
            precondition(PlayerExport.accepts(name, mime: mime) == (mime == "video/mp4"))
            precondition(PlayerExport.accepts(name, mime: mime, localHLS: true) == (mime == "video/mp4"))
            precondition(PlayerExport.accepts(name, mime: mime, transport: true) == (mime != "application/zip"))
            for wrongMIME in mediaTypes where wrongMIME != mime {
                precondition(!PlayerExport.accepts(name, mime: wrongMIME, transport: true, localHLS: true))
            }
            for invalid in ["../" + name, name + "\n", name + ".bak"] {
                precondition(!PlayerExport.accepts(invalid, mime: mime, transport: true, localHLS: true))
            }
        }
        precondition(PlayerExport.accepts("VideoBench-HEVC-16x9999-1k.mp4", mime: "video/mp4"))
        for name in ["VideoBench-HEVC-0320x192-4000k.mp4", "VideoBench-AV1-320x192-100000k.mp4",
                     "VideoBench-HEVC-320x192-0k.ts", "VideoBench-AV1-320x192-4000k.ts",
                     "VideoBench-MPEG2-320x192-4000k.ts", "VideoBench-AV1-320x192-4000k.zip",
                     "VideoBench-HEVC-320x192-4000k-HLS.zip", "VideoBench-H264-320x192-4000k.mp4"] {
            for mime in ["video/mp4", "video/mp2t", "application/zip"] {
                precondition(!PlayerExport.accepts(name, mime: mime, transport: true, localHLS: true))
            }
        }

        print("PASS eight recording formats, strict MIME and names, transport and archive opt-ins")
    }

    static func main() throws {
        recordingFormats()
        try archives()
        try documents()
        let origin = "http://127.0.0.1:31888"
        let id = UUID().uuidString.lowercased()
        let blob = "blob:\(origin)/\(id)"
        precondition(PlayerExport.isPlayerBlob(URL(string: blob)!, origin: origin))
        for address in ["\(origin)/\(id)", "blob:\(origin)0/\(id)", "blob:https://example.org/\(id)",
                        "blob:\(origin)/invalid", blob + "/extra", blob + "?download"] {
            precondition(!PlayerExport.isPlayerBlob(URL(string: address)!, origin: origin))
        }
        let valid = [
            "text/csv": ["videobench-pairs.csv", "framealign-vmaf.csv", "videobench-activity-B.csv",
                         "videobench-audio-a.csv", "videobench-cadence.csv", "videobench-ratings.csv",
                         "videobench-signals.csv", "videobench-video-timing.csv", "videobench-av-drift.csv",
                         "videobench-markers.csv", "videobench-edits.csv",
                         "VideoBench-A-sample-intervals-range.csv", "VideoBench-B-audio-r-rms-range.csv",
                         "VideoBench-A-motion-2-range.csv", "VideoBench-B-" + String(repeating: "a", count: 60) + "-range.csv"],
            "application/json": ["Tape.json", "tape-measurements.json", "settings.json", "quality.json",
                                 "TapeDeck-ratings.json", "videobench-blind-review.json", "VideoBench-B2-123456abcdef.json"],
            "video/mp4": ["VideoBench-review.mp4", "VideoBench-1920x1080-20000k.mp4",
                          "VideoBench-16x16-1k.mp4", "VideoBench-B1-abcdef012345.mp4"],
            "video/quicktime": ["VideoBench-640x360-1530k.mov", "VideoBench-1920x1080-20000k.mov"]
        ]
        for (mime, names) in valid {
            for name in names {
                precondition(PlayerExport.accepts(name, mime: mime))
                precondition(!PlayerExport.accepts(name, mime: nil))
                for other in valid.keys where other != mime {
                    precondition(!PlayerExport.accepts(name, mime: other))
                }
                for bad in ["../" + name, "/" + name, name + "\n", name + ".txt", name + "\0"] {
                    precondition(!PlayerExport.accepts(bad, mime: mime))
                }
            }
        }
        for bad in ["anything.json", "tape.json", "VideoBench-B3-abcdef012345.json", "VideoBench-B1-123.mp4",
                    "VideoBench-B1-abcdefgh1234.mp4", "file.mp4", "VideoBench-review.mov", "videobench-other.csv",
                    "VideoBench-B1-abcdef012345.mov", "VideoBench-640x360-0k.mov", "VideoBench-640x360-123456k.mov",
                    "VideoBench-0640x360-1530k.mov", "VideoBench-640x360-1530k.MOV", "file.mov",
                    "VideoBench-C-contrast-range.csv", "VideoBench-A--range.csv", "VideoBench-A-Mean Luma-range.csv",
                    "VideoBench-B-audio--r-range.csv", "VideoBench-A-../x-range.csv", "VideoBench-A-mean-luma.csv",
                    "VideoBench-A-" + String(repeating: "a", count: 61) + "-range.csv"] {
            for mime in valid.keys { precondition(!PlayerExport.accepts(bad, mime: mime)) }
        }
        let ts = "VideoBench-1920x1080-8000k.ts"
        precondition(!PlayerExport.accepts(ts, mime: "video/mp2t"))
        precondition(!PlayerExport.accepts(ts, mime: nil, transport: true))
        let blocked = try PlayerExport(ts, mime: "video/mp2t")
        precondition(blocked == nil)
        for mime in valid.keys {
            precondition(!PlayerExport.accepts(ts, mime: mime, transport: true))
        }
        for name in ["input.ts", "VideoBench-review.ts", "VideoBench-B1-abcdef012345.ts",
                     "VideoBench-HEVC-320x180-1400k.mp4",
                     "VideoBench-0640x360-1530k.ts", "../" + ts, ts + ".mp4", ts + "\n"] {
            precondition(!PlayerExport.accepts(name, mime: "video/mp2t", transport: true))
        }
        let transportFolder: URL
        do {
            let file = try PlayerExport(ts, mime: "video/mp2t", transport: true)!
            transportFolder = file.url.deletingLastPathComponent()
            precondition(file.url.lastPathComponent == ts)
            try Data(repeating: 0, count: 188).write(to: file.url)
        }
        precondition(!FileManager.default.fileExists(atPath: transportFolder.path))
        let invalid = try PlayerExport("Tape.json", mime: "application/octet-stream")
        precondition(invalid == nil)
        // The same export name in two windows must never share a directory.
        let other = try PlayerExport("Tape.json", mime: "application/json")!
        let folder: URL
        do {
            let file = try PlayerExport("Tape.json", mime: "application/json")!
            folder = file.url.deletingLastPathComponent()
            precondition(file.url != other.url && file.url.lastPathComponent == "Tape.json")
            try Data("{}".utf8).write(to: file.url)
        }
        precondition(!FileManager.default.fileExists(atPath: folder.path))
        try Data("{}".utf8).write(to: other.url)
        print("PASS local Blob origin, CSV/JSON/MP4/MOV and opt-in TS export names, media types and temporary file cleanup")
    }
}
