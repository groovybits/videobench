// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the normal MP4 picker and A folder writer with generated media only.
import Foundation

func deliver() throws {
    let args = CommandLine.arguments
    let player = try Data(contentsOf: URL(fileURLWithPath: args[1]))
    guard let source = Pick(URL(fileURLWithPath: args[2])) else { throw DeliveryEncode.Failure.master }
    let selected = try DeliveryEncode.preparePicker(source, task: VMAFJob())
    guard !selected.isPreviewProxy, selected.source.identity == source.identity else {
        throw DeliveryEncode.Failure.master
    }
    let plan = try DeliveryEncode(settings: [
        "container": "mp4", "codec": "h264", "profile": "high", "pixel": "yuv420p",
        "size": "source", "fps": args[4], "scan": "progressive", "speed": "fast",
        "mode": "crf", "crf": "22", "gop": "30", "bframes": "0", "audio": "aac",
        "audioIndex": "1", "audioRate": "192", "audioHz": "48000", "channels": "2"
    ], player: player)
    let parent = URL(fileURLWithPath: args[3], isDirectory: true)
    let stage = try plan.run(master: selected.source, parent: parent, task: VMAFJob())
    let receipt = try stage.publish()
    guard receipt["file"] as? String == "output.mp4", receipt["files"] as? Int == 1,
          source.current else { throw DeliveryEncode.Failure.output }
}

do {
    try deliver()
} catch {
    FileHandle.standardError.write(Data("Delivery error \(error). \(DeliveryEncode.Failure.message(error))\n".utf8))
    exit(1)
}
