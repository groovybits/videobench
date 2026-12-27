// SPDX-License-Identifier: LGPL-2.1-or-later
import SwiftUI

/// One selected flow. Receive-time windows share an axis, never a scale.
struct ArrivalGraphs: View {
    let display: ArrivalDisplay
    let toggleFreeze: () -> Void
    private var report: ArrivalReport? { display.visible }
    let seconds: Int
    let isRTP: Bool

    @State private var hover: Int?
    @State private var pinned: Int?
    @State private var histogram = false
    @State private var bucket: Int?
    @FocusState private var inspecting: Bool

    private let mint = Color(red: 0.54, green: 0.92, blue: 0.81)
    private let peach = Color(red: 1, green: 0.72, blue: 0.49)
    private let blue = Color(red: 0.48, green: 0.78, blue: 1)
    private let alert = Color(red: 1, green: 0.54, blue: 0.53)
    private let faint = Color(red: 0.69, green: 0.78, blue: 0.80)
    private let gutter: CGFloat = 76
    private let trailing: CGFloat = 19

    private var bins: [ArrivalBin] { report?.timeline.bins ?? [] }
    private var window: Int { report?.timeline.window_ms ?? 250 }
    private var duration: Int { max(1, seconds) * 1000 }
    private var origin: Int { report?.graphOrigin ?? 0 }
    private var elapsed: Int { min(report?.elapsedInGraph ?? 0, duration) }
    private var latest: Int {
        // A progress tick may already include a sliver of the next window.
        // Follow the last complete window until the final sample is in.
        if report?.stop == "progress" { return min(bins.count - 1, max(0, elapsed / window - 1)) }
        return bins.count - 1
    }
    // Pin by session time while the rolling timeline advances. Return to
    // Latest once the selected interval leaves the graph.
    private var index: Int {
        let held = pinned.flatMap { $0 >= origin ? ($0 - origin) / window : nil }
        return min(hover ?? held ?? latest, bins.count - 1)
    }
    private var rtp: Bool { report.map { $0.rtp != nil } ?? isRTP }

    private func ms(_ ns: Double?) -> String {
        guard let ns else { return "—" }
        if ns > 0 && ns < 1000 { return "<0.001 ms" }
        return String(format: "%.3f ms", ns / 1e6)
    }

    private func counter(_ title: String, _ count: Int?, event: Bool = false) -> some View {
        let color = event ? ((count ?? 0) > 0 ? alert : .white) : blue
        return VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.system(size: 11, weight: .medium)).foregroundStyle(faint)
            Text(count.map { $0.formatted() } ?? "—")
                .font(.system(size: 16, weight: .semibold, design: .monospaced)).foregroundStyle(color)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func legend(_ title: String, _ color: Color, _ symbol: String) -> some View {
        Label(title, systemImage: symbol).foregroundStyle(color)
    }

    private func step(_ delta: Int) {
        guard !bins.isEmpty else { return }
        pinned = origin + min(bins.count - 1, max(0, index + delta)) * window
        hover = nil
    }

    private var header: some View {
        HStack(spacing: 12) {
            Picker("Inter-arrival time", selection: $histogram) {
                Text("Timeline").tag(false)
                Text("Histogram").tag(true)
            }.pickerStyle(.segmented).labelsHidden().frame(width: 166)
            if histogram {
                legend("Interval count", mint, "chart.bar.fill")
                legend("Selected range", peach, "rectangle.fill")
                Spacer(minLength: 0)
                Button("Most frequent") { bucket = nil }
                    .controlSize(.small).disabled(bucket == nil)
            } else {
                legend("Mean \(ms(report?.iat.mean_ns))", mint, "rectangle.fill")
                legend("Peak \(ms(report?.iat.max_ns))", peach, "minus")
                legend("Datagrams", blue, "chart.bar.fill")
                legend("Event", alert, "diamond.fill")
                    .help("Continuity error, transport error or skipped RTP sequence position")
                Spacer(minLength: 0)
                HStack(spacing: 5) {
                    Button { step(-1) } label: { Image(systemName: "chevron.left") }
                        .disabled(index <= 0).accessibilityLabel("Previous window")
                    Button { step(1) } label: { Image(systemName: "chevron.right") }
                        .disabled(index >= bins.count - 1).accessibilityLabel("Next window")
                    Button(display.frozen ? "End" : "Latest") { hover = nil; pinned = nil }
                        .disabled(pinned == nil && hover == nil)
                }.controlSize(.small)
            }
        }.monospacedDigit().minimumScaleFactor(0.85)
    }

