// Load one of three fixed local binaries outside the page's connect-src policy.
// The caller sends only a role. The resolver independently checks SHA-256.
const targets = Object.freeze({
    hd: ['./hd/pump.wasm', 762788],
    rate: ['./rate/pump.wasm', 762759],
    decoder: ['./decoder.wasm', 2515081]
});
self.onmessage = async ({data: role}) => {
    self.onmessage = null;
    try {
        if (typeof role !== 'string' || !Object.hasOwn(targets, role)) throw Error();
        const [path, size] = targets[role];
        const response = await fetch(new URL(path, import.meta.url), {
            mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'
        });
        if (response.status !== 200 || response.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/wasm') {
            throw Error();
        }
        const input = response.body.getReader(), buffer = new Uint8Array(size);
        let offset = 0;
        for (;;) {
            const {done, value} = await input.read();
            if (done) break;
            if (value.length > buffer.length - offset) throw Error();
            buffer.set(value, offset);
            offset += value.length;
        }
        if (offset !== size) throw Error();
        self.postMessage(buffer.buffer, [buffer.buffer]);
    } catch {
        self.postMessage(null);
    }
};
