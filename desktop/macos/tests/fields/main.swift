// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
func load(_ stem: String, _ mode: FieldReader.Mode, start: Int = 0, end: Int = 1_000_000,
          task: VMAFJob = VMAFJob()) throws -> FieldReader? {
    let pick = Pick(dir.appendingPathComponent(stem + ".mp4"))!
    return try FieldReader.open(pick, mode: mode, startUs: start, endUs: end, width: 160, height: 96, task: task)
}

var pictures = 0
for (rate, step) in [(50, 3600), (60000, 3003)] {
    for top in [true, false] {
        let stem = String(rate) + (top ? "-top" : "-bottom")
        let source = try Data(contentsOf: dir.appendingPathComponent(stem + ".rgba"))
        let row = 160 * 4
        precondition(source.count == 9 * 96 * row)
        for mode in [FieldReader.Mode.topFrame, .bottomFrame, .topField, .bottomField] {
            let reader = try load(stem, mode)!
            precondition(reader.timeBase == "1/90000" && reader.override == (top != mode.top))
            for i in stride(from: 0, to: 18, by: mode.double ? 1 : 2) {
                let frame = try reader.next()!
                let original = (4 + i / 2) * step
                let time = ((8 + i) * step * 1_000_000 + 90_000) / 180_000
                let odd = mode.top != i.isMultiple(of: 2)
                precondition(frame["sourceIndex"] as? Int == i / 2 && frame["sourcePts"] as? Int == original)
                precondition(frame["us"] as? Int == time && frame["field"] as? String == (odd ? "bottom" : "top"))
                let bytes = Data(base64Encoded: frame["pixels"] as! String)!
                precondition(bytes.count == 96 * row)
                for y in stride(from: odd ? 1 : 0, to: 96, by: 2) {
                    let k = (i / 2 * 96 + y) * row
                    precondition(source[k..<k + row] == bytes[y*row..<(y+1)*row])
                }
                pictures += 1
            }
            let ended = try reader.next()
            precondition(ended == nil)
        }
    }
}
let part = try load("50-top", .topField, start: 180000, end: 200000)!
let cut = try part.next()
let done = try part.next()
precondition(cut?["sourcePts"] as? Int == 14400 && cut?["us"] as? Int == 180000 && done == nil)
// Even when its companion is prepared, a progressive deck keeps its own
// source rows and clock. Neither it nor an Off deck receives a field label.
for (stem, mode) in [("progressive", FieldReader.Mode.bottomField), ("50-top", .original)] {
    let bypass = try load(stem, mode)!
    let input = try Data(contentsOf: dir.appendingPathComponent(stem + ".rgba"))
    var output = Data()
    while let frame = try bypass.next() {
        precondition(!bypass.active && frame["field"] == nil)
        output.append(Data(base64Encoded: frame["pixels"] as! String)!)
    }
    precondition(input == output)
}
do {
    _ = try load("gap", .topField)
    fatalError("Clock gap was interpolated")
} catch FieldReader.Failure.timing {}
let single = try load("gap", .topFrame)!
var times = [Int]()
while let frame = try single.next() { times.append(frame["us"] as! Int) }
precondition(times == [0, 40000, 80000, 160000, 200000, 240000, 280000, 320000, 360000])
let task = VMAFJob()
task.cancel()
do {
    _ = try load("50-top", .topField, task: task)
    fatalError("Cancelled job accepted")
} catch VMAFJob.Failure.cancelled {}
print("PASS \(pictures) retained-field row checks and timestamps, TFF/BFF and overrides, second-field trim, progressive bypass, field gap refusal, frame gap preservation and cancellation")
