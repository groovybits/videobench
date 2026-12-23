// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let tools = try VMAFJob.Tools.installed()
let a = URL(fileURLWithPath: CommandLine.arguments[1])
let b = URL(fileURLWithPath: CommandLine.arguments[2])
let gap = CommandLine.arguments[3] == "gap"
let declared = Data(#"{"assume709":true}"#.utf8)
if gap {
    do {
        _ = try VMAFJob().score(a, b, tools: tools, settings: Data("{}".utf8))
        fatalError("Scored untagged inputs without confirmation")
    } catch VMAFJob.Failure.untagged(.reference) {}
    let task = VMAFJob()
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.15) { task.cancel() }
    do {
        _ = try task.score(a, b, tools: tools, settings: declared)
        fatalError("Score succeeded despite cancellation")
    } catch VMAFJob.Failure.cancelled {}
}
let json = try VMAFJob().score(a, b, tools: tools, settings: declared)
precondition(!json.contains(a.path) && !json.contains(b.path))
let parsed = try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
let plan = parsed["working"] as! [String: Any]
precondition(plan["target"] as? [Int] == [640, 360])
precondition(plan["sources"] as? [[Int]] == [[640, 360], [320, 180]])
precondition(plan["assumed709"] as? [Bool] == [true, true])
let alignment = parsed["alignment"] as! [String: Any]
let pairs = alignment["pairs"] as! [[Int]]
let count = alignment["reference_count"] as! Int
precondition(alignment["candidate_count"] as? Int == count - (gap ? 1 : 0))
precondition(count > 64 && !pairs.isEmpty)
for pair in pairs {
    let expected = pair[1] + ((gap && pair[1] >= 25) ? 1 : 0)
    precondition(pair[0] == expected)
}
if gap {
    precondition(count == 72 && pairs.contains(where: { $0[0] < 25 }) && pairs.contains(where: { $0[0] > 25 }))
}
var malformed = parsed
malformed.removeValue(forKey: "working")
let bytes = try JSONSerialization.data(withJSONObject: malformed)
precondition((try? VMAFJob.checkedReport(bytes)) == nil)
print("PASS native 640×360 vs 320×180 ·", pairs.count, "/", count, "verified reference positions · dropped frame", gap)
