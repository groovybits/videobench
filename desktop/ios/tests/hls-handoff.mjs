// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node hls-handoff.mjs on macOS. No WebView or encoder required.
import {packHls} from '../../../lab/videobench/hls-zip.js';
import {mkdtempSync, writeFileSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const packet = new Uint8Array(188).fill(0xff);
packet.set([0x47, 0x1f, 0xff, 0x10]); // TS null packet
const zip = packHls('#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\npart-00000.ts\n#EXT-X-ENDLIST\n', [packet]);
const dir = mkdtempSync(join(tmpdir(), 'hls-handoff-'));
try {
    const fixture = join(dir, 'VideoBench-1280x720-3200k-HLS.zip');
    writeFileSync(fixture, new Uint8Array(await zip.arrayBuffer()));
    run(fixture);
} finally {
    rmSync(dir, {recursive:true, force:true});
}

function run(fixture) {
    const source = readFileSync(join(import.meta.dirname, '../PerceptionStudio.swift'), 'utf8');
    function section(first, last) {
        const start = source.indexOf(first);
        const end = source.indexOf(last, start);
        if (start < 0 || end < 0) throw Error('Missing download code at ' + first);
        return source.slice(start, end);
    }
    const methods = section('    func webView(_ webView: WKWebView, navigationAction:', '    private func showExportError')
        .replace(/#if VB_MOBILE_PROOF && targetEnvironment\(simulator\)[\s\S]*?#elseif targetEnvironment\(macCatalyst\)/, 'if catalyst {')
        .replace('#else', '} else {').replace('#endif', '}');
    const main = join(dir, 'main.swift');
    writeFileSync(main, readFileSync(join(import.meta.dirname, 'HLSHandoff.swift.in'), 'utf8')
        .replace('// DOWNLOAD METHODS', methods + section('    func documentPickerWasCancelled', '\n}')));
    const binary = join(dir, 'handoff');
    execFileSync('swiftc', ['-module-cache-path', join(tmpdir(), 'vb-handoff-modules'),
        join(import.meta.dirname, '../PlayerExport.swift'), main, '-o', binary], {stdio:'inherit'});
    execFileSync(binary, [fixture, zip.type], {stdio:'inherit'});
}
