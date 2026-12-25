// SPDX-License-Identifier: LGPL-2.1-or-later
// Run the actual module under Node, intercept the one allowed request locally.
import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const wasm = new URL('./framealign.wasm?v=studio0718', workerData);
let loads = 0;
globalThis.fetch = async (url, options) => {
    assert.equal(++loads, 1, "only one WebAssembly fetch per worker");
    assert.equal(url.href, wasm.href);
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-cache');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.ok(!options.body);
    return new Response(await readFile(wasm));
};
globalThis.self = {
    postMessage: result => parentPort.postMessage(result),
    close: () => parentPort.close()
};
await import(workerData);
parentPort.on('message', data => self.onmessage({data}));
