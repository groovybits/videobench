// SPDX-License-Identifier: LGPL-2.1-or-later
// Compiled with the app sources and the test-only CaptureBridge extension.
import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let fm = FileManager.default
let aURL = root.appendingPathComponent("a.mp4")
let bURL = root.appendingPathComponent("b.mp4")
let extraURL = root.appendingPathComponent("extra.mp4")
try Data(repeating: 1, count: 2048).write(to: aURL)
try Data(repeating: 2, count: 2048).write(to: bURL)
try Data(repeating: 3, count: 2048).write(to: extraURL)
let a = Pick(aURL)!, b = Pick(bURL)!, extra = Pick(extraURL)!
let settings = Tape.Settings(sides:["a","b"], startMs:[0,0], lengthMs:nil, preview:nil)
let folder = try Tape.save(settings, files:["a":a,"b":b], inside:root, progress:Progress(totalUnitCount:0))
let opened = try Tape.reopen(folder, progress:Progress(totalUnitCount:0))
let capture = CaptureBridge()
precondition(capture.stageLiveIntervalB(b))
let stamp: [String:Any] = ["name":b.url.lastPathComponent, "size":b.size,
    "modified":floor(b.modified.timeIntervalSince1970) * 1000, "prior":[], "active":0]
precondition(capture.selectLiveIntervalB(stamp) as? Bool == true)
let take = CameraTake(["op":"startTake", "side":"a", "kind":"camera",
                       "stamp":1_700_000_000_000, "size":2048], in:root)!
let empty = CaptureBridge()
precondition(!empty.prepareTape(opened, playback:opened.picks + [extra]))
precondition(empty.prepareTape(opened, playback:opened.picks))
let recording = CaptureBridge()
recording.testSetTake(take)
precondition(!recording.prepareTape(opened, playback:opened.picks))
precondition(recording.testTakeIs(take))
capture.testSetTake(take)
// A surplus B and a changed saved file must both be refused without disturbing
// either the in-progress recording or the already selected B.
precondition(!capture.prepareTape(opened, playback:opened.picks + [extra]))
precondition(capture.testTakeIs(take))
precondition(capture.tapeFiles?["b"]?.isCurrentTake(b) == true)
try Data(repeating: 4, count: 4096).write(to:opened.picks[1].url)
precondition(!CaptureBridge().prepareTape(opened, playback:opened.picks))
precondition(!capture.prepareTape(opened, playback:opened.picks))
precondition(capture.testTakeIs(take))
precondition(capture.tapeFiles?["b"]?.isCurrentTake(b) == true)
print("PASS failed tape restore preserves recording and B selection")
