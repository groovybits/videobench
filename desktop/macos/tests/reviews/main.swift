// Compile with SelectedFile, Tape, TapePair and QueueReview. Run "save" then
// "reopen" as separate processes with the same generated four-track export
// and a fresh test directory. Only disposable copies are changed here.
import Foundation
import CryptoKit

func check(_ valid: @autoclosure () throws -> Bool, _ line: UInt = #line) rethrows {
    let ok = try valid()
    precondition(ok, "Review check failed at line \(line)")
}
func reject(_ action: () throws -> Void, _ line: UInt = #line) {
    do { try action(); preconditionFailure("Unexpected acceptance at line \(line)") }
    catch {}
}

let args = CommandLine.arguments
precondition(args.count == 4 && ["save", "reopen"].contains(args[1]))
let fm = FileManager.default
let source = URL(fileURLWithPath: args[2], isDirectory: true)
let scratch = URL(fileURLWithPath: args[3], isDirectory: true)
let copy = scratch.appendingPathComponent("scratch-tape")
let support = scratch.appendingPathComponent("private-support")
if args[1] == "save" {
    try fm.createDirectory(at: support, withIntermediateDirectories: false)
    try fm.copyItem(at: source, to: copy)
}
let tape = try Tape.reopen(copy, progress: Progress(totalUnitCount: 0))
let grant = Tape.ReviewGrant(tape)!
let variants = tape.grants!.variants
check(variants.count == 4)
let key = SHA256.hash(data: try Data(contentsOf: copy.appendingPathComponent("Queue.json")))
    .map { String(format: "%02x", $0) }.joined()
let decks = ["a": tape.picks[0], "b": variants[2]]
check(grant.slot(key, decks: decks, variants: variants) == 2)
check(grant.slot(String(repeating: "a", count: 64), decks: decks, variants: variants) == nil)
check(grant.slot(key, decks: ["a": tape.picks[0]], variants: variants) == nil)
check(grant.slot(key, decks: ["a": variants[0], "b": variants[2]], variants: variants) == nil)
check(grant.slot(key, decks: decks, variants: Array(variants.reversed())) == nil)
var plain = tape
plain.queue = nil
check(Tape.ReviewGrant(plain) == nil)
// A plausible digest from another receipt must not grant access, even if
// the state and requested key agree with one another.
let other = String(repeating: "0", count: 64)
plain.queue = Tape.WorkerReview(tracks: tape.queue!.tracks, recipe: tape.queue!.recipe, queue_sha256: other)
let different = Tape.ReviewGrant(plain)!
reject { _ = try different.perform(.load, slot: 0, support: support) }
let idle = #"{"cueMs":0,"report":null}"#
let state = """
{"schema":"videobench.queue-review.v1","sha256":"\(key)","active":2,"startMs":1000,"lengthMs":null,
 "split":75,"tracks":[\(idle),\(idle),{"cueMs":10,"report":{"timesUs":[[1000000,1100000],[10000,20000]],
 "pairs":[[0,0,3,0.125],[1,1,0,0]],"position":1,"skipped":[true,false],"truncated":[false,false],
 "seek":false}},\(idle)],"history":[[2,2,1800000000000]]}
"""
@discardableResult
func run(_ action: Tape.ReviewGrant.Action, _ index: Int = 2) throws -> String? {
    try grant.perform(action, slot: index, support: support)
}
if args[1] == "save" {
    try check(run(.load) == nil)
    let gap = state.replacingOccurrences(of: "1000000,1100000", with: "1000000,1100000,1200000")
        .replacingOccurrences(of: #""position":1"#, with: #""position":1,"gapStep":2"#)
    try run(.save(gap))
    try check(run(.load) == gap)
    reject { try run(.save(gap.replacingOccurrences(of: #""gapStep":2"#, with: #""gapStep":5"#))) }
    let measurement = #""measurement":{"slot":2,"ratings":[{"type":"detail","score":4,"pair":2}]},"#
    let rated = state.replacingOccurrences(of:#""cueMs":10"#,with:measurement + #""cueMs":10"#)
    try run(.save(rated))
    try check(run(.load) == rated)
    for (from,to) in [(#""slot":2"#,#""slot":1"#),(#""pair":2"#,#""pair":3"#),
                      (#""score":4"#,#""score":5,"score":4"#),(#""score":4"#,#""score":4,"extra":1"#)] {
        reject { try run(.save(rated.replacingOccurrences(of:from,with:to))) }
    }
    try run(.save(state))
    for (from, to) in [(key, "unverified"), ("0.125", "65026"), ("1,1,0,0", "0,1,0,0"),
                       ("1,1,0,0", "1,2,0,0"), ("1100000", "1000000"), ("10000,20000", "0,-1"),
                       ("true,false", "1,false"), (#""active":2"#, #""active":true"#),
                       ("1000000,1100000", ""), (#""position":1"#, #""position":2"#),
                       (#""split":75"#, #""path":"private","split":75"#),
                       (#""split":75"#, #""split":99,"split":75"#), ("2,2,18", "2,16001,18")] {
        reject { try run(.save(state.replacingOccurrences(of: from, with: to))) }
    }
    reject { try run(.save(state), 0) }
    reject { _ = try different.perform(.save(state.replacingOccurrences(of: key, with: other)), slot: 2, support: support) }
    reject { try run(.save(String(repeating: " ", count: 9 * 1024 * 1024) + state)) }
    try check(run(.load) == state)
    print("Saved verified review. Invalid keys, changed active slot, extra fields and malformed measurements refused.")
} else {
    // Initial reopen uses VB01 before the UI restores the user's VB03.
    try check(run(.load, 0) == state)
    let dir = support.appendingPathComponent("net.ensomnia.videobench.reviews")
    let file = dir.appendingPathComponent(key + ".json")
    let target = scratch.appendingPathComponent("sentinel")
    try Data("untouched".utf8).write(to: target, options: .withoutOverwriting)
    try run(.clear)
    try check(run(.load) == nil)
    try run(.clear)
    try fm.createSymbolicLink(at: file, withDestinationURL: target)
    reject { try run(.load) }
    reject { try run(.save(state)) }
    reject { try run(.clear) }
    try fm.removeItem(at: file)
    try check(Data(contentsOf: target) == Data("untouched".utf8))
    try run(.save(state))
    try Data("{}".utf8).write(to: file)
    reject { try run(.load) }
    try run(.save(state))
    try check(run(.load) == state)
    let original = try fm.contentsOfDirectory(atPath: source.path).sorted()
    try check(fm.contentsOfDirectory(atPath: copy.path).sorted() == original)
    for name in original {
        try check(Data(contentsOf: copy.appendingPathComponent(name)) == Data(contentsOf: source.appendingPathComponent(name)))
    }
    try Data([0]).write(to: copy.appendingPathComponent("VB04.mp4"), options: .atomic)
    reject { try run(.load) }
    reject { try run(.save(state)) }
    reject { try run(.clear) }
    print("Restored across processes. Verified clear, link refusal, corrupt-state rejection, stale grant and unchanged tape.")
}
