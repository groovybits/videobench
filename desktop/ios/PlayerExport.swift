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

    private static let engine = "lab/videobench/engine/"
    private static let transportDocuments = [
        "TRANSPORT-NOTICE.txt", "TRANSPORT-REBUILD.txt", "TRANSPORT-SHA256SUMS.txt",
        "transport-source.zip", "transport-player.zip"
    ]
    private static let playerDocuments = [
        "NOTICE.txt", "GSI-NOTICE.txt", "DECODER-NOTICE.txt", "VMAF-NOTICE.txt",
        "source.zip", "decoder-source.zip", "vmaf-source.zip"
    ]

    // The build phase verifies every byte. Refuse a partial installation too.
    static func hasTransport(base: URL, contains: (URL) -> Bool) -> Bool {
        (["transport.wasm"] + transportDocuments).allSatisfy {
            contains(base.appendingPathComponent(engine + $0))
        }
    }

    // Keep source and notice saves separate from arbitrary player Blobs.
    // Only a canonical URL inside this session can name a bundled document.
    static func document(at url: URL, base: URL, contains: (URL) -> Bool) -> String? {
        let name = url.lastPathComponent
        guard playerDocuments.contains(name) || transportDocuments.contains(name),
              url.absoluteString == base.appendingPathComponent(engine + name).absoluteString,
              contains(url) else { return nil }
        return name
    }

    // Only a same-session, unredirected player Blob may use the HLS name.
    // Bundled source ZIPs keep their independent HTTP document allowlist.
    static func allowsArchive(request: URL?, response: URL?, origin: String, marked: Bool) -> Bool {
        guard marked, let request, request.absoluteString == response?.absoluteString else { return false }
        return isPlayerBlob(request, origin: origin)
    }

    static func accepts(_ name: String, mime: String?, transport: Bool = false, localHLS: Bool = false) -> Bool {
        // Graph exports add a 13-byte deck prefix and "-range.csv" to a metric of up to 60 bytes.
        let rangeCSV = mime == "text/csv" && name.hasSuffix("-range.csv")
        let limit = rangeCSV ? 83 : 64
        guard name.utf8.count <= limit, name.utf8.allSatisfy({ $0 < 128 }) else { return false }
        func matches(_ pattern: String) -> Bool {
            name.range(of: pattern, options: .regularExpression) == name.startIndex..<name.endIndex
        }
        let recording = #"[1-9][0-9]{1,3}x[1-9][0-9]{1,3}-[1-9][0-9]{0,4}k"#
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
                || matches(#"VideoBench-(?:(?:HEVC|AV1)-)?"# + recording + #"\.mp4"#)
        case "application/zip":
            return transport && localHLS &&
                (matches("VideoBench-" + recording + #"-HLS\.zip"#)
                    || matches("VideoBench-HEVC-" + recording + #"\.zip"#))
        case "video/mp2t":
            // Only the complete optional package enables transport exports.
            return transport && (name == "VideoBench-MPEG2.ts"
                || matches(#"VideoBench-(?:HEVC-)?"# + recording + #"\.ts"#))
        case "video/quicktime":
            // MOV is a single recording, never a review or a B1/B2 export.
            return matches("VideoBench-" + recording + #"\.mov"#)
        default:
            return false
        }
    }

    convenience init?(download name: String, mime: String?, request: URL?, response: URL?,
                      origin: String, transport: Bool, marked: @autoclosure () -> Bool) throws {
        let hls = mime == "application/zip" && transport &&
            Self.allowsArchive(request: request, response: response, origin: origin, marked: marked())
        try self.init(name, mime: mime, transport: transport, localHLS: hls)
    }

    convenience init?(_ name: String, mime: String?, transport: Bool = false, localHLS: Bool = false) throws {
        guard Self.accepts(name, mime: mime, transport: transport, localHLS: localHLS) else { return nil }
        try self.init(validated: name)
    }

    convenience init?(document url: URL, response: URL?, base: URL, mime: String?,
                      contains: (URL) -> Bool) throws {
        guard let name = Self.document(at: url, base: base, contains: contains),
              response?.absoluteString == url.absoluteString,
              mime == (name.hasSuffix(".zip") ? "application/zip" : "text/plain") else { return nil }
        try self.init(validated: name)
    }

    private init(validated name: String) throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        url = folder.appendingPathComponent(name)
    }

    deinit {
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }
}
