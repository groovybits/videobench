// SPDX-License-Identifier: LGPL-2.1-or-later
#if DEBUG && ((targetEnvironment(simulator) && STUDIO_SIMULATOR_SMOKE) || (targetEnvironment(macCatalyst) && STUDIO_MAC_SMOKE))
import UIKit
import WebKit

#if targetEnvironment(macCatalyst)
private final class SmokeProgress: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if let stage = message.body as? String { print("Test stage", stage) }
    }
}
#endif

// Only dedicated test builds accept these fixed cases.
// No script, URL or filename is taken from the command line or web content.
extension BenchController {
    @objc func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let arguments = ProcessInfo.processInfo.arguments
        guard let phase = ["card", "save", "reopen"].first(where: { arguments.contains("StudioSmoke-" + $0) }),
              webView.url?.host == "127.0.0.1" else { return }
        #if targetEnvironment(macCatalyst)
        guard Bundle.main.bundleIdentifier?.hasPrefix("net.ensomnia.videobench.sandbox-test.") == true else { return }
        let messages = webView.configuration.userContentController
        messages.removeScriptMessageHandler(forName: "smokeProgress")
        messages.add(SmokeProgress(), name: "smokeProgress")
        #endif
        let marker = URL.cachesDirectory.appendingPathComponent("StudioSmoke-" + phase)
        webView.callAsyncJavaScript("""
            const el = id => document.getElementById(id);
            const title = 'Simulator Pulse';
            const name = 'Pulse.mp4';
            const card = () => [...el('local-tapes').querySelectorAll('article')]
                .find(row => row.querySelector('strong')?.textContent === title);
            let stage;
            function step(next) {
                stage = next;
                window.webkit?.messageHandlers?.smokeProgress?.postMessage(next);
            }
            step('start player');
            async function waitFor(test, timeout = 20000) {
                const limit = Date.now() + timeout;
                while (!test()) {
                    if (Date.now() > limit) throw new Error();
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }
            function load(side, bytes, name) {
                const input = new DataTransfer();
                input.items.add(new File([bytes], name, {type: 'video/mp4'}));
                el(side).files = input.files;
                el(side).dispatchEvent(new Event('change', {bubbles: true}));
            }
            try {
                await waitFor(() => el('show-tapes')?.onclick && !el('show-tapes').disabled);
                if (phase === 'card') {
                    // Follow the first-run walkthrough on an empty library.
                    step('open Test Tapes and run the bundled Quick test card');
                    el('show-signals').click();
                    await waitFor(() => el('tape-window').open && !el('demo-kind').disabled);
                    el('demo-kind').value = 'card';
                    el('demo-kind').dispatchEvent(new Event('change', {bubbles: true}));
                    el('demo-run').click();
                    await waitFor(() => el('position').textContent.trim() === 'Pair 10 / 23' &&
                        !el('graphs-open').disabled && !document.querySelector('dialog[open]'));
                    step('show the picture monitor and scopes');
                    el('tab-scopes').click();
                    await waitFor(() => el('bay-scopes').getClientRects().length > 0);
                    await document.fonts.ready;
                    const image = el('image');
                    image.closest('.review').scrollIntoView({block:'start', behavior:'instant'});
                    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    const frame = image.getBoundingClientRect();
                    if (frame.width < 200 || frame.top < -1 || frame.bottom > innerHeight + 1 ||
                        document.querySelector('dialog[open]')) throw new Error();
                    return 'PASS';
                }
                el('auto-preview').checked = false;
                step('read bundled Pulse');
                const signal = await import(new URL('demo-pulse-master.js', location.href).href);
                const bytes = Uint8Array.from(atob(signal.default), ch => ch.charCodeAt(0));
                if (!bytes.length) throw new Error();
                if (phase === 'save') {
                    step('load deck A');
                    load('a', bytes, name);
                    await waitFor(() => el('name-a').textContent === name && !el('show-tapes').disabled);
                    el('start-a').value = '0.5';
                    el('show-tapes').click();
                    step('save tape');
                    el('tape-title').value = title;
                    el('save-tape').click();
                    await waitFor(() => card() && !el('save-tape').disabled);
                } else {
                    step('find saved tape after relaunch');
                    el('show-tapes').click();
                    await waitFor(card);
                    step('load tape and restore cue');
                    const row = card();
                    const id = row.querySelector('a[href^="#saved-"]').hash.slice('#saved-'.length);
                    [...row.querySelectorAll('button')].find(b => b.textContent === 'Load').click();
                    await waitFor(() => !el('tape-window').open && el('name-a').textContent === name &&
                        el('start-a').valueAsNumber === 0.5);
                    step('verify saved media bytes');
                    const store = await import(new URL('result-store.js', location.href).href);
                    const media = await store.loadTapeMedia(id);
                    const saved = new Uint8Array(await media.a.arrayBuffer());
                    if (saved.length !== bytes.length || !bytes.every((v,i) => v === saved[i])) throw new Error();

                    step('import second Pulse recording');
                    const other = await import(new URL('demo-pulse.js', location.href).href);
                    load('b', Uint8Array.from(atob(other.default), ch => ch.charCodeAt(0)), 'Swap.mp4');
                    await waitFor(() => el('name-b').textContent === 'Swap.mp4' && !el('compare').disabled);
                    el('start-b').value = '0.5';
                    el('span').value = '1.5';
                    step('compare the two Pulse clips');
                    let audioContexts = 0;
                    if (window.webkit?.messageHandlers?.smokeProgress) {
                        if (!window.webkit.messageHandlers.videoBenchAAC) throw new Error();
                        // A saved file should measure without a playback device.
                        const OriginalContext = window.AudioContext;
                        window.AudioContext = class extends OriginalContext {
                            constructor(...options) { super(...options); audioContexts++; }
                        };
                    }
                    el('compare').click();
                    await waitFor(() => !el('download').disabled && !el('compare').disabled, 60000);
                    const pairs = Number(el('count').textContent);
                    if (!Number.isInteger(pairs) || pairs < 2) throw new Error();
                    if (window.webkit?.messageHandlers?.smokeProgress) {
                        step('measure both audio tracks');
                        await waitFor(() => el('report-sound').textContent.includes('Audio measured · A + B'), 20000);
                        if (audioContexts !== 0) throw new Error();
                        for (const side of [0,1]) {
                            const levels = el('audio-panel').querySelector('.side-'+side+' [data-analysis-view="Levels"]');
                            const fields = [...levels.querySelectorAll('dd')].map(x => parseFloat(x.textContent));
                            const [peak,rms,hz,channels] = fields;
                            if (![peak,rms].every(Number.isFinite) || rms < -65 || peak < rms ||
                                hz !== 48000 || channels !== 2 || fields[7] !== 1.5) throw new Error();
                        }
                    }
                    step('request pairs CSV');
                    el('download').click();
                    step('wait for CSV export');
                    return 'pairs:' + pairs;
                }
                return 'PASS';
            } catch { return 'Failed to ' + stage; }
            """, arguments: ["phase": phase], in: nil, in: .page) { result in
                let status = (try? result.get() as? String) ?? "WebKit failed to run the test"
                if phase == "card", status == "PASS", self.presentedViewController != nil {
                    try? "Unexpected sheet over monitor".write(to: marker, atomically: true, encoding: .utf8)
                    return
                }
                if phase == "reopen", status.hasPrefix("pairs:"), let count = Int(status.dropFirst(6)) {
                    Task { @MainActor in
                        let result = await self.checkReport(count)
                        try? result.write(to: marker, atomically: true, encoding: .utf8)
                    }
                } else {
                    try? status.write(to: marker, atomically: true, encoding: .utf8)
                }
            }
    }

    // Check the exact file handed to UIKit. Leave all destinations untouched.
    private func checkReport(_ pairs: Int) async -> String {
        for _ in 0..<150 {
            #if targetEnvironment(macCatalyst)
            let active = presentedViewController as? UIDocumentPickerViewController
            #else
            let active = presentedViewController as? UIActivityViewController
            #endif
            if let sheet = active,
               sheet.viewIfLoaded?.window != nil, !sheet.isBeingPresented, let reportURL {
                guard reportURL.lastPathComponent == "videobench-pairs.csv",
                      let csv = try? String(contentsOf: reportURL, encoding: .utf8)
                else { return "Missing CSV" }
                let rows = csv.split(whereSeparator: \.isNewline)
                guard rows.count == pairs + 1,
                      rows[0].hasPrefix("a_sample,b_sample,a_time_us,b_time_us,b_minus_a_us,hash_distance,")
                else { return "CSV rows differ from the pair report" }
                for row in rows.dropFirst() {
                    let fields = row.split(separator: ",", omittingEmptySubsequences: false)
                    guard fields.count >= 16, let a = Int(fields[2]), let b = Int(fields[3]),
                          a >= 0, b >= 0, Int(fields[4]) == b - a, fields[13] == "0"
                    else { return "Invalid clip timestamps or input identity" }
                }
                return "PASS"
            }
            try? await Task.sleep(for: .milliseconds(100))
        }
        return "Export sheet did not appear"
    }
}
#endif
