// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

/// One capture on one tuner. The receiver counts accepted datagrams only.
/// Times are completed window ends on its monotonic clock, not packet times.
struct ArrivalAlarms {
    struct Event: Equatable, Identifiable {
        enum Kind { case peak, silence, resumed }
        let endMS: Int
        let kind: Kind
        let peakNS: Double?
        var id: Int { endMS }
    }

    static let capacity = 32
    let limitMS: Int
    private(set) var events: [Event] = []
    private(set) var silent = false
    private(set) var missedWindows = false
    private var processedMS = 0
    private var lastDataMS: Int?
    private var aboveLimit = false

    init(limitMS: Int) { self.limitMS = limitMS }

    mutating func observe(_ report: ArrivalReport) {
        let width = report.timeline.window_ms
        guard width == 250, report.elapsed_ms > processedMS else { return }
        let complete = report.timeline.bins.prefix(report.elapsedInGraph / width)
        for (index, bin) in complete.enumerated() {
            let start = report.graphOrigin + index * width
            guard start >= processedMS else { continue }
            if start > processedMS {
                // Older windows rolled off before we could read them. We
                // cannot infer continuous silence or a return across a gap.
                missedWindows = true
                lastDataMS = nil
                silent = false
                aboveLimit = false
            }
            processedMS = start + width
            guard bin.datagrams > 0 else {
                if let lastDataMS, !silent, processedMS - lastDataMS >= 1_000 {
                    silent = true
                    record(.silence)
                }
                continue
            }
            lastDataMS = processedMS
            let peak = bin.intervals > 0 ? bin.max_ns : nil
            let high = peak.map { $0 > Double(limitMS) * 1e6 }
            if silent {
                // The interval spanning the silence belongs to this window.
                // Show it on the return instead of raising a second alarm.
                silent = false
                record(.resumed, peak: peak)
            } else if high == true && !aboveLimit {
                record(.peak, peak: peak)
            }
            if let high { aboveLimit = high }
        }
    }

    private mutating func record(_ kind: Event.Kind, peak: Double? = nil) {
        if events.count == Self.capacity { events.removeFirst() }
        events.append(Event(endMS: processedMS, kind: kind, peakNS: peak))
    }
}
