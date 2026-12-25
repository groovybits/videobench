// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

func frames24(_ count: Int) -> [Int] {
    (0..<count).map { ($0 * 1_000_000 + 12) / 24 }
}

let tools = try VMAFJob.Tools.installed()
if CommandLine.arguments[1] == "--direct" {
    let folder = URL(fileURLWithPath:CommandLine.arguments[2])
    let a=folder.appendingPathComponent("A.mp4"), b=folder.appendingPathComponent("B.mp4")
    func read(_ settings: Data?) throws -> NSDictionary {
        let text = try VMAFJob().score(a,b,tools:tools,settings:settings)
        return try JSONSerialization.jsonObject(with:Data(text.utf8)) as! NSDictionary
    }
    let direct = try read(nil), app = try read(Data("{}".utf8))
    let plan = app["working"] as! [String:Any]
    precondition(plan["kernel"] as? String == "identity")
    for key in ["version","models","frames","source_sha256"] {
        precondition((direct[key] as! NSObject).isEqual(app[key]))
    }
    var alignment = app["alignment"] as! [String:Any]
    let times = alignment.removeValue(forKey:"times_us") as! [[Int]]
    precondition(times == [frames24(12),frames24(11)])
    precondition((direct["alignment"] as! NSDictionary).isEqual(alignment))
    let decks = plan["decks"] as! [[String:Any]]
    precondition(decks.compactMap { $0["origin_us"] as? Int } == [0,0])
    let pairs = alignment["pairs"] as! [[Int]]
    precondition(pairs.count == 11 && pairs.enumerated().allSatisfy { i,row in
        row[1] == i && row[0] == i + (i >= 5 ? 1 : 0)
    })
    print("PASS 11/11 direct CLI pairs including one omitted source picture. Models, digests and scores unchanged.")
    exit(0)
}
if CommandLine.arguments[1] == "--phone" {
    let folder = URL(fileURLWithPath: CommandLine.arguments[2])
    func read(_ name: String) throws -> [String: Any] {
        let raw = try VMAFJob().score(folder.appendingPathComponent(name), folder.appendingPathComponent("upright.mp4"),
                                      tools: tools, settings: Data("{}".utf8))
        return try JSONSerialization.jsonObject(with: Data(raw.utf8)) as! [String: Any]
    }
    var report = try read("phone.mov")
    let plan = report["working"] as! [String:Any]
    let pairs = (report["alignment"] as! [String:Any])["pairs"] as! [[Int]]
    precondition(plan["sources"] as? [[Int]] == [[3840,2160],[1080,1920]])
    precondition(plan["target"] as? [Int] == [1080,1920] && plan["rotation"] as? [Int] == [90,0])
    precondition(plan["fit_hd"] as? Bool == true && plan["scaled_for_budget"] as? Bool == false)
    precondition(plan["diagnostic"] as? String == "hlg-code-values" && plan["scoring_format"] as? String == "yuv420p10le")
    precondition(!pairs.isEmpty && pairs.allSatisfy { $0[0] == $0[1] && $0[2] == 0 })
    print("PASS UHD HEVC MOV to portrait AVC · 10-bit HLG code values ·", pairs.count, "/ 8 exact pairs")
    for key in ["rotation","target"] {
        var altered = plan
        altered[key] = key == "target" ? [2160,3840] : [45,0]
        report["working"] = altered
        let bytes = try JSONSerialization.data(withJSONObject: report)
        precondition((try? VMAFJob.checkedReport(bytes)) == nil)
    }
    for file in ["tilted.mov","reflected.mov"] {
        do {
            _ = try read(file)
            fatalError("Invalid display transform accepted")
        } catch VMAFJob.Failure.rotation(.reference) {}
    }
    print("PASS rejected mirrored, 45-degree and out-of-bounds geometry")
    exit(0)
}
if CommandLine.arguments[1] == "--formats" {
    let folder = URL(fileURLWithPath: CommandLine.arguments[2])
    let consent = Data(#"{"assume709":true}"#.utf8)
    let progress = VMAFJob()
    let step = folder.appendingPathComponent("phase")
    for (text, expected) in [("/foreign/path", "starting"), ("matching", "matching"),
                             ("scoring plus other text", "matching"), ("precision-b", "precision-b")] {
        try Data(text.utf8).write(to: step)
        try progress.invoke(["/usr/bin/true"], [], folder, phaseFile: step)
        precondition(progress.phase == expected)
    }
    print("PASS native progress exposes only fixed phases")
    func read(_ a: String, _ b: String) throws -> [String: Any] {
        let task = VMAFJob()
        let json = try task.score(folder.appendingPathComponent(a), folder.appendingPathComponent(b),
                                  tools: tools, settings: consent)
        precondition(task.phase == "verifying")
        precondition(!json.contains(folder.path))
        return try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
    }
    let inputs = [
        ("master.mp4","prores.mov","yuv422p10le"), ("prores.mov","master.mp4","yuv422p10le"),
        ("master.mp4","hevc.mov","yuv420p10le"), ("master.mp4","4444.mov","yuv444p12le"),
        ("master.mp4","ffv1.mkv","yuv444p10le"), ("master.mp4","vp9.webm","yuv420p"),
        ("master.mp4","mpeg4.avi","yuv420p"), ("master.mp4","ffv1.nut","yuv422p10le")
    ]
    for (first, second, expected) in inputs {
        let json = try read(first,second)
        let plan = json["working"] as! [String:Any]
        let pairs = (json["alignment"] as! [String:Any])["pairs"] as! [[Int]]
        let deckInfo = plan["decks"] as! [[String:Any]]
        precondition(plan["matching_format"] as? String == "yuv420p")
        precondition(plan["scoring_format"] as? String == expected)
        precondition(plan["target"] as? [Int] == (first=="master.mp4" ? [640,360] : [320,180]))
        precondition(deckInfo.count == 2 && deckInfo.allSatisfy { $0["codec"] != nil && $0["format"] != nil })
        precondition(pairs.count == 8 && pairs.enumerated().allSatisfy { n,pair in pair[0] == n && pair[1] == n })
        print("PASS",first,second,expected,pairs.count,"pairs")
    }
    let hlg = try read("hlg.mov","hlg.mp4")
    let plan = hlg["working"] as! [String:Any]
    precondition(plan["diagnostic"] as? String == "hlg-code-values")
    precondition(plan["scoring_format"] as? String == "yuv420p10le")
    precondition(plan["assumed709"] as? [Bool] == [false, false])
    precondition((hlg["frames"] as? [[String:Any]])?.count == 8)
    let alignment = hlg["alignment"] as! [String:Any]
    precondition(alignment["times_us"] as? [[Int]] == [
        [0,16667,35000,51667,70000,86667,105000,121667],
        [0,16667,33333,50000,66667,83333,100000,116667]
    ])
    print("PASS variable-rate and 60 fps 10-bit HEVC MOV and AVC MP4 HLG base-layer code-value diagnostic")
    do {
        _ = try read("master.mp4","hlg.mov")
        fatalError("Mixed SDR and HLG")
    } catch VMAFJob.Failure.color(.candidate) {}
    do {
        _ = try read("master.mp4","hdr.mov")
        fatalError("Accepted PQ transfer")
    } catch VMAFJob.Failure.color(.candidate) {}
    do {
        _ = try read("list.mov","master.mp4")
        fatalError("Accepted a renamed file list")
    } catch VMAFJob.Failure.format(.reference) {}
    do {
        _ = try read("dual.mkv","master.mp4")
        fatalError("Selected a track from a multi-video recording")
    } catch VMAFJob.Failure.track(.reference) {}
    print("PASS rejected PQ, mixed transfers, mislabeled playlist and ambiguous video tracks")
    exit(0)
}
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
    precondition(alignment["times_us"] as? [[Int]] == [frames24(72),frames24(71)])
}
var malformed = parsed
malformed.removeValue(forKey: "working")
let bytes = try JSONSerialization.data(withJSONObject: malformed)
precondition((try? VMAFJob.checkedReport(bytes)) == nil)
print("PASS native 640×360 vs 320×180 ·", pairs.count, "/", count, "verified reference positions · dropped frame", gap)
