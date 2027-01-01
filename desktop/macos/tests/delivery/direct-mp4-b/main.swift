// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let codec = CommandLine.arguments[2]
let player = try Data(contentsOf: URL(fileURLWithPath: "../../lab/videobench/bench.js"))
guard let source = Pick(root.appendingPathComponent("source.mov")) else {
    throw DeliveryEncode.Failure.master
}
let settings = [
    "container": "mp4", "codec": codec, "pixel": "yuv420p", "size": "960x540",
    "fps": "24", "speed": "ultrafast", "mode": "crf", "crf": "1",
    "audio": "aac", "channels": "2", "audioHz": "48000", "audioRate": "128"
]
let plan = try DeliveryEncode(settings: settings, player: player)
let stamp: [String: Any] = ["name": source.url.lastPathComponent, "size": source.size,
                            "modified": Int(source.modified.timeIntervalSince1970 * 1000)]
let encode: [String: Any] = ["op": "encodeDeliveryToB", "settings": settings, "source": stamp]
let generation = UUID()
let decks = ["b": source]
guard let grant = DeliveryEncode.FolderB(encode, decks: decks, generation: generation) else {
    fatalError("Original B was refused")
}
precondition(grant.current(decks, generation: generation))
precondition(!grant.current(decks, generation: UUID()))
precondition(DeliveryEncode.FolderB(encode, decks: ["a": source], generation: generation) == nil)
let savedReview = Pick(source.url, label: "MPEG-2 (H.264 review).mp4")!
let reviewGrant = DeliveryEncode.FolderB(encode, decks: ["b": savedReview], generation: generation)!
do {
    _ = try reviewGrant.prepareMovieReview(plan, task: VMAFJob())
    fatalError("Accepted an MPEG-2 playback copy")
} catch DeliveryEncode.Failure.master {}
let cancelled = VMAFJob()
cancelled.cancel()
do {
    _ = try grant.prepareMovieReview(plan, task: cancelled)
    fatalError("Prepared a cancelled review")
} catch VMAFJob.Failure.cancelled {}

let (proposal, payload) = try grant.prepareMovieReview(plan, task: VMAFJob())
precondition(payload["handoff"] as? String == proposal.token)
precondition(proposal.handoffURL(part: "movie", source: source) == proposal.file.url)
precondition(proposal.handoffURL(part: "movie", source: nil) == nil)
var request = payload.filter { ["name", "modified", "size"].contains($0.key) }
request["op"] = "select"
request["source"] = "delivery"
request["side"] = "b"
let wire = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: request)) as! [String: Any]
guard let selected = proposal.selected(wire, source: source) else { fatalError("B selection failed") }
precondition(Pick.canRetainForDelivery([source], at: 0, before: stamp, replacingWith: wire))
precondition(Pick.restored([source, selected], at: 0, for: stamp)?.pick.identity == source.identity)
guard selected.size > 48 * 1024 * 1024 else { fatalError("B only wrote \(selected.size) bytes") }
try FileManager.default.copyItem(at: selected.url, to: root.appendingPathComponent(codec + ".mp4"))
