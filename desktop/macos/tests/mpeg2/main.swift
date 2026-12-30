// Use the folder writer and the player's real settings parser, without opening a deck.
import Foundation

func deliver() throws {
    let args = CommandLine.arguments
    let player = try Data(contentsOf: URL(fileURLWithPath: args[1]))
    guard let master = Pick(URL(fileURLWithPath: args[2])) else { throw DeliveryEncode.Failure.master }
    let parent = URL(fileURLWithPath: args[3], isDirectory: true)
    let settings = try JSONDecoder().decode([String:String].self, from: Data(args[4].utf8))
    let plan = try DeliveryEncode(settings: settings, player: player)
    guard plan.file == "output.ts" else { throw DeliveryEncode.Failure.settings }
    let stage = try plan.run(master: master, parent: parent, task: VMAFJob())
    let receipt = try stage.publish()
    guard let name = receipt["folder"] as? String, receipt["files"] as? Int == 1,
          receipt["file"] as? String == plan.file, master.current else {
        throw DeliveryEncode.Failure.output
    }
    // SavedTransport handles progressive outputs. Probe all six files independently.
    let file = parent.appendingPathComponent(name).appendingPathComponent(plan.file)
    if settings["scan"] == "progressive" {
        guard let route = DeliveryEncode.SavedTransport(plan), let pick = Pick(file),
              try route.verify(pick, task: VMAFJob()) else { throw DeliveryEncode.Failure.output }
    }
}

do {
    try deliver()
} catch {
    FileHandle.standardError.write(Data("Delivery error \(error). \(DeliveryEncode.Failure.message(error))\n".utf8))
    exit(1)
}
