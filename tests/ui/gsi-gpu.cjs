// SPDX-License-Identifier: LGPL-2.1-or-later
// Requires WebGPU. Exercise the real module in a worker with no external traffic.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

async function probe(createAccelerator) {
    const dense = await createAccelerator();
    let seed = 132, compared = 0, maxError = 0;
    function values(n) {
        // Nonzero byte offsets also exercise subviews into the model file.
        const data = new Float32Array(n + 3).subarray(3);
        for (let i = 0; i < n; i++) {
            seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
            data[i] = seed / 4294967296 - 0.5;
        }
        return data;
    }
    async function rejects(...args) {
        try { await dense(...args); } catch { return; }
        throw Error('Accepted an invalid projection.');
    }
    async function check(rows, width, weights, bias) {
        const input = values(rows * width), cols = bias.length;
        const y = await dense(input, weights, bias);
        if (!(y instanceof Float32Array) || y.length !== rows * cols) throw Error('Output shape');
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                let sum = bias[c];
                for (let k = 0; k < width; k++) sum += input[r * width + k] * weights[c * width + k];
                const error = Math.abs(y[r * cols + c] - sum);
                if (!(error < 1e-5)) throw Error('CPU/GPU mismatch: ' + error);
                maxError = Math.max(maxError, error);
                compared++;
            }
        }
    }
    const w = values(128 * 128), b = values(128);
    try {
        await rejects([], w, b);
        await rejects(values(127), w, b);
        await rejects(values(128 * 673), w, b);
        await rejects(values(128), w, values(127));
        for (const [width, cols] of [[128,384], [128,128], [128,512], [512,128], [384,128]]) {
            const weights = values(width * cols), bias = values(cols);
            for (const rows of [1, 3, 7, 9, 96, 672]) await check(rows, width, weights, bias);
            await check(5, width, weights, values(cols));
        }
        for (let i = 0; i < 9; i++) await check(1, 128, values(w.length), b);
    } finally {
        dense.destroy();
    }
    await rejects(values(128), w, b);
    return {compared, maxError};
}

async function test() {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_PATH || undefined,
        args: ['--disable-background-networking', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
    try {
        const context = await browser.newContext({serviceWorkers: 'block'});
        const base = 'https://bench.example.org/';
        await context.route('**/*', route => {
            const url = route.request().url();
            if (url === base) return route.fulfill({contentType: 'text/html',
                body: `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'none'">`});
            if (url === base + 'probe.js') return route.fulfill({contentType: 'text/javascript',
                body: `import {createAccelerator} from './gsi-gpu.js';
                    (${probe})(createAccelerator).then(value => postMessage(value),
                        error => postMessage({error: String(error)}));`});
            if (url === base + 'gsi-gpu.js') return route.fulfill({
                path: path.resolve(__dirname, '../../lab/videobench/engine/gsi-gpu.js')
            });
            return route.abort();
        });
        const page = await context.newPage();
        await page.goto(base);
        const result = await page.evaluate(() => new Promise((resolve, reject) => {
            const worker = new Worker('./probe.js', {type: 'module', credentials: 'omit'});
            worker.onmessage = ({data}) => resolve(data);
            worker.onerror = event => reject(Error(event.message));
            setTimeout(() => reject(Error('WebGPU probe timed out.')), 30000);
        }));
        assert(!result.error, result.error);
        assert(result.compared > 1000000);
        console.log('PASS WebGPU dense projections against CPU', result);
    } finally {
        await browser.close();
    }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
