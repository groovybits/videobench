// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// The player creates Blob URLs for local exports. Keep the suggested
// filename only when the matching player action is known to use that type.
final class PlayerExport {
    let url: URL

    static func isPlayerBlob(_ url: URL, origin: String) -> Bool {
        let prefix = "blob:" + origin + "/"
        let address = url.absoluteString
        return address.hasPrefix(prefix) && UUID(uuidString: String(address.dropFirst(prefix.count))) != nil
    }

    static func accepts(_ name: String, mime: String?) -> Bool {
        // Graph exports add a 13-byte deck prefix and "-range.csv" to a metric of up to 60 bytes.
        let rangeCSV = mime == "text/csv" && name.hasSuffix("-range.csv")
        let limit = rangeCSV ? 83 : 64
        guard name.utf8.count <= limit, name.utf8.allSatisfy({ $0 < 128 }) else { return false }
        func matches(_ pattern: String) -> Bool {
            name.range(of: pattern, options: .regularExpression) == name.startIndex..<name.endIndex
        }
        switch mime {
        case "text/csv":
            return matches(#"videobench-(pairs|signals|ratings|cadence|audio-[ab]|activity-[AB]|video-timing|av-drift|markers|edits)\.csv"#)
                || matches(#"VideoBench-[AB]-[a-z0-9]+(?:-[a-z0-9]+)*-range\.csv"#)
                || name == "framealign-vmaf.csv"
        case "application/json":
            return ["Tape.json", "tape-measurements.json", "quality.json", "settings.json",
                    "TapeDeck-ratings.json", "videobench-blind-review.json"].contains(name)
                || matches(#"VideoBench-B[12]-[0-9a-f]{12}\.json"#)
        case "video/mp4":
            return name == "VideoBench-review.mp4" || matches(#"VideoBench-B[12]-[0-9a-f]{12}\.mp4"#)
                || matches(#"VideoBench-[1-9][0-9]{1,3}x[1-9][0-9]{1,3}-[1-9][0-9]{0,4}k\.mp4"#)
        case "video/quicktime":
            // Only the browser encoder emits MOV, never the review or B1/B2 actions.
            return matches(#"VideoBench-[1-9][0-9]{1,3}x[1-9][0-9]{1,3}-[1-9][0-9]{0,4}k\.mov"#)
        default:
            return false
        }
    }

    init?(_ name: String, mime: String?) throws {
        guard Self.accepts(name, mime: mime) else { return nil }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        url = folder.appendingPathComponent(name)
    }

    deinit {
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }
}
