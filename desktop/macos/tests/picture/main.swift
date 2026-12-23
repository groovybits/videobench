// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let bars = Pick(folder.appendingPathComponent("bars.mp4"))!
let full = Pick(folder.appendingPathComponent("full.mp4"))!
let settings: [String: Any] = ["range": "auto", "crop": [8, 0, 8, 0], "target": [Int](), "kernel": "bicubic"]
func plan(_ changes: [String: Any]) throws -> PicturePlan {
    try PicturePlan(settings.merging(changes) { _, new in new })
}
func read(_ file: Pick, _ changes: [String: Any], mode: FieldReader.Mode = .original, start: Int = 0) throws -> FieldReader {
    try FieldReader.open(file, mode: mode, startUs: start, endUs: 1_000_000, width: 320, height: 180,
                         task: VMAFJob(), picture: plan(changes))
}

let bad: [[String: Any]] = [
    ["crop": [false, 0, 8, 0] as [Any]], ["crop": [0, -2, 0, 0]], ["crop": [0, 0]], ["crop": [1, 0, 0, 0]],
    ["target": [100.5, 80]], ["target": [32, 256]], ["target": [65, 96]],
    ["target": [4096, 2160]], ["kernel": "bicubic,scale=8:8"], ["range": "studio"],
    ["filter": "null"], ["path": bars.url.path]
]
for change in bad {
    do { _ = try plan(change); fatalError("Invalid settings accepted") }
    catch PicturePlan.Failure.settings {}
}

// Crop in coded pixels first, then apply 4:3 sample aspect. The requested
// source preview (320x180) is superseded by the 2:1 prepared display.
for (source, range, low, high) in [(bars, "auto", 0, 255), (bars, "full", 16, 235),
                                    (full, "auto", 16, 235), (full, "limited", 0, 255)] {
    let reader = try read(source, ["range": range])
    let p = reader.picture!
    precondition(!reader.active && p.target == [192, 96] && p.width == 339 && p.height == 169)
    precondition(!p.summary.isEmpty && !p.summary.contains(source.url.path))
    for i in 0..<4 {
        let row = try reader.next()!
        precondition(row["us"] as? Int == i * 40000 && row["sourcePts"] as? Int == i * 3600)
        precondition(row["sourceIndex"] as? Int == i && row["field"] == nil)
        let rgba = Data(base64Encoded: row["pixels"] as! String)!
        precondition(rgba.count == p.width * p.height * 4)
        for (x, expected) in [(80, low), (260, high)] {
            let n = (80 * p.width + x) * 4
            precondition((0..<3).allSatisfy { abs(Int(rgba[n+$0]) - expected) <= 3 })
            precondition(rgba[n+3] == 255)
        }
    }
    let end = try reader.next()
    precondition(end == nil)
}

// A square target needs black bars above and below the white right half.
let padded = try read(bars, ["target": [160, 160], "kernel": "bilinear"], mode: .bottomField)
let square = padded.picture!
precondition(!padded.active && square.target == [160, 160] && square.width == 240 && square.height == 240)
let first = try padded.next()!
precondition(first["field"] == nil)
let pixels = Data(base64Encoded: first["pixels"] as! String)!
for y in [20, 120, 220] {
    precondition(abs(Int(pixels[(y * 240 + 180) * 4]) - (y == 120 ? 255 : 0)) <= 3)
}

// Exercise the minimum preview grid budget without creating a long movie.
let portrait = try FieldReader.open(bars, mode: .original, startUs: 0, endUs: 600_000_000,
                                    width: 320, height: 180, task: VMAFJob(), picture: plan(["target": [34, 60]]))
precondition(portrait.picture?.width == 32 && portrait.picture?.height == 56)

// BWDIF keeps both original field moments. Start on the second field.
let top = Pick(folder.appendingPathComponent("top.mp4"))!
let fields = try read(top, ["target": [320, 180], "kernel": "lanczos"], mode: .topField, start: 150000)
precondition(fields.active && !fields.override && fields.timeBase == "1/90000")
for i in 1..<10 {
    let row = try fields.next()!
    let us = ((8+i) * 3003 * 1_000_000 + 90000) / 180000
    precondition(row["sourcePts"] as? Int == (4 + i / 2) * 3003 && row["us"] as? Int == us)
    precondition(row["field"] as? String == (i.isMultiple(of: 2) ? "top" : "bottom"))
}
let end = try fields.next()
precondition(end == nil)

let hdr = Pick(folder.appendingPathComponent("hdr.mp4"))!
for (source, crop, issue) in [(bars, [160, 0, 0, 0], "crop"), (hdr, [0, 0, 0, 0], "HDR"),
                              (top, [0, 0, 0, 0], "deinterlace")] {
    do { _ = try read(source, ["crop": crop]); fatalError("Invalid picture accepted") }
    catch PicturePlan.Failure.rejected(let message) {
        precondition(message.localizedCaseInsensitiveContains(issue) && !message.contains(source.url.path))
    }
}
let rotated = Pick(folder.appendingPathComponent("rotated.mp4"))!
do { _ = try read(rotated, [:]); fatalError("Rotation accepted") }
catch FieldReader.Failure.scan {}
let proxy = Pick(bars.url, label: "Bars (TS preview).mp4")!
do { _ = try read(proxy, [:]); fatalError("A playback proxy was accepted") }
catch FieldReader.Failure.source {}
print("PASS picture settings, crop and SAR, preview grid, range override, padding, field clock and rejection checks")
