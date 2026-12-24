// Only the smoke-test copy contains this launch delegate and local fixture.
@MainActor
final class LiveSmoke: NSObject, NSApplicationDelegate {
    let app = BenchApp()
    var controller: BenchWindow!
    let args = CommandLine.arguments
    var stage = "loading player"
    var original: Data!
    var sent = false
    var measured = false
    var live: LiveInput { controller.live }

    func fail(_ why: String) -> Never {
        fputs("Live panel check failed at \(stage) · \(why)\n", stderr)
        controller?.live.clear()
        exit(1)
    }
    func later(_ action: @escaping () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.04) { action() }
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            app.server = try StaticServer(root: Bundle.main.resourceURL!.appendingPathComponent("Web"))
            try app.server.start()
            original = try Data(contentsOf: URL(fileURLWithPath: args[1]))
            controller = hidden()
            DispatchQueue.main.asyncAfter(deadline: .now() + 30) { self.fail("timeout") }
            ready()
        } catch { fail(error.localizedDescription) }
    }
    func hidden() -> BenchWindow {
        let window = BenchWindow(server: app.server, owner: app)
        window.window!.alphaValue = 0
        window.window!.ignoresMouseEvents = true
        app.windows.append(window)
        return window
    }
    func change(_ index: Int) {
        guard let button = controller.window?.titlebarAccessoryViewControllers.first?.view as? NSSegmentedControl else {
            fail("missing titlebar control")
        }
        button.selectedSegment = index
        guard button.sendAction(button.action, to: button.target) else { fail("input action") }
    }
    func ready() {
        controller.web.evaluateJavaScript("document.readyState === 'complete' && !!window.groovyTape") { value, _ in
            guard value as? Bool == true else { self.later(self.ready); return }
            self.stage = "selecting Live"
            self.change(1)
            self.later(self.start)
        }
    }
    func start() {
        guard controller.isLive else { later(start); return }
        guard !live.running, controller.window?.contentView !== controller.web else { fail("automatic start") }
        stage = "selecting socket"
        live.seconds = 2
        live.mode = "rtp"
        live.address = "239.1.2.3:5000"
        guard live.multicast else { fail("no multicast interface") }
        live.start()
        guard !live.running, live.warning else { fail("multicast without interface") }
        live.address = args[2]
        live.start()
        guard live.running else { fail(live.message) }
        stage = "waiting for live reports"
        later(poll)
    }
    func poll() {
        if live.running {
            if live.report != nil && !sent {
                sent = true
                print("ready"); fflush(stdout)
            }
            if (live.report?.accepted ?? 0) > 0 { measured = true }
            later(poll)
            return
        }
        guard measured, let report = live.report, report.rtp?.gap_slots == 1,
              report.continuity_errors == 0, report.timeline.bins.count == 8, live.hasSample,
              let file = live.receiver.sampleURL, let lease = live.receiver.sampleLease,
              (try? Data(contentsOf: file)) == original else { fail(live.message) }
        stage = "opening recording"
        print("PASS · File → Live, explicit start, incoming RTP before completion, 1 skip, 0 CC errors, 8 bins")
        let next = hidden()
        next.recording.prepare(file, lease: lease, packetsOnly: true)
        live.clear()
        change(0)
        guard !controller.isLive, controller.window?.contentView === controller.web,
              FileManager.default.fileExists(atPath: file.path) else { fail("lost file window or lease") }
        packetScan(next, file)
    }
    func packetScan(_ window: BenchWindow, _ file: URL) {
        window.web.evaluateJavaScript("document.getElementById('report-mux-a')?.textContent") { value, _ in
            let text = value as? String ?? ""
            guard text.contains("Scan only"), text.contains("\(self.original.count/188) packets") else {
                if !text.isEmpty { self.stage = String(text.prefix(120)) }
                else {
                    window.web.evaluateJavaScript("[document.readyState, !!window.groovyTape, document.getElementById('status')?.textContent, window.groovyDeckPicker].join(' | ')") { value, _ in
                        self.stage = "File picker " + String(describing: value) + " sheet " + String(window.window?.attachedSheet != nil)
                    }
                }
                self.later { self.packetScan(window, file) }
                return
            }
            print("PASS · File restored, fresh WKWebView scanned all \(self.original.count/188) transport packets after clearing Live")
            window.recording.clear()
            guard !FileManager.default.fileExists(atPath: file.path) else { self.fail("sample not released") }
            self.app.server.stop()
            exit(0)
        }
    }
}
let app = NSApplication.shared
let smoke = MainActor.assumeIsolated { LiveSmoke() }
app.delegate = smoke
app.setActivationPolicy(.accessory)
app.run()
