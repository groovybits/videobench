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
        let slot: [String: Any] = ["name": movie.lastPathComponent, "size": selection.size,
            "modified": selection.modified.timeIntervalSince1970 * 1000]
        let plain = Pick(movie)!
        let preview = Pick(movie, label: "Test (TS preview).mp4", recording: selection.recording)!
        precondition(Pick.restored([plain], at: 0, for: slot)!.ticket == nil)
        precondition(Pick.restored([preview], at: 0, for: slot)!.ticket == nil)
        precondition(Pick.restored([selection, selection], at: 0, for: slot) == nil)
        precondition(Pick.restored([selection], at: 1, for: slot) == nil)
        let other = Pick(dir.appendingPathComponent("deck.ts"))!
        let otherSlot: [String: Any] = ["name": other.url.lastPathComponent,
            "size": other.size, "modified": other.modified.timeIntervalSince1970 * 1000]
        let group: [Pick?] = [other, selection]
        precondition(Pick.matchesGroup(group, [otherSlot, slot]))
        precondition(!Pick.matchesGroup(group, [slot, otherSlot]))
        precondition(!Pick.matchesGroup(group, [otherSlot]))
        precondition(!Pick.matchesGroup([plain, plain], [slot, slot]))
        let ticket = Pick.restored([selection], at: 0, for: slot)!.ticket!
        let recording = ticket.recording
        let another = makeSelection()
        precondition(ticket.accepts(selection, token: ticket.token))
        precondition(!ticket.accepts(selection, token: Pick.Download(selection)!.token))
        precondition(!ticket.accepts(another, token: ticket.token))
        let replacementMovie = dir.appendingPathComponent("replacement.mp4")
        try files.copyItem(at: movie, to: replacementMovie)
        let sameRecording = Pick(replacementMovie, recording: recording)!
        precondition(!ticket.accepts(sameRecording, token: ticket.token))
        precondition(Pick.Download(Pick(movie)!) == nil)
        precondition(Pick.Download(Pick(movie, label: "Test (TS preview).mp4", recording: recording)!) == nil)
        precondition((try? recording.copyOriginal(into: dir)) == nil)

        let review = Pick(movie, label: preview.label, recording: recording, original: Pick(original)!)!
        let wrong = Pick(movie, label: preview.label, recording: recording, original: other)!
        precondition(review.isPreviewProxy && Pick.Download(wrong) == nil)
        let takes: [Pick?] = [other, review]
        precondition(Pick.matchesGroup(takes, [otherSlot, slot]))
        let grant = Pick.restored(takes, at: 1, for: slot)!.ticket!
        let renewed = Pick.restored(takes, at: 1, for: slot)!.ticket!
        precondition(renewed.accepts(review, token: renewed.token))
        precondition(!renewed.accepts(review, token: grant.token))
        let repicked = Pick(movie, label: preview.label, recording: recording, original: Pick(original)!)!
        precondition(review.isCurrentTake(review) && !review.isCurrentTake(repicked))
        precondition(!grant.accepts(repicked, token: grant.token))
        let destination = dir.appendingPathComponent("review-download", isDirectory: true)
        try files.createDirectory(at: destination, withIntermediateDirectories: false)
        let staged = try grant.stage(into: destination, canceled: { false })
        try grant.publish(staged, selected: review, canceled: false)
        let downloaded = try Data(contentsOf: destination.appendingPathComponent(original.lastPathComponent))
        precondition(downloaded == full)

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
        // The playback copy still exists with its original name, size and time.
        precondition(selection.current && selection.matches(slot))
        precondition(Pick.restored([selection], at: 0, for: slot) == nil)
        precondition(!Pick.matchesGroup(group, [otherSlot, slot]))
        precondition(!ticket.accepts(selection, token: ticket.token))
        precondition(Pick.restored(takes, at: 1, for: slot) == nil)
        precondition((try? late.publish(for: recording)) == nil)
        late.discard()
        let result = try files.contentsOfDirectory(atPath: replacement.path)
        precondition(result.isEmpty)
        print("PASS original TS across multiple reads, stale grants, same-name replacement, late collision and cleanup")
    }
}
