// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@main
struct HLSDownloadTests {
    static func main() throws {
        let origin = "http://127.0.0.1:31888"
        func blob() -> URL { URL(string: "blob:\(origin)/\(UUID())")! }
        let current = blob()
        let stem = "VideoBench-1280x720-3200k"
        let archive = stem + "-HLS.zip"
        func destination(_ name: String, _ mime: String, _ response: URL?,
                         transport: Bool = true, marked: Bool = true) throws -> PlayerExport? {
            try PlayerExport(download: name, mime: mime, request: current, response: response,
                             origin: origin, transport: transport, marked: marked)
        }

        let zip = "application/zip"
        let rejected = try [
            destination(archive, zip, nil),
            destination(archive, zip, blob()),
            destination(archive, zip, current, marked: false),
            destination(archive, zip, current, transport: false),
            destination(stem + ".zip", zip, current),
            destination(stem + ".mp4", zip, current),
            destination(archive, "video/mp2t", current)
        ]
        precondition(rejected.allSatisfy { $0 == nil })

        let hevc = "VideoBench-HEVC-1280x720-3200k.zip"
        let hevcArchive = try destination(hevc, zip, current)
        precondition(hevcArchive?.url.lastPathComponent == hevc)
        let foreign = URL(string: "blob:http://127.0.0.1:31889/\(UUID())")!
        let foreignArchive = try PlayerExport(download: hevc, mime: zip, request: foreign, response: foreign,
                                              origin: origin, transport: true, marked: true)
        let rejectedHEVC = try [
            foreignArchive,
            destination(hevc, zip, blob()),
            destination(hevc, zip, current, marked: false),
            destination(hevc, zip, current, transport: false),
            destination(hevc, "application/octet-stream", current),
            destination("VideoBench-HEVC-1280x720-3200k-HLS.zip", zip, current)
        ]
        precondition(rejectedHEVC.allSatisfy { $0 == nil })

        // Drop a cancelled export while a retry with the same name is active.
        var cancelled = try destination(archive, zip, current)
        guard let old = cancelled?.url, let retry = try destination(archive, zip, current) else {
            fatalError("Missing ZIP destination")
        }
        precondition(old.lastPathComponent == archive && retry.url.lastPathComponent == archive)
        precondition(old != retry.url)
        let bytes = Data([0x50, 0x4b, 5, 6] + Array(repeating: UInt8(0), count: 18))
        try bytes.write(to: old)
        try bytes.write(to: retry.url)
        cancelled = nil
        precondition(!FileManager.default.fileExists(atPath: old.path))
        let saved = try Data(contentsOf: retry.url)
        precondition(saved == bytes)
        withExtendedLifetime(retry) {}

        for (suffix, mime) in [(".mp4", "video/mp4"), (".ts", "video/mp2t")] {
            let file = try destination(stem + suffix, mime, current, transport: suffix == ".ts", marked: false)
            precondition(file?.url.lastPathComponent == stem + suffix)
        }
        print("Native HLS download regression passed")
    }
}