    private var counts: [Int] { report?.iat.histogram?.counts ?? [] }
    private var selected: Int { bucket ?? counts.firstIndex(of: counts.max() ?? 0) ?? 0 }

    private func edge(_ i: Int) -> String {
        String(format: "%g", Double(ArrivalHistogram.edges[i]) / 1e6)
    }

    private func range(_ i: Int) -> String {
        if i == 0 { return "Exactly 0 ms" }
        if i == ArrivalHistogram.edges.count { return "Over \(edge(i - 1)) ms" }
        return "Over \(edge(i - 1)) ms through \(edge(i)) ms"
    }

    private func summary(_ i: Int) -> String {
        guard let iat = report?.iat, iat.histogram != nil else {
            return "Interval distribution unavailable for this capture."
        }
        guard iat.intervals > 0, counts.indices.contains(i) else {
            return "Waiting for two accepted datagrams to measure an interval."
        }
        let percent = Double(counts[i]) / Double(iat.intervals)
        return "\(range(i))    \(counts[i].formatted()) of \(iat.intervals.formatted()) intervals    " +
            percent.formatted(.percent.precision(.fractionLength(1)))
    }

    private var distribution: some View {
        Group {
            if let peak = counts.max(), peak > 0 {
                HStack(spacing: 3) {
                    ForEach(counts.indices, id: \.self) { i in
                        let count = counts[i]
                        let chosen = selected == i
                        let tint = chosen ? peach : mint
                        Button { bucket = i } label: {
                            VStack(spacing: 5) {
                                Text(count.formatted()).foregroundStyle(tint)
                                ZStack(alignment: .bottom) {
                                    Rectangle().fill(tint.opacity(chosen ? 0.17 : 0.06))
                                    Rectangle().fill(tint.opacity(0.88))
                                        .frame(height: 112 * CGFloat(count) / CGFloat(peak))
                                }.frame(height: 112)
                                Text(i == 0 ? "0" : i == counts.count - 1 ? ">100" : "≤" + edge(i))
                                    .foregroundStyle(chosen ? peach : faint)
                            }
                            .font(.system(size: 11, weight: .medium, design: .monospaced))
                            .minimumScaleFactor(0.75)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(summary(i))
                        .accessibilityAddTraits(chosen ? .isSelected : [])
                        .help(summary(i))
                    }
                }.accessibilityElement(children: .contain)
                .accessibilityLabel("Inter-arrival time histogram in milliseconds")
            } else {
                Text(report?.iat.histogram == nil ? "Histogram unavailable" : "No intervals yet")
                    .foregroundStyle(faint).frame(maxWidth: .infinity)
            }
        }
    }

    private var readout: String {
        guard bins.indices.contains(index) else {
            return "Each window covers \(window) ms. Hover to inspect, click to hold, or use the arrow keys."
        }
        let row = bins[index]
        let start = origin + index * window
        let end = max(start, min(start + window, origin + elapsed))
        let time = String(format: "%.3f–%.3f s", Double(start) / 1000, Double(end) / 1000)
        let timing = row.intervals == 0 ? "No interval" : "Mean \(ms(row.mean_ns))   Peak \(ms(row.max_ns))"
        return "\(time)    \(timing)    \(row.datagrams.formatted()) datagrams    \(row.ts_packets.formatted()) TS packets"
    }

    private var events: String {
        guard bins.indices.contains(index) else {
            return "Empty intervals stay blank. An event marks a continuity error, transport error or RTP sequence skip."
        }
        let row = bins[index]
        let skips = row.rtp_gap_slots.map { "    RTP skips \($0.formatted())" } ?? ""
        return "In window    Continuity errors \(row.continuity_errors.formatted())    TEI \(row.transport_errors.formatted())\(skips)"
    }

    private func rateReadout(_ pid: Int) -> String {
        guard let rates = report?.rates(at: index) else {
            return "PID \(pid) · Rates unavailable until the full \(window) ms window is measured."
        }
        return "Multiplex bitrate \(rates.mux_bps.formatted()) b/s    PID \(pid) packets \(rates.pid_bps.formatted()) b/s" +
            "    TS payload \(rates.payload_bps.formatted()) b/s"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            header.frame(height: 23)
            HStack(spacing: 8) {
                counter("Datagrams", display.latest?.accepted)
                counter("TS packets", display.latest?.ts_packets)
                counter("Continuity errors", display.latest?.continuity_errors, event: true)
                counter("TEI flags", display.latest?.transport_errors, event: true)
                    .help("Transport error indicator set on a TS packet")
                if rtp {
                    counter("RTP skips", display.latest?.rtp?.gap_slots, event: true)
                        .help("Skipped sequence numbers can arrive later. These are not confirmed packet losses.")
                    counter("Late / repeat", display.latest?.rtp?.late_or_duplicate, event: true)
                }
            }.frame(height: 41)
            Group {
                if histogram { distribution } else { plot }
            }.frame(height: 165)
            VStack(alignment: .leading, spacing: 4) {
                Text(histogram ? summary(selected) : readout).foregroundStyle(.white)
                Text(histogram ? "Inter-arrival time in ms · Each limit includes its upper edge. Select a bar for counts." : events)
                    .foregroundStyle(faint)
            }
            .font(.system(size: 12, design: .monospaced)).frame(height: 36)
            .minimumScaleFactor(0.8)
            HStack {
                if display.canFreeze {
                    Button(display.frozen ? "Resume" : "Freeze") {
                        if display.frozen { hover = nil; pinned = nil; bucket = nil }
                        toggleFreeze()
                    }.controlSize(.small).fixedSize()
                    .help("Hold a snapshot of the graphs. Reception, alarms and session counters continue.")
                }
                if display.frozen {
                    Text("Graphs frozen · Counters live").foregroundStyle(peach).fixedSize()
                }
                if !histogram, let pid = report?.timeline.pid {
                    Text(rateReadout(pid)).monospacedDigit().foregroundStyle(mint)
                        .help("Accepted traffic in this \(window) ms window. TS payload excludes packet headers and adaptation fields. Receive times include socket buffering.")
                } else if !display.frozen {
                    Text((histogram ? "Whole session" : report?.continuous == true ?
                            "Rolling 30 s · \(window) ms windows · Session counters" : "\(window) ms windows") +
                         " · Receive times include socket buffering.")
                        .foregroundStyle(faint)
                }
            }.minimumScaleFactor(0.8).frame(height: 19)
        }
        .lineLimit(1)
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(.white)
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 350, maxHeight: 350)
        .background(LinearGradient(colors: [Color(red: 0.066, green: 0.13, blue: 0.15),
                                            Color(red: 0.03, green: 0.07, blue: 0.09)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing),
                    in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(mint.opacity(0.24)))
        .environment(\.colorScheme, .dark)
    }

