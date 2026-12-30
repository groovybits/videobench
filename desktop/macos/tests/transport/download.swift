import Foundation

// Exercise an exclusive copy while retaining the staged object across
// dismissal. Only the harness selects the temporary output directory.
@main struct DownloadChecks {
    static func main() throws {
        let files = FileManager.default
        let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let movie = dir.appendingPathComponent("other.mp4")
        let original = dir.appendingPathComponent("recording.ts")
        let folder = dir.appendingPathComponent("copies", isDirectory: true)
        try files.createDirectory(at: folder, withIntermediateDirectories: false)
        let target = folder.appendingPathComponent(original.lastPathComponent)
        let part = try Data(contentsOf: dir.appendingPathComponent("deck.ts"))
        var full = part
        while full.count <= 2 * TransportRecording.chunkSize { full.append(part) }
        try full.write(to: original, options: .withoutOverwriting)

        func makeSelection() -> Pick {
            let recording = TransportRecording(Pick(original)!, program: 101, pid: 256, fromPicker: true)
            return Pick(movie, recording: recording)!
        }
        let selection = makeSelection()
        let ticket = Pick.Download(selection)!
        let recording = ticket.recording
        let another = makeSelection()
        precondition(ticket.accepts(selection, token: ticket.token))
        precondition(!ticket.accepts(selection, token: Pick.Download(selection)!.token))
        precondition(!ticket.accepts(another, token: ticket.token))
        precondition(Pick.Download(Pick(movie)!) == nil)
        precondition(Pick.Download(Pick(movie, label: "Test (TS preview).mp4", recording: recording)!) == nil)
        precondition((try? recording.copyOriginal(into: dir)) == nil)

        var checks = 0
        do {
            _ = try recording.copyOriginal(into: folder) {
                checks += 1
                return checks == 2
            }
            fatalError("Cancellation did not stop the next read")
        } catch CocoaError.userCancelled {}
        let canceled = try files.contentsOfDirectory(atPath: folder.path)
        precondition(checks == 2 && canceled.isEmpty)

        let abandoned = try recording.copyOriginal(into: folder)
        precondition((try? abandoned.publish(for: another.recording)) == nil)
        abandoned.discard()
        abandoned.discard()
        let contents = try files.contentsOfDirectory(atPath: folder.path)
        precondition(contents.isEmpty)

        let pending = try recording.copyOriginal(into: folder)
        try part.write(to: target, options: .withoutOverwriting)
        do {
            try pending.publish(for: recording)
            fatalError("Replaced a file created during the copy")
        } catch CocoaError.fileWriteFileExists {}
        pending.discard()
        let kept = try Data(contentsOf: target)
        precondition(kept == part)
        let remaining = try files.contentsOfDirectory(atPath: folder.path)
        precondition(remaining == [target.lastPathComponent])
        try files.removeItem(at: target)

        let copy = try recording.copyOriginal(into: folder)
        try copy.publish(for: recording)
        precondition((try? copy.publish(for: recording)) == nil)
        copy.discard()
        let saved = try Data(contentsOf: target)
        let untouched = try Data(contentsOf: original)
        precondition(saved == full && untouched == full)

        let replacement = dir.appendingPathComponent("replacement", isDirectory: true)
        try files.createDirectory(at: replacement, withIntermediateDirectories: false)
        let late = try recording.copyOriginal(into: replacement)
        try full.write(to: original, options: .atomic)
        precondition(!ticket.accepts(selection, token: ticket.token))
        precondition((try? late.publish(for: recording)) == nil)
        late.discard()
        let result = try files.contentsOfDirectory(atPath: replacement.path)
        precondition(result.isEmpty)
        print("PASS original TS across multiple reads, stale grants, same-name replacement, late collision and cleanup")
    }
}
