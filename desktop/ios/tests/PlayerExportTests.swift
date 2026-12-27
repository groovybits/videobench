// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@main
struct PlayerExportTests {
    static func main() throws {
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
        print("PASS local Blob origin, CSV/JSON/MP4/MOV export names, media types and temporary file cleanup")
    }
}
