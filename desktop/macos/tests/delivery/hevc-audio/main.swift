// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the shipping recipe and local folder writer without opening a deck.
import Foundation

func deliver() throws {
    let args = CommandLine.arguments
    let player = try Data(contentsOf: URL(fileURLWithPath: args[1]))
    guard let source = Pick(URL(fileURLWithPath: args[2])) else { throw DeliveryEncode.Failure.master }
    let parent = URL(fileURLWithPath: args[3], isDirectory: true)
    let plan = try DeliveryEncode(settings: [
        "container":"hls", "codec":"hevc", "pixel":"yuv420p", "size":"320x180", "speed":"veryfast",
        "fps":"24", "segment":"1", "gop":"24", "bitrate":"500", "audio":"aac",
        "audioIndex":args[4], "audioRate":"192", "channels":"2", "audioHz":"48000"
    ], player: player)
    let stage = try plan.run(master: source, parent: parent, task: VMAFJob())
    let receipt = try stage.publish()
    guard receipt["file"] as? String == "output.m3u8", receipt["files"] as? Int == 8,
          source.current else { throw DeliveryEncode.Failure.output }
}

do {
    try deliver()
} catch {
    FileHandle.standardError.write(Data("Delivery error \(error). \(DeliveryEncode.Failure.message(error))\n".utf8))
    exit(1)
}
