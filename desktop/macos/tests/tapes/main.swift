import Foundation

// Run "save" then "reopen" as separate processes in a new temporary directory.
let args = CommandLine.arguments
guard args.count == 3 else { exit(2) }
let root = URL(fileURLWithPath: args[2], isDirectory: true).resolvingSymlinksInPath()
let fm = FileManager.default
func check(_ good: Bool, _ label: String) {
    if !good { print("FAIL", label); exit(1) }
}
func expectRefusal(_ label: String, _ operation: () throws -> Void) {
    do { try operation(); check(false, label) } catch {}
}
func progress() -> Progress { Progress(totalUnitCount: 0) }
func names(_ url: URL) throws -> [String] { try fm.contentsOfDirectory(atPath: url.path).sorted() }
let a = root.appendingPathComponent("Original.mp4")
let b = root.appendingPathComponent("Second.mov")
let library = root.appendingPathComponent("Library")
let bytes = Data(repeating: 19, count: 1081344)
let other = Data(repeating: 81, count: 31789)
let settings = Tape.Settings(sides: ["a","b"], startMs: [500,750], lengthMs: 1250, preview:
    .init(timesUs: [[500000,600000],[750000]], pairs: [[0,0]], skipped: [false,true],
          partial: [false,true], truncated: [true,true], seek: false))

func save() throws {
    try fm.createDirectory(at: library, withIntermediateDirectories: false)
    try bytes.write(to:a, options: .withoutOverwriting)
    try other.write(to:b, options: .withoutOverwriting)
    let sources = ["a": Pick(a)!, "b": Pick(b)!]
    let p = progress()
    let tape = try Tape.save(settings, files: sources, inside: library, progress: p)
    check(p.completedUnitCount == bytes.count + other.count, "all bytes")
    let before = try names(library)
    check(before == [tape.lastPathComponent], "one tape")
    let cancelled = progress()
    cancelled.cancel()
    expectRefusal("cancel") { _ = try Tape.save(settings, files:sources, inside:library, progress:cancelled) }
    expectRefusal("capacity") { _ = try Tape.save(settings, files:sources, inside:library, progress:progress(), available:1) }
    let midCopy = progress()
    let observer = midCopy.observe(\.completedUnitCount, options: [.new]) { p, _ in
        if p.completedUnitCount > 0 { p.cancel() }
    }
    expectRefusal("cancel during write") {
        _ = try Tape.save(settings,files:sources,inside:library,progress:midCopy)
    }
    observer.invalidate()
    check(midCopy.isCancelled && midCopy.completedUnitCount < bytes.count, "cancelled after first chunk")
    let wrong = Tape.Settings(sides:["a","b"], startMs:[0,-1], lengthMs:nil, preview:nil)
    expectRefusal("invalid cue") { _ = try Tape.save(wrong, files:sources, inside:library, progress:progress()) }
    // Make B stale. This fails after the first file has already been staged.
    try Data(repeating: 79, count: other.count).write(to:b, options:.atomic)
    expectRefusal("replacement") { _ = try Tape.save(settings, files:sources, inside:library, progress:progress()) }
    check(try names(library) == before, "failed writes left no stage or replacement")
    try fm.removeItem(at:a)
    try fm.removeItem(at:b)
    print("PASS two-deck save, capacity, cancellation, bad cue, changed B, rollback")
}
func reopen() throws {
    let children = try names(library)
    check(children.count == 1, "one saved tape")
    let tape = library.appendingPathComponent(children[0])
    let restored = try Tape.reopen(tape, progress:progress())
    check(restored.picks.map(\.label) == ["Original.mp4","Second.mov"], "labels")
    let saved = restored.manifest.settings
    check(saved.startMs == [500,750] && saved.lengthMs == 1250, "time range")
    check(saved.preview?.skipped == [false,true] && saved.preview?.partial == [false,true] &&
          saved.preview?.pairs == [[0,0]] && saved.preview?.timesUs[0] == [500000,600000], "preview")
    let left = restored.picks[0].url, right = restored.picks[1].url
    check(try Data(contentsOf:left) == bytes, "A")
    check(try Data(contentsOf:right) == other, "B")
    let meta = tape.appendingPathComponent("Tape.json")
    let data = try Data(contentsOf:meta)
    check(!String(decoding:data,as:UTF8.self).contains(root.path), "no paths")
    func refuse(_ why: String) {
        expectRefusal(why) { _ = try Tape.reopen(tape, progress:progress()) }
    }
    try Data(repeating: 90, count: other.count).write(to:right, options:.atomic)
    refuse("equal size change")
    try fm.removeItem(at:right)
    refuse("missing B")
    try other.write(to:b)
    try fm.createSymbolicLink(at:right,withDestinationURL:b)
    refuse("symbolic link")
    try fm.removeItem(at:right)
    try fm.linkItem(at:b,to:right)
    refuse("linked file")
    try fm.removeItem(at:right)
    try other.write(to:right)
    try Data(repeating: 1, count:Tape.manifestLimit+1).write(to:meta)
    refuse("oversize manifest")
    try Data("{}".utf8).write(to:meta)
    refuse("invalid manifest")
    try data.write(to:meta)
    _ = try Tape.reopen(tape, progress:progress())
    let solo = Tape.Settings(sides:["b"],startMs:[0,1000],lengthMs:nil,preview:nil)
    let second = try Tape.save(solo, files:["b":Pick(b)!],inside:library,progress:progress())
    check(try Tape.reopen(second,progress:progress()).picks.count == 1, "single B")
    try fm.removeItem(at:second)
    try fm.removeItem(at:tape)
    check(try names(library).isEmpty, "removed")
    check(try Data(contentsOf:b) == other, "independent media")
    print("PASS separate process, source removal, cues, preview warnings, digest, link guards, invalid manifests, single B and delete")
}
do {
    if args[1] == "save" { try save() }
    else if args[1] == "reopen" { try reopen() }
    else { exit(2) }
} catch { print("FAIL",error); exit(1) }
