// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
let report = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let json = try JSONSerialization.jsonObject(with: report) as! [String:Any]
let original = json["alignment"] as! [String:Any]
let pairs = original["pairs"] as! [[Int]]
let n = original["testTape"] as! String
let step = n == "pan" ? 3 : 1
precondition(pairs.count == 120 / step)
let accepted = try VMAFJob.checkedReport(report)
precondition(!accepted.isEmpty)
func check(_ key: String, _ value: Any, valid: Bool = false, root: Bool = false) throws {
    var obj = json
    var map = original
    if root { obj[key] = value } else { map[key] = value; obj["alignment"] = map }
    let bytes = try JSONSerialization.data(withJSONObject: obj)
    precondition(((try? VMAFJob.checkedReport(bytes)) != nil) == valid, key)
}
try check("testTape", "unknown")
try check("testTape", NSNull())
try check("reference_count", 119)
try check("source_sha256", Array((json["source_sha256"] as! [String]).reversed()), root: true)
var clocks = original["times_us"] as! [[Int]]
clocks[1][51] += 6
try check("times_us", clocks)
var shifted = pairs
shifted[2][1] += 1
try check("pairs", shifted)
shifted[2] = []
try check("pairs", shifted)
try check("pairs", pairs.map { $0 + [0] })
print("PASS", n, pairs.count, "pairs and 8 negative controls")
