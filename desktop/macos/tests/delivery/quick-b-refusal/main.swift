// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let input = root.appendingPathComponent("source.mp4")
let bytes = try Data(contentsOf: input)
let source = Pick(input)!
let take = CameraTake(["op":"startTake", "side":"b", "kind":"camera",
                       "stamp":1_700_000_000_000, "size":bytes.count], in: root)!
for offset in stride(from: 0, to: bytes.count, by: CameraTake.chunkSize) {
    let chunk = bytes.subdata(in: offset..<min(offset + CameraTake.chunkSize, bytes.count))
    try take.append(["op":"appendTake", "token":take.token, "offset":offset,
                     "data":chunk.base64EncodedString()])
}
guard let b = take.selected(["op":"select", "source":"take", "side":"b", "token":take.token])
else { fatalError("Stored B take was not selected") }
let decks = ["b":b]
let beforeTake = try Data(contentsOf: b.url)
precondition(beforeTake == bytes && b.identity != source.identity)

// The actual Quick Encode entry point refuses an empty recipe before launching
// a worker. The selected B's source is the master, as in CaptureBridge.
let batch = try QuickEncodes()
do {
    _ = try batch.run(master: decks["b"]!.source, settings: Data(), directory: root, task: VMAFJob())
    fatalError("Accepted an empty recipe")
} catch VMAFJob.Failure.invalid {}
precondition(batch.files.isEmpty)
precondition(decks["b"]?.identity == b.identity && decks["b"]?.source.identity == b.source.identity)
precondition(b.current && source.current)
let afterTake = try Data(contentsOf: b.url)
let afterSource = try Data(contentsOf: source.url)
precondition(afterTake == beforeTake && afterSource == bytes)
print("PASS B-only Quick Encode refusal preserves stored take, selected source and input bytes")