    private var plot: some View {
        GeometryReader { proxy in
            Canvas { context, size in draw(&context, size: size) }
                .contentShape(Rectangle())
                .onContinuousHover { phase in
                    if case let .active(point) = phase { hover = bin(at: point.x, width: proxy.size.width) }
                    else { hover = nil }
                }
                .onTapGesture { point in
                    pinned = bin(at: point.x, width: proxy.size.width).map { origin + $0 * window }
                    inspecting = true
                }
        }
        .focusable().focused($inspecting)
        .onMoveCommand { direction in
            if direction == .left { step(-1) }
            if direction == .right { step(1) }
        }
        .help("Hover to read a window. Click to hold it. Use left and right to step, or Latest to follow again.")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Inter-arrival time and traffic")
        .accessibilityValue(readout + ". " + events)
        .accessibilityAdjustableAction { direction in step(direction == .increment ? 1 : -1) }
    }

    private func bin(at x: CGFloat, width: CGFloat) -> Int? {
        let t = (x - gutter) / max(1, width - gutter - trailing) * CGFloat(duration)
        guard t >= 0, t <= CGFloat(elapsed), !bins.isEmpty else { return nil }
        return min(Int(t) / window, bins.count - 1)
    }

    private func draw(_ ctx: inout GraphicsContext, size: CGSize) {
        let width = max(1, size.width - gutter - trailing)
        let slot = width * CGFloat(window) / CGFloat(duration)
        let right = gutter + width * CGFloat(elapsed) / CGFloat(duration)
        let peak = bins.compactMap(\.max_ns).max()
        let traffic = bins.map(\.datagrams).max() ?? 0
        let upper = CGRect(x: gutter, y: 8, width: width, height: 78)
        let lower = CGRect(x: gutter, y: 100, width: width, height: 39)
        let grid = faint.opacity(0.2)
        func label(_ text: String, _ x: CGFloat, _ y: CGFloat, _ anchor: UnitPoint) {
            let copy = Text(text).font(.system(size: 11, design: .monospaced)).foregroundColor(faint)
            ctx.draw(copy, at: CGPoint(x: x, y: y), anchor: anchor)
        }
        for lane in [upper, lower] {
            ctx.fill(Path(lane), with: .color(.black.opacity(0.35)))
            let measured = CGRect(x: gutter, y: lane.minY, width: right - gutter, height: lane.height)
            ctx.fill(Path(measured), with: .color(mint.opacity(0.055)))
            for y in [lane.minY, lane.midY, lane.maxY] {
                ctx.fill(Path(CGRect(x: gutter, y: y, width: width, height: 0.6)), with: .color(grid))
            }
            label("0", gutter - 8, lane.maxY, .trailing)
        }
        label(peak.map { $0 > 0 ? String(format: "%.3g ms", $0 / 1e6) : "0 ms" } ?? "— ms",
              gutter - 8, upper.minY, .trailing)
        label(traffic > 0 ? traffic.description : "—", gutter - 8, lower.minY, .trailing)
        for tick in 0...4 {
            let x = gutter + width * CGFloat(tick) / 4
            ctx.fill(Path(CGRect(x: x, y: upper.minY, width: 0.6, height: lower.maxY - upper.minY)), with: .color(grid))
            let seconds = Double(origin + duration * tick / 4) / 1000
            label(String(format: "%g s", seconds), x, 155, .center)
        }
        for (i, row) in bins.enumerated() {
            let left = gutter + CGFloat(i) * slot
            let span = min(slot, right - left)
            guard span > 0 else { continue }
            if i == index {
                let highlight = CGRect(x: left, y: upper.minY, width: span, height: lower.maxY - upper.minY)
                ctx.fill(Path(highlight), with: .color(.white.opacity(0.085)))
                ctx.stroke(Path(highlight), with: .color(faint.opacity(0.7)), lineWidth: 1)
            }
            let bar = min(32, span * 0.8)
            let center = left + span / 2
            // Never join across quiet windows. Draw measured zeros at the baseline.
            if row.intervals > 0, let mean = row.mean_ns, let top = row.max_ns, let peak {
                let scale = (upper.height - 3) / max(1, peak)
                let h = 2 + mean * scale
                ctx.fill(Path(CGRect(x: center - bar / 2, y: upper.maxY - h, width: bar, height: h)),
                         with: .color(mint.opacity(0.84)))
                ctx.fill(Path(CGRect(x: center - bar / 2, y: upper.maxY - 3 - top * scale, width: bar, height: 1.5)),
                         with: .color(peach))
            }
            if row.datagrams > 0 {
                let h = max(1, lower.height * CGFloat(row.datagrams) / CGFloat(traffic))
                ctx.fill(Path(CGRect(x: center - bar / 2, y: lower.maxY - h, width: bar, height: h)),
                         with: .color(blue.opacity(0.88)))
            }
            if row.continuity_errors > 0 || row.transport_errors > 0 || (row.rtp_gap_slots ?? 0) > 0 {
                var diamond = Path()
                diamond.move(to: CGPoint(x: center, y: 89))
                diamond.addLine(to: CGPoint(x: center + 3, y: 93))
                diamond.addLine(to: CGPoint(x: center, y: 97))
                diamond.addLine(to: CGPoint(x: center - 3, y: 93))
                diamond.closeSubpath()
                ctx.fill(diamond, with: .color(alert))
            }
        }
    }
}
