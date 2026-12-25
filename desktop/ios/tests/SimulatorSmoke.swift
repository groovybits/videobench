// SPDX-License-Identifier: LGPL-2.1-or-later
#if DEBUG && targetEnvironment(simulator) && STUDIO_SIMULATOR_SMOKE
import WebKit

// Only the dedicated simulator build accepts these two fixed test cases.
// No script, URL or filename is taken from the command line or web content.
extension BenchController {
    @objc func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let arguments = ProcessInfo.processInfo.arguments
        guard let phase = ["save", "reopen"].first(where: { arguments.contains("StudioSmoke-" + $0) }),
              webView.url?.host == "127.0.0.1" else { return }
        let marker = URL.cachesDirectory.appendingPathComponent("StudioSmoke-" + phase)
        webView.callAsyncJavaScript("""
            const el = id => document.getElementById(id);
            const title = 'Simulator Pulse';
            const name = 'Pulse.mp4';
            const card = () => [...el('local-tapes').querySelectorAll('article')]
                .find(row => row.querySelector('strong')?.textContent === title);
            let stage = 'start player';
            async function waitFor(test) {
                const limit = Date.now() + 20000;
                while (!test()) {
                    if (Date.now() > limit) throw new Error();
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }
            try {
                await waitFor(() => el('show-tapes')?.onclick && !el('show-tapes').disabled);
                stage = 'read bundled Pulse';
                const signal = await import(new URL('demo-pulse-master.js', location.href).href);
                const bytes = Uint8Array.from(atob(signal.default), ch => ch.charCodeAt(0));
                if (!bytes.length) throw new Error();
                if (phase === 'save') {
                    stage = 'load deck A';
                    const input = new DataTransfer();
                    input.items.add(new File([bytes], name, {type: 'video/mp4'}));
                    el('a').files = input.files;
                    el('a').dispatchEvent(new Event('change', {bubbles: true}));
                    await waitFor(() => el('name-a').textContent === name && !el('show-tapes').disabled);
                    el('start-a').value = '0.5';
                    el('show-tapes').click();
                    stage = 'save tape';
                    el('tape-title').value = title;
                    el('save-tape').click();
                    await waitFor(() => card() && !el('save-tape').disabled);
                } else {
                    stage = 'find saved tape after relaunch';
                    el('show-tapes').click();
                    await waitFor(card);
                    stage = 'load tape and restore cue';
                    const row = card();
                    const id = row.querySelector('a[href^="#saved-"]').hash.slice('#saved-'.length);
                    [...row.querySelectorAll('button')].find(b => b.textContent === 'Load').click();
                    await waitFor(() => !el('tape-window').open && el('name-a').textContent === name &&
                        el('start-a').valueAsNumber === 0.5);
                    stage = 'verify saved media bytes';
                    const store = await import(new URL('result-store.js', location.href).href);
                    const media = await store.loadTapeMedia(id);
                    const saved = new Uint8Array(await media.a.arrayBuffer());
                    if (saved.length !== bytes.length || !bytes.every((v,i) => v === saved[i])) throw new Error();
                }
                return 'PASS';
            } catch { return 'Failed to ' + stage; }
            """, arguments: ["phase": phase], in: nil, in: .page) { result in
                let status = (try? result.get() as? String) ?? "WebKit failed to run the test"
                try? status.write(to: marker, atomically: true, encoding: .utf8)
            }
    }
}
#endif
