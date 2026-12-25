// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

typealias Message = [String: Any]
let stamp = 1_764_081_234_567
let chunk = CameraTake.chunkSize
let root = URL(fileURLWithPath: CommandLine.arguments[3], isDirectory: true)

func start(_ size: Int, side: String = "a", kind: String = "camera") -> Message {
    ["op": "startTake", "size": size, "side": side, "kind": kind, "stamp": stamp]
}
func select(_ take: CameraTake, side: String = "a") -> Message {
    ["op": "select", "side": side, "source": "take", "token": take.token]
}
func packet(_ take: CameraTake, _ bytes: Data, _ offset: Int = 0) -> Message {
    ["op": "appendTake", "offset": offset, "token": take.token,
     "data": bytes.dropFirst(offset).prefix(chunk).base64EncodedString()]
}
func upload(_ take: CameraTake, _ bytes: Data) throws {
    for offset in stride(from: 0, to: bytes.count, by: chunk) {
        try take.append(packet(take, bytes, offset))
    }
}
func rejects(_ action: () throws -> Void) {
    do { try action(); fatalError("accepted invalid take") } catch {}
}
func staged() throws -> [String] {
    try FileManager.default.contentsOfDirectory(atPath: root.path)
        .filter { $0.hasPrefix("VideoBench-") }
}

func check(_ bytes: Data, side: String, kind: String) throws -> Pick {
    let take = CameraTake(start(bytes.count, side: side, kind: kind), in: root)!
    let request = select(take, side: side)
    precondition(UUID(uuidString: take.token) != nil && take.selected(request) == nil)
    try upload(take, bytes)
    precondition(take.selected(select(take, side: side == "a" ? "b" : "a")) == nil)
    for (key, value) in [("token", UUID().uuidString), ("source", "file"), ("path", "/unexpected")] {
        var invalid = request
        invalid[key] = value
        precondition(take.selected(invalid) == nil)
    }
    let pick = take.selected(request)!
    precondition(take.selected(request) == nil && pick.current)
    precondition(pick.label == "\(kind)-\(stamp).mp4" && pick.size == bytes.count)
    precondition(pick.matches(["name": pick.label, "size": bytes.count, "modified": Double(stamp)]))
    let actual = try Data(contentsOf: pick.url)
    precondition(actual == bytes)
    for (url, mode) in [(pick.url, 0o600), (pick.url.deletingLastPathComponent(), 0o700)] {
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        precondition(attributes[.posixPermissions] as? Int == mode)
    }
    return pick
}

func exercise() throws {
    let movie = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
    let fragments = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2]))
    precondition(movie.count > chunk && CameraTake.limit == 256 * 1024 * 1024 && chunk == 384 * 1024)
    precondition(CameraTake(start(CameraTake.limit)) != nil)
    let bad: [(String, Any)] = [("size", true), ("size", 35.5), ("size", 0), ("size", CameraTake.limit + 1),
        ("side", "c"), ("kind", "../camera"), ("stamp", "123"), ("stamp", 1), ("name", "file.mp4")]
    for (key, value) in bad {
        var msg = start(movie.count)
        msg[key] = value
        precondition(CameraTake(msg) == nil)
    }

    let old = try check(movie, side: "a", kind: "camera")
    let take = CameraTake(start(movie.count), in: root)!
    let first = packet(take, movie)
    for (key, value) in [("offset", false), ("offset", chunk), ("token", "wrong"), ("url", "unknown"),
                         ("data", "AQID"), ("data", String(repeating: "!", count: chunk / 3 * 4)),
                         ("data", Data(count: chunk + 1).base64EncodedString())] as [(String, Any)] {
        var bad = first
        bad[key] = value
        rejects { try take.append(bad) }
    }
    try take.append(first)
    precondition(take.selected(select(take)) == nil)
    rejects { try take.append(first) }
    var wrongBrand = movie
    wrongBrand.replaceSubrange(8..<12, with: "qt  ".utf8)
    let fake = Data([0, 0, 0, 16] + "ftypisom0000".utf8 + [0, 0, 0, 8] + "moov".utf8 + [0, 0, 0, 8] + "mdat".utf8)
    for bytes in [Data(repeating: 0, count: 32), Data(movie.dropLast()), Data(movie.prefix(64)),
                  Data("0000ftypisom0000".utf8), wrongBrand, fake] {
        let broken = CameraTake(start(bytes.count), in: root)!
        rejects { try upload(broken, bytes) }
        precondition(broken.selected(select(broken)) == nil && old.current)
    }
    let new = try check(fragments, side: "b", kind: "screen")
    precondition(new.current && old.current && new.identity != old.identity)
    // Use only this process's freshly created synthetic take.
    let before = Set(try staged())
    let changed = CameraTake(start(movie.count), in: root)!
    try upload(changed, movie)
    let folders = Set(try staged()).subtracting(before)
    precondition(folders.count == 1)
    let file = root.appendingPathComponent(folders.first!)
        .appendingPathComponent("camera-\(stamp).mp4")
    let handle = try FileHandle(forWritingTo: file)
    try handle.truncate(atOffset: 0)
    try handle.close()
    precondition(changed.selected(select(changed)) == nil && old.current && new.current)
}

precondition(root.lastPathComponent == "staging")
do {
    try autoreleasepool { try exercise() }
    let leftovers = try staged()
    precondition(leftovers.isEmpty)
    // Shutdown must clean the process session even with a retained grant.
    let movie = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
    let take = CameraTake(start(movie.count))!
    try upload(take, movie)
    let grant = take.selected(select(take))!
    precondition(grant.current)
    CameraTake.drainOnQuit()
    precondition(!grant.current)
    print("PASS camera/screen MP4 imports, bounds, rejected chunks, one-use grants, lifetime and cleanup")
} catch {
    print("FAIL camera take: \(error)")
    exit(1)
}
