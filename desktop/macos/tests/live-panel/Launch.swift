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
    var second: LiveInput { controller.liveB }
    var firstIdentity: AnyHashable?

    func fail(_ why: String) -> Never {
        fputs("Live panel check failed at \(stage) · \(why)\n", stderr)
        controller?.live.clear()
        controller?.liveB.clear()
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
            DispatchQueue.main.asyncAfter(deadline: .now() + 80) { self.fail("timeout") }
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
    func ready() {
        controller.web.evaluateJavaScript("document.readyState === 'complete' && !!window.groovyTape") { value, _ in
            guard value as? Bool == true else { self.later(self.ready); return }
            self.stage = "opening tuner A"
            self.controller.web.evaluateJavaScript("document.getElementById('tuner-a').click()")
            self.later(self.start)
        }
    }
    func start() {
        guard controller.isLive else { later(start); return }
        guard !live.running, !second.running, live.continuous, second.continuous,
              controller.window?.contentView === controller.web,
              controller.tuner === controller.window?.attachedSheet else { fail("unexpected tuner state") }
        stage = "selecting socket"
        live.seconds = 2
        live.mode = "rtp"
        live.address = "239.1.2.3:5000"
        guard live.multicast else { fail("no multicast interface") }
        live.start()
        guard !live.running, live.warning else { fail("multicast without interface") }
        live.start(test: true)
        guard !live.running, live.warning else { fail("multicast test without interface") }
        live.interface = "192.0.2.1"
        guard live.testOnLAN else { fail("missing LAN confirmation") }
        live.start(test: true)
        guard !live.running, live.warning, live.message.contains("Confirm") else { fail("LAN without confirmation") }
        live.address = "192.0.2.1:5000"
        live.start(test: true)
        guard !live.running, live.warning else { fail("off-host unicast test") }

        stage = "cancelling a test signal"
        live.address = args[2]
        live.sender = "127.0.0.1:1"
        live.start(test: true)
        later(cancelTest)
    }
    func cancelTest() {
        guard live.running else { fail(live.message) }
        guard (live.report?.accepted ?? 0) > 0 else { later(cancelTest); return }
        live.cancel()
        guard !live.running, !live.hasSample, live.report == nil else { fail("partial test kept") }
        later { self.testSignal(.spts) }
    }
    func testSignal(_ reel: SignalReel) {
        stage = "testing " + reel.rawValue
        live.reel = reel
        live.mode = reel == .spts ? "udp" : "rtp"
        live.interface = "127.0.0.1"
        live.address = reel == .spts ? args[2] : args[2].replacingOccurrences(of: "127.0.0.1", with: "239.255.42.17")
        guard !live.testOnLAN else { fail("test requires loopback") }
        live.start(test: true)
        guard live.running, live.duration == 6 else { fail(live.message) }
        later(checkSignal)
    }
    func checkSignal() {
        if live.running { later(checkSignal); return }
        guard let report = live.report, !live.warning, let sample = live.sampleURL,
              let expected = try? live.reel.load(), (try? Data(contentsOf: sample)) == expected,
              report.accepted == (expected.count + 1315) / 1316, report.invalid == 0,
              report.continuity_errors == 0, report.timingJSON != nil,
              report.rtp?.gap_slots == (live.mode == "rtp" ? 0 : nil),
              report.timeline.bins.filter({ $0.datagrams > 0 }).count >= 18,
              live.seconds == 2, live.sender == "127.0.0.1:1"
        else { fail(live.message) }
        if live.mode == "udp" { testSignal(.mpts); return }
        live.sender = ""
        live.address = args[2]
        live.continuous = false
        live.start()
        guard live.running, live.duration == 2 else { fail(live.message) }
        second.address = args[3]
        second.start()
        guard second.running, second.monitoring else { fail(second.message) }
        stage = "waiting for live reports"
        later(poll)
    }
    func poll() {
        if live.running {
            if live.report != nil && second.report != nil && !sent {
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
        print("PASS · Cancel, paced SPTS UDP and MPTS RTP loopback multicast, exact bytes and IAT, restored capture settings")
        print("PASS · Deck A tuner, explicit start, incoming RTP before completion, 1 skip, 0 CC errors, 8 bins")
        guard second.running, second.packets == original.count / 188 else { fail(second.message) }
        let next = hidden()
        next.recording.prepare(file, lease: lease, packetsOnly: true)
        live.open(packetsOnly: false, both: true)
        live.clear()
        stage = "loading both decks while tuner B runs"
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
            print("PASS · Scanned all \(self.original.count/188) packets after clearing the source tuner")
            window.recording.clear()
            self.checkBoth(file)
        }
    }
    func checkBoth(_ file: URL) {
        guard !controller.isLive, let picks = controller.capture.tapeFiles, let a = picks["a"], let b = picks["b"]
        else { later { self.checkBoth(file) }; return }
        guard second.running, a.identity == b.identity, (try? a.recording?.read(at: 0)) == original,
              FileManager.default.fileExists(atPath: file.path) else { fail("lost the shared remux or its TS") }
        firstIdentity = a.identity
        stage = "reopening tuner B"
        controller.web.evaluateJavaScript("""
            (() => {
                const tuner = document.getElementById('tuner-b');
                if (!tuner.classList.contains('on-air') || tuner.disabled) return false;
                tuner.click();
                return true;
            })()
            """) { value, _ in
            guard value as? Bool == true else { self.later { self.checkBoth(file) }; return }
            self.later(self.stopSecond)
        }
    }
    func stopSecond() {
        guard controller.isLive else { later(stopSecond); return }
        stage = "stopping independent tuner B"
        guard second.running, !live.running else { fail("tuner B was interrupted") }
        second.stop()
        later(loadSecond)
    }
    func loadSecond() {
        guard !second.running else { later(loadSecond); return }
        guard second.hasSample, second.report?.stop == "stopped", second.report?.timingJSON == nil
        else { fail(second.message) }
        stage = "replacing only B"
        second.open(packetsOnly: false)
        second.clear()
        later(verifySecond)
    }
    func verifySecond() {
        guard !controller.isLive, let picks = controller.capture.tapeFiles, let a = picks["a"], let b = picks["b"],
              b.identity != firstIdentity else { later(verifySecond); return }
        guard a.identity == firstIdentity, (try? a.recording?.read(at: 0)) == original,
              (try? b.recording?.read(at: 0)) == original else { fail("lost a packet source") }
        print("PASS · Two active tuners, A+B share one remux, live B stays on air, Stop and load B preserves deck A")
        controller.capture.reset()
        controller.recording.clear()
        // A fresh player cannot satisfy the pair check with an earlier result.
        stage = "opening paired test tuners"
        controller = hidden()
        openPairTuner()
    }
    func openPairTuner() {
        controller.web.evaluateJavaScript("document.readyState === 'complete' && !!window.groovyTape") { value, _ in
            guard value as? Bool == true else { self.later(self.openPairTuner); return }
            self.controller.openTuner { opened in
                guard opened else { self.fail("paired tuner unavailable") }
                self.stage = "starting paired SPTS receivers"
                self.live.address = self.args[2]
                self.second.address = self.args[3]
                self.live.mode = "udp"
                self.second.mode = "rtp"
                self.live.reel = .spts
                self.second.reel = .spts
                guard self.live.startPairTest(with: self.second), self.live.running, self.second.running
                else { self.fail(self.live.message + " · " + self.second.message) }
                self.later(self.checkPairCaptures)
            }
        }
    }
    func checkPairCaptures() {
        if live.running || second.running {
            if live.packets > 0 || second.packets > 0 {
                guard live.report != nil, second.report != nil else { fail("sent before both receivers were ready") }
            }
            later(checkPairCaptures)
            return
        }
        stage = "checking paired UDP and RTP recordings"
        guard let expected = try? SignalReel.spts.load(), expected.count == 2261 * 188,
              !live.warning, !second.warning, let a = live.sampleURL, let b = second.sampleURL, a != b,
              (try? Data(contentsOf: a)) == expected, (try? Data(contentsOf: b)) == expected,
              live.packets == 2261, second.packets == 2261,
              live.report?.mode == "udp", second.report?.mode == "rtp",
              live.report?.timingJSON != nil, second.report?.timingJSON != nil,
              second.report?.rtp?.gap_slots == 0
        else { fail(live.message + " · " + second.message) }
        stage = "comparing both captures and linking receiver timing"
        live.openPair(with: second)
        // Only the pending import and its two picks should retain these files.
        live.clear()
        second.clear()
        later { self.checkPairPlayback(expected) }
    }
    func checkPairPlayback(_ expected: Data) {
        controller.web.evaluateJavaScript("""
            (() => {
                const el = id => document.getElementById(id);
                if (el('ts-arrival-choice').hidden || !el('report-mux-a').textContent.includes('UDP') ||
                    !el('report-mux-b').textContent.includes('RTP')) return 0;
                return Number(el('count').textContent) || 0;
            })()
            """) { value, error in
            if let error { self.fail(error.localizedDescription) }
            guard let count = value as? Int, count > 0, !self.controller.isLive,
                  let picks = self.controller.capture.tapeFiles, let a = picks["a"], let b = picks["b"]
            else { self.later { self.checkPairPlayback(expected) }; return }
            guard a.identity != b.identity, let left = a.recording, let right = b.recording, left !== right,
                  (try? left.read(at: 0)) == expected, (try? right.read(at: 0)) == expected
            else { self.fail("paired import lost its independent TS recordings") }
            print("PASS · Paired UDP A and RTP B, 2261 exact SPTS packets each, independent IAT, \(count) matched pairs")
            self.controller.capture.reset()
            self.controller.recording.clear()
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
