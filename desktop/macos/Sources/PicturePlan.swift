// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// Only declarative settings cross the WebKit bridge. The bundled planner
// reads metadata from the reader's private directory and never opens a clip.
struct PicturePlan: FieldReader.PicturePlanner {
    enum Failure: LocalizedError {
        case settings, missing, invalid, rejected(String)
        var errorDescription: String? {
            switch self {
            case .settings: return "Check the picture range, crop, target dimensions and resampling method."
            case .missing: return "The picture preparation tool is missing. Rebuild or reinstall the Mac app."
            case .invalid: return "Could not verify the picture settings. Check the source format and target size."
            case .rejected(let message): return message
            }
        }
    }

    private let range, kernel: String
    private let crop, target: [Int]

    init(_ value: Any) throws {
        guard let row = value as? [String: Any], row.count == 4,
              let range = row["range"] as? String, ["auto", "full", "limited"].contains(range),
              let kernel = row["kernel"] as? String, ["bicubic", "lanczos", "bilinear"].contains(kernel),
              let edges = row["crop"] as? [Any], edges.count == 4,
              let size = row["target"] as? [Any], size.isEmpty || size.count == 2
        else { throw Failure.settings }
        let crop = edges.compactMap { EncodeProgress.integer($0, minimum: 0) }
        let target = size.compactMap { EncodeProgress.integer($0) }
        guard crop.count == 4, crop.allSatisfy({ $0 <= 8192 && $0.isMultiple(of: 2) }),
              target.count == size.count, target.isEmpty || Self.valid(target) else { throw Failure.settings }
        self.range = range
        self.kernel = kernel
        self.crop = crop
        self.target = target
    }

    private static func valid(_ size: [Int]) -> Bool {
        size.count == 2 && size.allSatisfy { (32...4096).contains($0) && $0.isMultiple(of: 2) } &&
            size[0] * size[1] <= 3840 * 2160 && max(size[0], size[1]) <= 4 * min(size[0], size[1])
    }

    // The planner may only return the single-chain spatial and range filters
    // used for this preparation. Keep inputs, timestamps and outputs native.
    private static func validFilter(_ filter: String) -> Bool {
        let names = ["crop=", "format=", "lutyuv=", "setparams=", "scale=", "setsar=", "pad="]
        let syntax = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789_=:,.*+-/()'")
        return !filter.isEmpty && filter.utf8.count <= 4096 && filter.unicodeScalars.allSatisfy(syntax.contains)
            && filter.split(separator: ",", omittingEmptySubsequences: false).allSatisfy { part in
                names.contains { part.hasPrefix($0) }
            }
    }

    func prepare(in root: URL, environment: [String], task: VMAFJob,
                 scan: FieldReader.Mode, spanUs: Int) throws -> FieldReader.Picture {
        let python = try VMAFJob.Tools.resolve("bin/python3", "python")
        guard let resources = Bundle.main.resourceURL?.resolvingSymlinksInPath() else { throw Failure.missing }
        let script = resources.appendingPathComponent("Experiment/picture_plan.py")
        guard script.resolvingSymlinksInPath().path == script.path,
              let info = try? script.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
              info.isRegularFile == true, info.volumeIsLocal == true else { throw Failure.missing }
        let settings: [String: Any] = ["range": range, "kernel": kernel, "crop": crop,
                                       "target": target, "scan": scan.rawValue]
        try JSONSerialization.data(withJSONObject: settings)
            .write(to: root.appendingPathComponent("settings.json"), options: .withoutOverwriting)
        try task.invoke([python.path, "-IB", script.path, "source.json", "settings.json", "plan.json"],
                        environment, root)
        struct Reply: Decodable {
            let error, filter, summary: String?
            let target: [Int]?
        }
        let file = try FileHandle(forReadingFrom: root.appendingPathComponent("plan.json"))
        defer { try? file.close() }
        guard let bytes = try file.read(upToCount: 8193), bytes.count <= 8192,
              let reply = try? JSONDecoder().decode(Reply.self, from: bytes) else { throw Failure.invalid }
        if let message = reply.error {
            guard !message.isEmpty, message.utf8.count <= 512 else { throw Failure.invalid }
            throw Failure.rejected(message)
        }
        guard let size = reply.target, Self.valid(size), target.isEmpty || size == target,
              let summary = reply.summary, !summary.isEmpty, summary.utf8.count <= 1024,
              let filter = reply.filter, Self.validFilter(filter) else { throw Failure.invalid }

        // The cropped display aspect is known only now. Match macClip's
        // preview budget and report the exact grid used by the RGBA reader.
        let aspect = Double(size[0]) / Double(size[1])
        let estimate = max(1, ceil(Double(spanUs) * 60 / 1_000_000))
        let pixels = max(1024 * max(aspect, 1 / aspect), min(320 * 180, 32 * 1024 * 1024 / estimate))
        // Reciprocal rounding can put the short side just below 32.
        let width = max(32, Int(sqrt(pixels * aspect)))
        let height = max(32, Int(sqrt(pixels / aspect)))
        return FieldReader.Picture(filter: filter, summary: summary, target: size, width: width, height: height)
    }
}
