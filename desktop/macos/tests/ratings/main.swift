import Foundation

let support = URL(fileURLWithPath: CommandLine.arguments[2])
let db = support.appendingPathComponent("net.ensomnia.videobench.ratings/ratings.sqlite3")
let key = String(repeating: "a", count: 64)
let other = String(repeating: "b", count: 64)
let whole = #"{"type":"overall","score":3,"pair":null,"a":null,"b":null}"#
let located = #"{"type":"detail","score":5,"pair":16000,"a":0,"b":9007199254740991}"#
let batch = #"{"type":"sync","score":1,"pair":4,"a":2,"b":3,"batch":"\#(key)"}"#
func rows(_ row: String, _ count: Int = 1) -> String {
    "[" + Array(repeating: row, count: count).joined(separator: ",") + "]"
}

var sent = 0, finished = 0
func run(_ op: String, _ digest: String = key, state: String? = nil, expect: String? = nil,
         invalid: Bool = false, line: Int = #line) {
    var message = ["op":op, "sha256":digest]
    message["state"] = state
    guard let request = Ratings(message) else { fatalError("Unexpected request rejection at \(line)") }
    sent += 1
    let index = sent
    request.submit(support: support) { value, error in
        finished += 1
        precondition(finished == index, "Out-of-order reply at \(line)")
        if invalid { precondition(value == nil && error != nil, "Accepted invalid data at \(line)"); return }
        precondition(error == nil, "Unexpected error at \(line)")
        if let expect { precondition(value as? String == expect, "Incorrect data at \(line)") }
        else if op == "loadRatings" { precondition(value is NSNull, "Expected missing data at \(line)") }
        else { precondition(value as? Bool == true, "Missing acknowledgment at \(line)") }
    }
}

switch CommandLine.arguments[1] {
case "save":
    for bad in ["", key.uppercased(), key + "a", String(key.dropLast()), "../ratings.sqlite3"] {
        precondition(Ratings(["op":"loadRatings","sha256":bad]) == nil)
    }
    precondition(Ratings(["op":"saveRatings","sha256":key]) == nil)
    precondition(Ratings(["op":"clearRatings","sha256":key,"state":"[]"]) == nil)
    precondition(Ratings(["op":"loadRatings","sha256":key,"path":"anything"]) == nil)
    precondition(Ratings(["op":"saveRatings","sha256":key,"state":String(repeating:" ", count:32769)]) == nil)
    run("loadRatings")
    run("clearRatings")
    Ratings.drainOnQuit()
    precondition(!FileManager.default.fileExists(atPath:db.path))
    run("saveRatings", state: "[]")
    run("loadRatings", expect: "[]")
    for i in 1...16 {
        run("saveRatings", state: rows(whole, i))
        run("loadRatings", expect: rows(whole, i))
    }
    run("saveRatings", other, state: rows(batch, 128))
    run("saveRatings", state: rows(located))
    for bad in ["{}", rows(located, 129), rows(batch.replacingOccurrences(of:key, with:key.uppercased())),
                rows(whole.replacingOccurrences(of:"overall", with:"filename")),
                rows(whole.replacingOccurrences(of:"3", with:"true")),
                rows(whole.replacingOccurrences(of:"3", with:"0")),
                rows(whole.replacingOccurrences(of:"3", with:"6")),
                rows(whole.replacingOccurrences(of:"3", with:"3.5")),
                rows(whole.replacingOccurrences(of:"3", with:#"3,"score":5"#)),
                rows(whole.replacingOccurrences(of:"3", with:#"3,"name":"private""#)),
                rows(located.replacingOccurrences(of:"16000", with:"null")),
                rows(located.replacingOccurrences(of:"16000", with:"16001")),
                rows(located.replacingOccurrences(of:"16000", with:"0")),
                rows(located.replacingOccurrences(of:"9007199254740991", with:"9007199254740992")),
                rows(located.replacingOccurrences(of:"9007199254740991", with:"-1")),
                rows(located.replacingOccurrences(of:"9007199254740991", with:"null"))] {
        run("saveRatings", state: bad, invalid: true)
    }
    run("loadRatings", expect: rows(located))
    run("saveRatings", state: rows(whole))
case "reopen":
    run("loadRatings", expect: rows(whole))
    run("loadRatings", other, expect: rows(batch, 128))
    run("clearRatings")
    run("loadRatings")
    run("loadRatings", other, expect: rows(batch, 128))
case "verify":
    run("loadRatings")
    run("loadRatings", other, expect: rows(batch, 128))
    Ratings.drainOnQuit()
    let original = db.appendingPathExtension("copy")
    try FileManager.default.moveItem(at: db, to: original)
    try FileManager.default.createSymbolicLink(at: db, withDestinationURL: original)
    run("loadRatings", other, invalid: true)
    run("saveRatings", state: "[]", invalid: true)
    run("clearRatings", other, invalid: true)
default: fatalError("Expected save, reopen or verify")
}
Ratings.drainOnQuit()
DispatchQueue.main.async {
    precondition(finished == sent)
    print("Mac ratings \(CommandLine.arguments[1]) passed (\(finished) replies)")
    exit(0)
}
dispatchMain()
